import os

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test.db"
os.environ["JWT_SECRET"] = "test-secret"
os.environ["SIMULATION_ENABLED"] = "false"
os.environ["AUTO_SEED_ON_EMPTY"] = "false"  # tests control their own data; seed_if_empty is tested directly

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.auth import hash_password  # noqa: E402
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import app, fastapi_app  # noqa: E402
from app.models import Rider, Store, User  # noqa: E402


@pytest.fixture(scope="session")
async def client():
    async with fastapi_app.router.lifespan_context(fastapi_app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()
    if os.path.exists("test.db"):
        os.remove("test.db")


@pytest.fixture(autouse=True)
async def clean_db(client):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield


# ---------- helpers ----------
PASSWORD = "secret123"


async def create_user(email: str, role: str, lat: float = 21.0, lng: float = 79.0, online: bool = True) -> int:
    """Returns user id (admin) or rider id (rider)."""
    async with SessionLocal() as db:
        user = User(name=email.split("@")[0], email=email, password_hash=hash_password(PASSWORD), role=role)
        if role == "rider":
            user.rider = Rider(current_lat=lat, current_lng=lng, is_online=online)
        db.add(user)
        await db.commit()
        return user.rider.id if role == "rider" else user.id


async def create_store(lat: float = 21.0, lng: float = 79.0) -> int:
    async with SessionLocal() as db:
        store = Store(name="Test Store", address="Addr", lat=lat, lng=lng)
        db.add(store)
        await db.commit()
        return store.id


async def auth_headers(client, email: str) -> dict:
    r = await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
async def admin(client) -> dict:
    await create_user("admin@test.dev", "admin")
    return await auth_headers(client, "admin@test.dev")
