"""Idempotent seed for Nagpur demo data.

    python -m app.seed           # insert missing admin/stores/riders; orders only if table empty
    python -m app.seed --reset   # drop & recreate all tables, then seed
"""
import asyncio
import logging
import random
import sys
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from app.auth import hash_password
from app.database import Base, SessionLocal, engine, init_db
from app.models import ACTIVE_ORDER_STATUSES, Order, Rider, Store, User, utcnow

logger = logging.getLogger("swiftops.seed")

ADMIN = {"name": "Admin", "email": "admin@swiftops.dev", "password": "admin123"}
RIDER_PASSWORD = "rider123"

STORES = [
    {"name": "SwiftOps Sitabuldi", "address": "Main Rd, Sitabuldi, Nagpur 440012", "lat": 21.1466, "lng": 79.0849},
    {"name": "SwiftOps Dharampeth", "address": "West High Court Rd, Dharampeth, Nagpur 440010", "lat": 21.1397, "lng": 79.0631},
    {"name": "SwiftOps Sadar", "address": "Mount Rd, Sadar, Nagpur 440001", "lat": 21.1612, "lng": 79.0816},
    {"name": "SwiftOps Wardha Rd", "address": "Wardha Rd, Somalwada, Nagpur 440025", "lat": 21.1040, "lng": 79.0730},
    {"name": "SwiftOps Hingna Rd", "address": "Hingna Rd, Rajiv Nagar, Nagpur 440016", "lat": 21.1230, "lng": 79.0250},
]

RIDERS = [
    ("Aarav Deshmukh", 21.1458, 79.0882),
    ("Vihaan Patil", 21.1350, 79.0700),
    ("Rohan Wankhede", 21.1600, 79.0900),
    ("Sneha Kulkarni", 21.1150, 79.0650),
    ("Ishaan Bhoyar", 21.1250, 79.0400),
    ("Priya Thakre", 21.1520, 79.0560),
    ("Kunal Raut", 21.1080, 79.0820),
    ("Ananya Gawande", 21.1700, 79.0750),
    ("Siddharth Meshram", 21.1300, 79.1000),
    ("Neha Choudhari", 21.1420, 79.0350),
]

CUSTOMERS = [
    "Amit Joshi", "Pooja Sharma", "Rahul Bhagat", "Kavita Nair", "Sagar Dongre", "Megha Jain",
    "Nikhil Tiwari", "Shruti Pande", "Abhishek Mohod", "Rutuja Kale", "Yash Agrawal", "Tanvi Kadu",
    "Manish Gupta", "Sakshi Wagh", "Harsh Bawankar", "Divya Mishra", "Omkar Sontakke", "Riya Khandelwal",
]

# 16 active: riders 1-10 each carry 1 picked_up, riders 1-6 also 1 rider_assigned -> 6 at 2/2, 4 at 1/2.
PLAN = {"delivered": 149, "cancelled": 25, "placed": 10, "rider_assigned": 6, "picked_up": 10}


def _amount(rng: random.Random) -> Decimal:
    return Decimal(str(round(rng.uniform(99, 1499), 2))).quantize(Decimal("0.01"))


def _customer(rng: random.Random, store: Store) -> dict:
    return {
        "customer_name": rng.choice(CUSTOMERS),
        "customer_lat": round(store.lat + rng.uniform(-0.035, 0.035), 6),
        "customer_lng": round(store.lng + rng.uniform(-0.035, 0.035), 6),
    }


