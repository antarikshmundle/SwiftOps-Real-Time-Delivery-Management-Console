"""1 Hz background loop: auto-cancel, assignment retry, rider movement, delivery completion."""
import asyncio
import logging
import math
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import SessionLocal
from app.models import ACTIVE_ORDER_STATUSES, Order, utcnow
from app.realtime import broadcast_state
from app.services.dispatch import auto_assign_order, dispatch_lock, transition
from app.services.queries import lock_rows, order_load_options

logger = logging.getLogger("swiftops.simulation")


def step_toward(lat: float, lng: float, tlat: float, tlng: float, step: float) -> tuple[float, float, bool]:
    dlat, dlng = tlat - lat, tlng - lng
    dist = math.hypot(dlat, dlng)
    if dist <= step:
        return tlat, tlng, True
    f = step / dist
    return lat + dlat * f, lng + dlng * f, False


async def auto_cancel_stale(db: AsyncSession) -> set[int]:
    cutoff = utcnow() - timedelta(seconds=settings.AUTO_CANCEL_SECONDS)
    stale = (
        await db.scalars(lock_rows(select(Order).where(Order.status == "placed", Order.created_at < cutoff), db))
    ).all()
    for order in stale:
        transition(order, "cancelled")
    return {o.id for o in stale}


async def retry_assignments(db: AsyncSession) -> set[int]:
    pending = (
        await db.scalars(
            select(Order.id)
            .where(Order.status == "accepted", Order.rider_id.is_(None))
            .order_by(Order.is_priority.desc(), Order.accepted_at.asc(), Order.id.asc())
        )
    ).all()
    assigned: set[int] = set()
    for order_id in pending:
        if await auto_assign_order(db, order_id) is None:
            break  # capacity exhausted; retry next tick
        assigned.add(order_id)
    return assigned


async def move_riders(db: AsyncSession) -> tuple[set[int], bool]:
    now = utcnow()
    active = (
        await db.scalars(
            lock_rows(
                select(Order)
                .where(Order.status.in_(ACTIVE_ORDER_STATUSES), Order.rider_id.is_not(None))
                .order_by(Order.is_priority.desc(), Order.accepted_at.asc(), Order.id.asc()),
                db,
            )
            .options(*order_load_options())
            .execution_options(populate_existing=True)
        )
    ).all()

    current_job: dict[int, Order] = {}
    for order in active:
        current_job.setdefault(order.rider_id, order)

    changed: set[int] = set()
    moved = False
    for order in current_job.values():
        rider = order.rider
        if order.status == "rider_assigned":
            tlat, tlng = order.store.lat, order.store.lng
        else:
            tlat, tlng = order.customer_lat, order.customer_lng

        lat, lng, arrived = step_toward(rider.current_lat, rider.current_lng, tlat, tlng, settings.RIDER_STEP_DEG)
        if (lat, lng) != (rider.current_lat, rider.current_lng):
            rider.current_lat, rider.current_lng = lat, lng
            moved = True

        if arrived:
            if order.status == "rider_assigned":
                transition(order, "picked_up")
                order.picked_up_at = now
            else:
                transition(order, "delivered")
                order.delivered_at = now
                rider.active_orders_count = max(0, rider.active_orders_count - 1)
            changed.add(order.id)
    return changed, moved


async def tick(db: AsyncSession) -> tuple[set[int], bool]:
    """One simulation step inside the caller's transaction. Returns (changed order ids, riders moved)."""
    changed = await auto_cancel_stale(db)
    changed |= await retry_assignments(db)
    moved_changed, moved = await move_riders(db)
    changed |= moved_changed
    await db.flush()
    return changed, moved


async def run_simulation() -> None:
    loop = asyncio.get_running_loop()
    interval = settings.SIMULATION_TICK_SECONDS
    logger.info("Simulation loop started (%.2fs tick)", interval)
    while True:
        started = loop.time()
        try:
            async with dispatch_lock:
                async with SessionLocal() as db:
                    changed, moved = await tick(db)
                    await db.commit()
            if changed or moved:
                await broadcast_state(changed, riders_moved=moved)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Simulation tick failed")
        await asyncio.sleep(max(0.0, interval - (loop.time() - started)))
