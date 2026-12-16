from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_admin
from app.database import get_db
from app.models import Order, Store
from app.realtime import broadcast_state
from app.schemas import OrderCreate, OrderDetail, OrderStatus
from app.services.dispatch import accept_order, cancel_order, dispatch_lock
from app.services.queries import order_load_options

router = APIRouter(prefix="/api/orders", tags=["orders"], dependencies=[Depends(require_admin)])


async def _load_detail(db: AsyncSession, order_id: int) -> Order:
    order = await db.scalar(
        select(Order)
        .where(Order.id == order_id)
        .options(*order_load_options())
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    return order


@router.get("", response_model=list[OrderDetail])
async def list_orders(
    status_filter: OrderStatus | None = Query(None, alias="status"),
    limit: int = Query(500, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Order).options(*order_load_options())
    if status_filter:
        stmt = stmt.where(Order.status == status_filter)
    stmt = stmt.order_by(Order.created_at.desc(), Order.id.desc()).limit(limit).offset(offset)
    return (await db.scalars(stmt)).all()


@router.post("", response_model=OrderDetail, status_code=status.HTTP_201_CREATED)
async def create_order(body: OrderCreate, db: AsyncSession = Depends(get_db)):
    if await db.get(Store, body.store_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Store not found")
    order = Order(**body.model_dump(), status="placed")
    db.add(order)
    await db.commit()
    detail = await _load_detail(db, order.id)
    await broadcast_state([order.id])
    return detail


@router.post("/{order_id}/accept", response_model=OrderDetail)
async def accept(order_id: int, db: AsyncSession = Depends(get_db)):
    async with dispatch_lock:
        await accept_order(db, order_id)
        await db.commit()
    detail = await _load_detail(db, order_id)
    await broadcast_state([order_id], riders_moved=detail.rider_id is not None)
    return detail


@router.post("/{order_id}/cancel", response_model=OrderDetail)
async def cancel(order_id: int, db: AsyncSession = Depends(get_db)):
    async with dispatch_lock:
        await cancel_order(db, order_id)
        await db.commit()
    detail = await _load_detail(db, order_id)
    await broadcast_state([order_id])
    return detail
