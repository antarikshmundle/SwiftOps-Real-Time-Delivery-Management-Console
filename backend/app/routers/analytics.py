import csv
import io
from collections.abc import Iterator
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import require_admin
from app.database import get_db
from app.models import ACTIVE_ORDER_STATUSES, ORDER_STATUSES, Order, Rider, utcnow
from app.schemas import AnalyticsOut, RiderStats
from app.services.queries import order_load_options

router = APIRouter(prefix="/api/analytics", tags=["analytics"], dependencies=[Depends(require_admin)])

CSV_COLUMNS = [
    "order_id", "store", "rider", "customer_name", "amount", "status",
    "is_priority", "created_at", "delivered_at", "delivery_seconds",
]


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _iso(dt: datetime | None) -> str:
    return _aware(dt).isoformat().replace("+00:00", "Z") if dt else ""


def _csv_safe(value: str) -> str:
    # Neutralise spreadsheet formula injection in free-text cells.
    return "'" + value if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


def _csv_rows(rows: list[list[str]]) -> Iterator[str]:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for i, row in enumerate(rows, 1):
        writer.writerow(row)
        if i % 500 == 0:
            yield buf.getvalue()
            buf.seek(0)
            buf.truncate()
    yield buf.getvalue()


@router.get("/export", response_class=StreamingResponse)
async def export_csv(db: AsyncSession = Depends(get_db)) -> StreamingResponse:
    orders = (await db.scalars(select(Order).options(*order_load_options()).order_by(Order.id))).all()
    rows = []
    for o in orders:
        delivery = (
            f"{(_aware(o.delivered_at) - _aware(o.created_at)).total_seconds():.0f}" if o.delivered_at else ""
        )
        rows.append([
            str(o.id),
            _csv_safe(o.store.name),
            _csv_safe(o.rider.name) if o.rider else "",
            _csv_safe(o.customer_name),
            f"{o.amount:.2f}",
            o.status,
            "true" if o.is_priority else "false",
            _iso(o.created_at),
            _iso(o.delivered_at),
            delivery,
        ])
    filename = f"swiftops-orders-{utcnow():%Y%m%d-%H%M%S}.csv"
    return StreamingResponse(
        _csv_rows(rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )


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
