import random
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_admin
from app.database import get_db
from app.models import Order, Store
from app.realtime import broadcast_state
from app.seed import CUSTOMERS
from app.schemas import BulkAcceptResult, OrderCreate, OrderDetail, OrderStatus, ReassignRequest
from app.services.dispatch import accept_order, bulk_accept_orders, cancel_order, dispatch_lock, reassign_order, toggle_priority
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


RUSH_SIZE = 5
RUSH_OFFSET_DEG = 0.02  # customers within ~2 km of the store


@router.post("/simulate-rush", response_model=list[OrderDetail], status_code=status.HTTP_201_CREATED)
async def simulate_rush(db: AsyncSession = Depends(get_db)):
    """Place RUSH_SIZE random orders spread round-robin across stores (demo for the cap + auto-cancel)."""
    stores = (await db.scalars(select(Store).order_by(Store.id))).all()
    if not stores:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No stores configured")
    rng = random.SystemRandom()
    orders = []
    for i in range(RUSH_SIZE):
        store = stores[i % len(stores)]
        orders.append(
            Order(
                store_id=store.id,
                customer_name=rng.choice(CUSTOMERS),
                customer_lat=round(max(-90.0, min(90.0, store.lat + rng.uniform(-RUSH_OFFSET_DEG, RUSH_OFFSET_DEG))), 6),
                customer_lng=round(max(-180.0, min(180.0, store.lng + rng.uniform(-RUSH_OFFSET_DEG, RUSH_OFFSET_DEG))), 6),
                amount=Decimal(str(round(rng.uniform(120, 1200), 2))),
                status="placed",
            )
        )
    db.add_all(orders)
    await db.commit()
    ids = [o.id for o in orders]
    result = (
        await db.scalars(
            select(Order).where(Order.id.in_(ids)).options(*order_load_options()).order_by(Order.id)
        )
    ).all()
    await broadcast_state(ids)
    return result


@router.post("/bulk-accept", response_model=BulkAcceptResult)
async def bulk_accept(db: AsyncSession = Depends(get_db)):
    """Atomically accept up to 10 oldest placed orders; each runs normal auto-assign (2-order cap holds)."""
    async with dispatch_lock:
        ids, assigned = await bulk_accept_orders(db)
        await db.commit()
    if ids:
        await broadcast_state(ids, riders_moved=assigned > 0)
    return BulkAcceptResult(
        accepted_count=len(ids), assigned_count=assigned, waiting_count=len(ids) - assigned, order_ids=ids
    )


@router.post("/{order_id}/accept", response_model=OrderDetail)
async def accept(order_id: int, db: AsyncSession = Depends(get_db)):
    async with dispatch_lock:
        await accept_order(db, order_id)
        await db.commit()
    detail = await _load_detail(db, order_id)
    await broadcast_state([order_id], riders_moved=detail.rider_id is not None)
    return detail


@router.post("/{order_id}/priority", response_model=OrderDetail)
async def priority(order_id: int, db: AsyncSession = Depends(get_db)):
    async with dispatch_lock:
        await toggle_priority(db, order_id)
        await db.commit()
    detail = await _load_detail(db, order_id)
    await broadcast_state([order_id])
    return detail


@router.post("/{order_id}/reassign", response_model=OrderDetail)
async def reassign(order_id: int, body: ReassignRequest | None = None, db: AsyncSession = Depends(get_db)):
    """Ops force-reassign a rider_assigned order to `rider_id`, or to the nearest eligible rider if omitted."""
    async with dispatch_lock:
        _, old_rider_id = await reassign_order(db, order_id, body.rider_id if body else None)
        await db.commit()
    detail = await _load_detail(db, order_id)
    # Old rider's room must learn the order left them; new rider gets it via the order's rider_id.
    await broadcast_state([order_id], riders_moved=True, rider_ids=[old_rider_id])
    return detail


@router.post("/{order_id}/cancel", response_model=OrderDetail)
async def cancel(order_id: int, db: AsyncSession = Depends(get_db)):
    async with dispatch_lock:
        await cancel_order(db, order_id)
        await db.commit()
    detail = await _load_detail(db, order_id)
    await broadcast_state([order_id])
    return detail
