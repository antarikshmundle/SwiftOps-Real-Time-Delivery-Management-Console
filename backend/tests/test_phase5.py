from sqlalchemy import select

from app.database import SessionLocal
from app.models import Order, Rider
from tests.conftest import auth_headers, create_store, create_user

STORE_LAT, STORE_LNG = 21.1466, 79.0849


async def get_rider(rider_id: int) -> Rider:
    async with SessionLocal() as db:
        return await db.get(Rider, rider_id)


async def test_rider_availability_toggle_and_guard(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    busy = await create_user("busy@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG)
    oid = (
        await client.post(
            "/api/orders",
            json={"store_id": store_id, "customer_name": "C", "customer_lat": STORE_LAT + 0.01,
                  "customer_lng": STORE_LNG, "amount": 100},
            headers=admin,
        )
    ).json()["id"]
    assert (await client.post(f"/api/orders/{oid}/accept", headers=admin)).json()["rider_id"] == busy

    # Guard: cannot go offline with active orders.
    r = await client.patch(f"/api/riders/{busy}/availability", json={"is_online": False}, headers=admin)
    assert r.status_code == 400 and "active order" in r.json()["detail"]
    assert (await get_rider(busy)).is_online is True

    # Idle rider can toggle off and back on.
    idle = await create_user("idle@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG)
    r = await client.patch(f"/api/riders/{idle}/availability", json={"is_online": False}, headers=admin)
    assert r.status_code == 200 and r.json()["is_online"] is False and r.json()["id"] == idle
    assert (await get_rider(idle)).is_online is False

    # Offline rider is skipped by auto-assign (busy rider takes it: 2nd slot).
    oid2 = (
        await client.post(
            "/api/orders",
            json={"store_id": store_id, "customer_name": "D", "customer_lat": STORE_LAT,
                  "customer_lng": STORE_LNG, "amount": 50},
            headers=admin,
        )
    ).json()["id"]
    assert (await client.post(f"/api/orders/{oid2}/accept", headers=admin)).json()["rider_id"] == busy

    r = await client.patch(f"/api/riders/{idle}/availability", json={"is_online": True}, headers=admin)
    assert r.status_code == 200 and r.json()["is_online"] is True

    # Validation, 404 and role guard.
    assert (await client.patch(f"/api/riders/{idle}/availability", json={}, headers=admin)).status_code == 422
    assert (await client.patch("/api/riders/9999/availability", json={"is_online": True}, headers=admin)).status_code == 404
    rider_h = await auth_headers(client, "idle@test.dev")
    assert (await client.patch(f"/api/riders/{idle}/availability", json={"is_online": False}, headers=rider_h)).status_code == 403
    assert (await client.patch(f"/api/riders/{idle}/availability", json={"is_online": False})).status_code == 401


async def test_simulate_rush_creates_five_placed_orders(client, admin):
    # No stores yet -> 400
    assert (await client.post("/api/orders/simulate-rush", headers=admin)).status_code == 400

    s1 = await create_store(STORE_LAT, STORE_LNG)
    s2 = await create_store(21.1397, 79.0631)
    r = await client.post("/api/orders/simulate-rush", headers=admin)
    assert r.status_code == 201
    body = r.json()
    assert len(body) == 5
    assert all(o["status"] == "placed" and o["rider_id"] is None and o["amount"] > 0 for o in body)
    assert {o["store_id"] for o in body} == {s1, s2}  # spread round-robin
    for o in body:
        assert abs(o["customer_lat"] - o["store"]["lat"]) <= 0.02 + 1e-9
        assert abs(o["customer_lng"] - o["store"]["lng"]) <= 0.02 + 1e-9

    async with SessionLocal() as db:
        assert len((await db.scalars(select(Order).where(Order.status == "placed"))).all()) == 5

    await create_user("rush@test.dev", "rider")
    rider_h = await auth_headers(client, "rush@test.dev")
    assert (await client.post("/api/orders/simulate-rush", headers=rider_h)).status_code == 403
