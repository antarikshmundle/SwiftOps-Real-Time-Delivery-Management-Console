from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import require_admin
from app.database import get_db
from app.models import ACTIVE_ORDER_STATUSES, ORDER_STATUSES, Order, Rider
from app.schemas import AnalyticsOut, RiderStats

router = APIRouter(prefix="/api/analytics", tags=["analytics"], dependencies=[Depends(require_admin)])


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@router.get("", response_model=AnalyticsOut)
async def analytics(db: AsyncSession = Depends(get_db)) -> AnalyticsOut:
    status_counts = {s: 0 for s in ORDER_STATUSES}
    for st, n in (await db.execute(select(Order.status, func.count()).group_by(Order.status))).all():
        status_counts[st] = n
    total = sum(status_counts.values())

    durations = [
        (_aware(d) - _aware(c)).total_seconds()
        for c, d in (
            await db.execute(
                select(Order.created_at, Order.delivered_at).where(
                    Order.status == "delivered", Order.delivered_at.is_not(None)
                )
            )
        ).all()
    ]
    avg_s = round(sum(durations) / len(durations), 1) if durations else None

    revenue = await db.scalar(
        select(func.coalesce(func.sum(Order.amount), 0)).where(Order.status == "delivered")
    )

    per: dict[int, dict[str, int]] = {}
    for rid, st, n in (
        await db.execute(
            select(Order.rider_id, Order.status, func.count())
            .where(Order.rider_id.is_not(None))
            .group_by(Order.rider_id, Order.status)
        )
    ).all():
        bucket = per.setdefault(rid, {"total": 0, "delivered": 0, "active": 0})
        bucket["total"] += n
        if st == "delivered":
            bucket["delivered"] += n
        elif st in ACTIVE_ORDER_STATUSES:
            bucket["active"] += n

    riders = (await db.scalars(select(Rider).options(selectinload(Rider.user)).order_by(Rider.id))).all()
    rider_stats = [
        RiderStats(rider_id=r.id, name=r.name, **per.get(r.id, {"total": 0, "delivered": 0, "active": 0}))
        for r in riders
    ]

    return AnalyticsOut(
        total_orders=total,
        status_counts=status_counts,
        avg_delivery_seconds=avg_s,
        avg_delivery_minutes=round(avg_s / 60, 2) if avg_s is not None else None,
        cancellation_rate=round(status_counts["cancelled"] / total * 100, 2) if total else 0.0,
        delivered_revenue=float(revenue or 0),
        orders_per_rider=rider_stats,
    )
