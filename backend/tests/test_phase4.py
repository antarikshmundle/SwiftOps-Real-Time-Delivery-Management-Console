from sqlalchemy import func, select

from app.database import SessionLocal
from app.models import Order, Rider, Store, User
from app.seed import seed_if_empty


async def counts() -> tuple[int, int, int, int]:
    async with SessionLocal() as db:
        return (
            await db.scalar(select(func.count(User.id))),
            await db.scalar(select(func.count(Store.id))),
            await db.scalar(select(func.count(Rider.id))),
            await db.scalar(select(func.count(Order.id))),
        )


async def test_seed_if_empty_seeds_once(client):
    assert await seed_if_empty() is True
    assert await counts() == (11, 5, 10, 200)

    async with SessionLocal() as db:
        loads = sorted((await db.scalars(select(Rider.active_orders_count))).all())
    assert loads == [1] * 4 + [2] * 6

    assert await seed_if_empty() is False  # non-empty DB untouched
    assert await counts() == (11, 5, 10, 200)

    r = await client.post("/api/auth/login", json={"email": "rider10@swiftops.dev", "password": "rider123"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "rider"


async def test_seed_if_empty_skips_when_users_exist(client):
    async with SessionLocal() as db:
        db.add(User(name="x", email="x@test.dev", password_hash="x", role="admin"))
        await db.commit()
    assert await seed_if_empty() is False
    assert (await counts())[3] == 0
