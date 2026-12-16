"""Idempotent seed: `python -m app.seed`"""
import asyncio

from sqlalchemy import select

from app.auth import hash_password
from app.database import SessionLocal, engine, init_db
from app.models import Rider, Store, User

ADMIN = {"name": "Admin", "email": "admin@swiftops.dev", "password": "admin123"}

STORES = [
    {"name": "Downtown Hub", "address": "12 MG Road", "lat": 12.9756, "lng": 77.6050},
    {"name": "Indiranagar Dark Store", "address": "100ft Road", "lat": 12.9719, "lng": 77.6412},
    {"name": "Koramangala Kitchen", "address": "80ft Road", "lat": 12.9352, "lng": 77.6245},
]

RIDERS = [
    {"name": "Rider One", "email": "rider1@swiftops.dev", "lat": 12.9716, "lng": 77.5946},
    {"name": "Rider Two", "email": "rider2@swiftops.dev", "lat": 12.9600, "lng": 77.6300},
    {"name": "Rider Three", "email": "rider3@swiftops.dev", "lat": 12.9400, "lng": 77.6100},
    {"name": "Rider Four", "email": "rider4@swiftops.dev", "lat": 12.9800, "lng": 77.6400},
]
RIDER_PASSWORD = "rider123"


async def seed() -> None:
    await init_db()
    async with SessionLocal() as db:
        if not await db.scalar(select(User).where(User.email == ADMIN["email"])):
            db.add(User(name=ADMIN["name"], email=ADMIN["email"],
                        password_hash=hash_password(ADMIN["password"]), role="admin"))

        if not await db.scalar(select(Store).limit(1)):
            db.add_all(Store(**s) for s in STORES)

        for r in RIDERS:
            if await db.scalar(select(User).where(User.email == r["email"])):
                continue
            user = User(name=r["name"], email=r["email"],
                        password_hash=hash_password(RIDER_PASSWORD), role="rider")
            user.rider = Rider(current_lat=r["lat"], current_lng=r["lng"])
            db.add(user)

        await db.commit()
    await engine.dispose()
    print("Seed complete.")


if __name__ == "__main__":
    asyncio.run(seed())