def build_orders(rng: random.Random, stores: list[Store], riders: list[Rider], now: datetime) -> list[Order]:
    orders: list[Order] = []

    def new(status: str, store: Store, **kw) -> Order:
        o = Order(store_id=store.id, amount=_amount(rng), status=status, **_customer(rng, store), **kw)
        orders.append(o)
        return o

    for _ in range(PLAN["delivered"]):
        created = now - timedelta(seconds=rng.uniform(3600, 7 * 86400))
        accepted = created + timedelta(seconds=rng.uniform(30, 180))
        picked = accepted + timedelta(seconds=rng.uniform(240, 720))
        delivered = picked + timedelta(seconds=rng.uniform(480, 1800))
        new("delivered", rng.choice(stores), rider_id=rng.choice(riders).id, created_at=created,
            accepted_at=accepted, picked_up_at=picked, delivered_at=delivered)

    for _ in range(PLAN["cancelled"]):
        created = now - timedelta(seconds=rng.uniform(3600, 7 * 86400))
        accepted = created + timedelta(seconds=rng.uniform(30, 120)) if rng.random() < 0.4 else None
        new("cancelled", rng.choice(stores), created_at=created, accepted_at=accepted,
            cancelled_at=(accepted or created) + timedelta(seconds=120))

    for _ in range(PLAN["placed"]):  # fresh, so the 120s auto-cancel doesn't fire immediately
        new("placed", rng.choice(stores), created_at=now - timedelta(seconds=rng.uniform(0, 30)))

    # riders[i] gets picked_up for i < 10 and rider_assigned for i < 6 -> 4 free slots after seeding.
    assert PLAN["rider_assigned"] <= len(riders) and PLAN["picked_up"] <= len(riders)
    for i in range(PLAN["picked_up"]):
        created = now - timedelta(seconds=rng.uniform(900, 1500))
        accepted = created + timedelta(seconds=rng.uniform(30, 90))
        new("picked_up", rng.choice(stores), rider_id=riders[i].id, created_at=created,
            accepted_at=accepted, picked_up_at=now - timedelta(seconds=rng.uniform(60, 240)))
    for i in range(PLAN["rider_assigned"]):
        created = now - timedelta(seconds=rng.uniform(180, 600))
        new("rider_assigned", rng.choice(stores), rider_id=riders[i].id, created_at=created,
            accepted_at=created + timedelta(seconds=rng.uniform(20, 60)))

    orders.sort(key=lambda o: o.created_at)
    return orders


async def sync_rider_counts(db) -> None:
    await db.execute(update(Rider).values(active_orders_count=0))
    rows = (
        await db.execute(
            select(Order.rider_id, func.count())
            .where(Order.status.in_(ACTIVE_ORDER_STATUSES), Order.rider_id.is_not(None))
            .group_by(Order.rider_id)
        )
    ).all()
    for rider_id, n in rows:
        if n > 2:
            raise RuntimeError(f"Rider {rider_id} has {n} active orders (> 2)")
        await db.execute(update(Rider).where(Rider.id == rider_id).values(active_orders_count=n))


async def _seed_data() -> dict[str, int]:
    """Insert missing demo data (tables must exist). Returns order counts by status."""
    rng = random.Random(42)
    async with SessionLocal() as db:
        if not await db.scalar(select(User).where(User.email == ADMIN["email"])):
            db.add(User(name=ADMIN["name"], email=ADMIN["email"],
                        password_hash=hash_password(ADMIN["password"]), role="admin"))

        existing_stores = set((await db.scalars(select(Store.name))).all())
        db.add_all(Store(**s) for s in STORES if s["name"] not in existing_stores)

        rider_pw_hash = hash_password(RIDER_PASSWORD)
        emails = [f"rider{i}@swiftops.dev" for i in range(1, len(RIDERS) + 1)]
        existing_emails = set((await db.scalars(select(User.email).where(User.email.in_(emails)))).all())
        for email, (name, lat, lng) in zip(emails, RIDERS):
            if email in existing_emails:
                continue
            user = User(name=name, email=email, password_hash=rider_pw_hash, role="rider")
            user.rider = Rider(current_lat=lat, current_lng=lng, is_online=True, active_orders_count=0)
            db.add(user)
        await db.flush()

        stores = (await db.scalars(select(Store).where(Store.name.in_([s["name"] for s in STORES])).order_by(Store.id))).all()
        riders = (
            await db.scalars(
                select(Rider).join(User).where(User.email.in_(emails)).options(selectinload(Rider.user)).order_by(Rider.id)
            )
        ).all()

        if not await db.scalar(select(func.count(Order.id))):
            db.add_all(build_orders(rng, list(stores), list(riders), utcnow()))
            await db.flush()

        await sync_rider_counts(db)
        await db.commit()

        counts = dict((await db.execute(select(Order.status, func.count()).group_by(Order.status))).all())
    logger.info("Seed complete: %d stores, %d riders, orders=%s", len(stores), len(riders), counts)
    return counts


async def seed_if_empty() -> bool:
    """App-startup hook (AUTO_SEED_ON_EMPTY=true): seed only a database with no users. Returns True if seeded."""
    async with SessionLocal() as db:
        if await db.scalar(select(User.id).limit(1)) is not None:
            return False
    try:
        await _seed_data()
    except IntegrityError:  # another instance seeded concurrently
        logger.warning("Auto-seed skipped: data inserted concurrently")
        return False
    return True


async def seed(reset: bool = False) -> None:
    if reset:
        from app import models  # noqa: F401

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
    await init_db()
    counts = await _seed_data()
    await engine.dispose()
    print(f"Seed complete: orders={counts}")


if __name__ == "__main__":
    asyncio.run(seed(reset="--reset" in sys.argv))
