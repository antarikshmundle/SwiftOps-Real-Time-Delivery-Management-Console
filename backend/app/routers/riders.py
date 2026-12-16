from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import require_admin, require_rider
from app.database import get_db
from app.models import ACTIVE_ORDER_STATUSES, Order, Rider, User
from app.realtime import broadcast_state
from app.schemas import (
    OrderDetail,
    OrderOut,
    RiderAdminOut,
    RiderAvailabilityUpdate,
    RiderBrief,
    RiderOrdersOut,
)
from app.services.dispatch import dispatch_lock
from app.services.queries import lock_rows, order_load_options

router = APIRouter(prefix="/api/riders", tags=["riders"])


@router.get("", response_model=list[RiderAdminOut], dependencies=[Depends(require_admin)])
async def list_riders(db: AsyncSession = Depends(get_db)):
    riders = (await db.scalars(select(Rider).options(selectinload(Rider.user)).order_by(Rider.id))).all()
    active = (
        await db.scalars(
            select(Order)
            .where(Order.status.in_(ACTIVE_ORDER_STATUSES), Order.rider_id.is_not(None))
            .order_by(Order.accepted_at.asc(), Order.id.asc())
        )
    ).all()
    by_rider: dict[int, list[OrderOut]] = defaultdict(list)
    for o in active:
        by_rider[o.rider_id].append(OrderOut.model_validate(o))
    return [
        RiderAdminOut(**RiderBrief.model_validate(r).model_dump(), email=r.email, active_orders=by_rider[r.id])
        for r in riders
    ]


@router.patch("/{rider_id}/availability", response_model=RiderBrief, dependencies=[Depends(require_admin)])
async def set_availability(rider_id: int, body: RiderAvailabilityUpdate, db: AsyncSession = Depends(get_db)):
    # Under the dispatch lock so auto-assign never races an availability change.
    async with dispatch_lock:
        rider = await db.scalar(
            lock_rows(select(Rider).where(Rider.id == rider_id), db).options(selectinload(Rider.user))
        )
        if rider is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rider not found")
        if not body.is_online and rider.active_orders_count > 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{rider.name} has {rider.active_orders_count} active order(s); "
                "cannot go offline until they are delivered",
            )
        rider.is_online = body.is_online
        await db.commit()
        result = RiderBrief.model_validate(rider)
    await broadcast_state(riders_moved=True, rider_ids=[rider_id])
    return result


@router.get("/me/orders", response_model=RiderOrdersOut)
async def my_orders(
    past_limit: int = Query(50, ge=1, le=500),
    user: User = Depends(require_rider),
    db: AsyncSession = Depends(get_db),
):
    rider = await db.scalar(select(Rider).where(Rider.user_id == user.id).options(selectinload(Rider.user)))
    if rider is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rider profile not found")

    base = select(Order).where(Order.rider_id == rider.id).options(*order_load_options())
    active = (
        await db.scalars(
            base.where(Order.status.in_(ACTIVE_ORDER_STATUSES)).order_by(Order.accepted_at.asc(), Order.id.asc())
        )
    ).all()
    past = (
        await db.scalars(
            base.where(Order.status.not_in(ACTIVE_ORDER_STATUSES))
            .order_by(Order.created_at.desc(), Order.id.desc())
            .limit(past_limit)
        )
    ).all()
    return RiderOrdersOut(
        rider=RiderBrief.model_validate(rider),
        active=[OrderDetail.model_validate(o) for o in active],
        past=[OrderDetail.model_validate(o) for o in past],
    )
