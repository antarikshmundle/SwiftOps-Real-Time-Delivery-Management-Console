"""DoorDash-style zone surge: per-store demand vs nearby rider supply (server-side only)."""
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Order, Rider, Store
from app.schemas import StoreOut, StoreWithSurge
from app.services.dispatch import haversine_km

UNCOMPLETED_STATUSES = ("placed", "accepted", "rider_assigned", "picked_up")


def surge_multiplier(demand: int, free_slots: int) -> float:
    """demand = uncompleted orders at the store; free_slots = free capacity of online riders nearby.

    ratio <= 1 -> 1.0x · ratio <= 2 -> 1.25x · ratio > 2 (or demand with zero supply) -> 1.5x
    """
    if demand <= 0:
        return 1.0
    if free_slots <= 0:
        return 1.5
    ratio = demand / free_slots
    if ratio <= 1:
        return 1.0
    if ratio <= 2:
        return 1.25
    return 1.5


async def stores_with_surge(db: AsyncSession) -> list[StoreWithSurge]:
    stores = (await db.scalars(select(Store).order_by(Store.id))).all()
    demand = dict(
        (
            await db.execute(
                select(Order.store_id, func.count())
                .where(Order.status.in_(UNCOMPLETED_STATUSES))
                .group_by(Order.store_id)
            )
        ).all()
    )
    riders = (
        await db.execute(
            select(Rider.current_lat, Rider.current_lng, Rider.active_orders_count).where(Rider.is_online.is_(True))
        )
    ).all()
    cap = settings.MAX_ACTIVE_ORDERS_PER_RIDER

    out = []
    for s in stores:
        free = sum(
            max(0, cap - count)
            for lat, lng, count in riders
            if haversine_km(lat, lng, s.lat, s.lng) <= settings.SURGE_RADIUS_KM
        )
        d = demand.get(s.id, 0)
        out.append(
            StoreWithSurge(
                **StoreOut.model_validate(s).model_dump(),
                surge_multiplier=surge_multiplier(d, free),
                active_orders=d,
                nearby_free_slots=free,
            )
        )
    return out
