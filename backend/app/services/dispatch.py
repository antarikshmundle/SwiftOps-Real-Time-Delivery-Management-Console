"""Order state machine + rider auto-assignment. All dispatch rules live here (server-side only)."""
import asyncio
import math

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.models import Order, Rider, utcnow
from app.services.queries import lock_rows

ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    "placed": frozenset({"accepted", "cancelled"}),
    "accepted": frozenset({"rider_assigned", "cancelled"}),
    "rider_assigned": frozenset({"picked_up"}),
    "picked_up": frozenset({"delivered"}),
    "delivered": frozenset(),
    "cancelled": frozenset(),
}

# Serialises every mutation touching rider capacity within this process
# (API handlers + simulation loop). Postgres row locks guard across processes.
dispatch_lock = asyncio.Lock()

EARTH_RADIUS_KM = 6371.0088


def can_transition(current: str, target: str) -> bool:
    return target in ALLOWED_TRANSITIONS.get(current, frozenset())


def transition(order: Order, target: str) -> None:
    if not can_transition(order.status, target):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid status transition: {order.status} -> {target}",
        )
    order.status = target
    if target == "cancelled":
        order.cancelled_at = utcnow()


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


async def auto_assign_order(db: AsyncSession, order_id: int) -> Rider | None:
    """Assign the nearest online rider with spare capacity. Flushes; caller commits.

    Returns the rider, or None if the order is not assignable / every rider is at capacity
    (order then stays 'accepted' and the simulation loop retries).
    """
    order = await db.scalar(
        lock_rows(select(Order).where(Order.id == order_id), db).options(selectinload(Order.store))
    )
    if order is None or order.status != "accepted" or order.rider_id is not None:
        return None

    riders = (
        await db.scalars(
            lock_rows(
                select(Rider)
                .where(Rider.is_online.is_(True), Rider.active_orders_count < settings.MAX_ACTIVE_ORDERS_PER_RIDER)
                .order_by(Rider.id),
                db,
            )
        )
    ).all()
    if not riders:
        return None

    store = order.store
    rider = min(riders, key=lambda r: (haversine_km(r.current_lat, r.current_lng, store.lat, store.lng), r.id))

    transition(order, "rider_assigned")
    order.rider_id = rider.id
    order.accepted_at = order.accepted_at or utcnow()
    rider.active_orders_count += 1
    await db.flush()
    return rider


async def accept_order(db: AsyncSession, order_id: int) -> Order:
    order = await db.scalar(lock_rows(select(Order).where(Order.id == order_id), db))
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    transition(order, "accepted")
    order.accepted_at = utcnow()
    await db.flush()
    await auto_assign_order(db, order.id)
    return order


BULK_ACCEPT_LIMIT = 10


async def bulk_accept_orders(db: AsyncSession, limit: int = BULK_ACCEPT_LIMIT) -> tuple[list[int], int]:
    """Accept up to `limit` oldest placed orders, auto-assigning each in turn. Caller holds dispatch_lock
    and commits. Orders that find no free rider slot stay 'accepted' for the simulation retry loop.
    Returns (accepted order ids, number assigned)."""
    ids = (
        await db.scalars(
            lock_rows(
                select(Order.id).where(Order.status == "placed").order_by(Order.created_at, Order.id).limit(limit),
                db,
            )
        )
    ).all()
    assigned = 0
    for oid in ids:
        await accept_order(db, oid)
        order = await db.get(Order, oid)
        assigned += order is not None and order.rider_id is not None
    return list(ids), assigned


def pick_next_task(rider: Rider, orders: list[Order]) -> Order:
    """Smart waypoint sequencing for a batched rider (Meituan-style stacking).

    Priority orders first; among equal priority, the nearest next stop (store for pickup,
    customer for dropoff) by Haversine from the rider; ties fall back to FIFO.
    Greedy nearest-stop also guarantees progress: the distance to the closest stop strictly shrinks.
    """
    return min(
        orders,
        key=lambda o: (
            not o.is_priority,
            haversine_km(rider.current_lat, rider.current_lng, *o.waypoint),
            o.accepted_at.timestamp() if o.accepted_at else 0.0,
            o.id,
        ),
    )


async def reassign_order(db: AsyncSession, order_id: int, rider_id: int | None) -> tuple[Order, int]:
    """Move a 'rider_assigned' order to another rider. Returns (order, previous rider id). Caller holds dispatch_lock."""
    order = await db.scalar(
        lock_rows(select(Order).where(Order.id == order_id), db).options(selectinload(Order.store))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    if order.status != "rider_assigned" or order.rider_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only rider_assigned orders can be reassigned (status is {order.status})",
        )
    old_rider_id = order.rider_id
    cap = settings.MAX_ACTIVE_ORDERS_PER_RIDER

    if rider_id is not None:
        if rider_id == old_rider_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Order is already assigned to this rider")
        target = await db.scalar(
            lock_rows(select(Rider).where(Rider.id == rider_id), db).options(selectinload(Rider.user))
        )
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rider not found")
        if not target.is_online:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"{target.name} is offline")
        if target.active_orders_count >= cap:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{target.name} is at capacity ({target.active_orders_count}/{cap})",
            )
    else:
        candidates = (
            await db.scalars(
                lock_rows(
                    select(Rider)
                    .where(Rider.is_online.is_(True), Rider.active_orders_count < cap, Rider.id != old_rider_id)
                    .order_by(Rider.id),
                    db,
                )
            )
        ).all()
        if not candidates:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="No other online rider with a free slot"
            )
        store = order.store
        target = min(candidates, key=lambda r: (haversine_km(r.current_lat, r.current_lng, store.lat, store.lng), r.id))

    old_rider = await db.scalar(lock_rows(select(Rider).where(Rider.id == old_rider_id), db))
    if old_rider is not None:
        old_rider.active_orders_count = max(0, old_rider.active_orders_count - 1)
    target.active_orders_count += 1
    order.rider_id = target.id
    await db.flush()
    return order, old_rider_id


PRIORITY_TOGGLE_STATUSES = frozenset({"placed", "accepted", "rider_assigned", "picked_up"})


async def toggle_priority(db: AsyncSession, order_id: int) -> Order:
    """Flip is_priority on a not-yet-finished order. Priority orders are retried and served first."""
    order = await db.scalar(lock_rows(select(Order).where(Order.id == order_id), db))
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    if order.status not in PRIORITY_TOGGLE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Priority can only be changed on active orders (status is {order.status})",
        )
    order.is_priority = not order.is_priority
    await db.flush()
    return order


async def cancel_order(db: AsyncSession, order_id: int) -> Order:
    order = await db.scalar(lock_rows(select(Order).where(Order.id == order_id), db))
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    transition(order, "cancelled")  # only placed|accepted allowed
    if order.rider_id is not None:  # defensive: never leak a rider slot
        rider = await db.scalar(lock_rows(select(Rider).where(Rider.id == order.rider_id), db))
        if rider is not None:
            rider.active_orders_count = max(0, rider.active_orders_count - 1)
        order.rider_id = None
    await db.flush()
    return order
