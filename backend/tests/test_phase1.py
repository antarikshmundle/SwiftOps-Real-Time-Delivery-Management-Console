from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.auth import hash_password
from app.database import SessionLocal
from app.models import Order, Rider, Store, User
from app.schemas import OrderCreate, StoreCreate


async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "database": "ok"}


@pytest.mark.parametrize(
    "payload",
    [
        {"amount": 0},
        {"amount": -5},
        {"customer_lat": 91},
        {"customer_lng": -181},
    ],
)
def test_order_schema_rejects_invalid(payload):
    base = {"store_id": 1, "customer_name": "A", "customer_lat": 10, "customer_lng": 10, "amount": 10}
    with pytest.raises(ValidationError):
        OrderCreate(**{**base, **payload})


def test_store_schema_valid():
    s = StoreCreate(name="S", address="X", lat=-90, lng=180)
    assert s.lat == -90


async def test_models_defaults_and_rider_cap(client):
    async with SessionLocal() as db:
        user = User(name="R", email="r@test.dev", password_hash=hash_password("x"), role="rider")
        user.rider = Rider(current_lat=1.0, current_lng=1.0)
        store = Store(name="S", address="A", lat=1.0, lng=1.0)
        db.add_all([user, store])
        await db.flush()
        order = Order(store_id=store.id, customer_name="C", customer_lat=2.0, customer_lng=2.0,
                      amount=Decimal("9.99"))
        db.add(order)
        await db.commit()
        await db.refresh(order)
        await db.refresh(user.rider)

        assert order.status == "placed"
        assert order.created_at is not None
        assert user.rider.is_online is True
        assert user.rider.active_orders_count == 0

        user.rider.active_orders_count = 3
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()
