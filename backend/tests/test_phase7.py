import math

from sqlalchemy import update

from app.database import SessionLocal
from app.models import Order, Rider
from app.services.simulation import tick
from app.services.surge import surge_multiplier
from tests.conftest import auth_headers, create_store, create_user

A_LAT, A_LNG = 21.1466, 79.0849  # far store
B_LAT, B_LNG = 21.1040, 79.0730  # near store (~5 km south of A)


def body(store_id: int, lat: float, lng: float, name: str = "Cust") -> dict:
    return {"store_id": store_id, "customer_name": name, "customer_lat": lat, "customer_lng": lng, "amount": 120}


async def run_ticks(n: int = 1) -> None:
    for _ in range(n):
        async with SessionLocal() as db:
            await tick(db)
            await db.commit()


async def get(model, pk):
    async with SessionLocal() as db:
        return await db.get(model, pk)


def dist(r: Rider, lat: float, lng: float) -> float:
    return math.hypot(r.current_lat - lat, r.current_lng - lng)


async def test_smart_waypoint_sequencing_and_eta(client, admin):
    store_a = await create_store(A_LAT, A_LNG)
    store_b = await create_store(B_LAT, B_LNG)
    rider_id = await create_user("batch@test.dev", "rider", lat=B_LAT, lng=B_LNG)  # parked at store B

    # Older order A at the FAR store, newer order B at the NEAR store; customer B 0.003 deg from store B.
    oa = (await client.post("/api/orders", json=body(store_a, A_LAT + 0.01, A_LNG, "Far"), headers=admin)).json()["id"]
    ob = (await client.post("/api/orders", json=body(store_b, B_LAT - 0.003, B_LNG, "Near"), headers=admin)).json()["id"]
    assert (await client.post(f"/api/orders/{oa}/accept", headers=admin)).json()["rider_id"] == rider_id
    assert (await client.post(f"/api/orders/{ob}/accept", headers=admin)).json()["rider_id"] == rider_id
    assert (await get(Rider, rider_id)).active_orders_count == 2

    # Strict FIFO would head for store A first; smart sequencing takes the 0 m pickup at store B.
    await run_ticks()
    assert (await get(Order, ob)).status == "picked_up"
    assert (await get(Order, oa)).status == "rider_assigned"

    # Next nearest stop is B's dropoff (0.003 deg) rather than store A (~5 km): rider moves toward customer B.
    r = await get(Rider, rider_id)
    await run_ticks()
    r2 = await get(Rider, rider_id)
    assert dist(r2, B_LAT - 0.003, B_LNG) < dist(r, B_LAT - 0.003, B_LNG)
    assert dist(r2, A_LAT, A_LNG) > dist(r, A_LAT, A_LNG)

    # Live ETA on the API: picked_up = rider->customer; rider_assigned = rider->store->customer (1 tick = 0.0006 deg).
    orders = {o["id"]: o for o in (await client.get("/api/orders", headers=admin)).json()}
    step = 0.0006
    exp_b = math.ceil(math.hypot(r2.current_lat - (B_LAT - 0.003), r2.current_lng - B_LNG) / step)
    exp_a = math.ceil(math.hypot(r2.current_lat - A_LAT, r2.current_lng - A_LNG) / step) + math.ceil(0.01 / step)
    assert orders[ob]["eta_seconds"] == exp_b
    assert orders[oa]["eta_seconds"] == exp_a

    # Priority overrides proximity: flag the far order -> rider turns toward store A.
    await client.post(f"/api/orders/{oa}/priority", headers=admin)
    await run_ticks()
    r3 = await get(Rider, rider_id)
    assert dist(r3, A_LAT, A_LNG) < dist(r2, A_LAT, A_LNG)
    assert (await get(Order, ob)).status == "picked_up"  # B's dropoff deferred

    # Non-active orders carry no ETA.
    placed = (await client.post("/api/orders", json=body(store_a, A_LAT, A_LNG), headers=admin)).json()
    assert placed["eta_seconds"] is None


async def test_surge_multiplier(client, admin):
    # Pure thresholds: ratio = uncompleted orders / nearby free slots.
    assert surge_multiplier(0, 0) == 1.0
    assert surge_multiplier(1, 0) == 1.5
    assert surge_multiplier(2, 2) == 1.0
    assert surge_multiplier(3, 2) == 1.25
    assert surge_multiplier(4, 2) == 1.25
    assert surge_multiplier(5, 2) == 1.5

    s = await create_store(A_LAT, A_LNG)
    other = await create_store(B_LAT, B_LNG)

    async def surge() -> dict:
        stores = {x["id"]: x for x in (await client.get("/api/stores", headers=admin)).json()}
        return stores[s]

    assert (await surge())["surge_multiplier"] == 1.0  # no demand

    await client.post("/api/orders", json=body(s, A_LAT, A_LNG), headers=admin)
    st = await surge()
    assert (st["active_orders"], st["nearby_free_slots"], st["surge_multiplier"]) == (1, 0, 1.5)  # no supply

    await create_user("far@test.dev", "rider", lat=21.40, lng=79.40)  # ~38 km away: not nearby
    assert (await surge())["surge_multiplier"] == 1.5
    await create_user("near@test.dev", "rider", lat=A_LAT + 0.005, lng=A_LNG)  # ~0.5 km: 2 free slots
    st = await surge()
    assert (st["nearby_free_slots"], st["surge_multiplier"]) == (2, 1.0)

    for _ in range(2):
        await client.post("/api/orders", json=body(s, A_LAT, A_LNG), headers=admin)
    await client.post("/api/orders", json=body(other, B_LAT, B_LNG), headers=admin)  # other store's demand
    st = await surge()
    assert (st["active_orders"], st["surge_multiplier"]) == (3, 1.25)

    for _ in range(2):
        await client.post("/api/orders", json=body(s, A_LAT, A_LNG), headers=admin)
    assert (await surge())["surge_multiplier"] == 1.5  # 5 / 2

    rider_h = await auth_headers(client, "near@test.dev")
    assert "surge_multiplier" in (await client.get("/api/stores", headers=rider_h)).json()[0]


async def test_force_reassign(client, admin):
    store = await create_store(A_LAT, A_LNG)
    ra = await create_user("ra@test.dev", "rider", lat=A_LAT, lng=A_LNG)
    rb = await create_user("rb@test.dev", "rider", lat=A_LAT + 0.001, lng=A_LNG)
    rc = await create_user("rc@test.dev", "rider", lat=A_LAT + 0.02, lng=A_LNG, online=False)

    oid = (await client.post("/api/orders", json=body(store, A_LAT + 0.01, A_LNG), headers=admin)).json()["id"]
    assert (await client.post(f"/api/orders/{oid}/accept", headers=admin)).json()["rider_id"] == ra

    async def reassign(payload=None, headers=admin):
        return await client.post(f"/api/orders/{oid}/reassign", json=payload, headers=headers)

    r = await reassign({"rider_id": ra})
    assert r.status_code == 400 and "already assigned" in r.json()["detail"]
    r = await reassign({"rider_id": rc})
    assert r.status_code == 400 and "offline" in r.json()["detail"]
    assert (await reassign({"rider_id": 9999})).status_code == 404

    # 2-order cap: rider B full -> rejected.
    async with SessionLocal() as db:
        await db.execute(update(Rider).where(Rider.id == rb).values(active_orders_count=2))
        await db.commit()
    r = await reassign({"rider_id": rb})
    assert r.status_code == 400 and "capacity" in r.json()["detail"]

    # Auto-pick with B full and C offline -> nobody eligible.
    r = await reassign()
    assert r.status_code == 400 and "No other online rider" in r.json()["detail"]

    # Bring C online -> auto-pick nearest eligible (C), counts move atomically.
    await client.patch(f"/api/riders/{rc}/availability", json={"is_online": True}, headers=admin)
    r = await reassign()
    assert r.status_code == 200
    assert r.json()["rider_id"] == rc and r.json()["status"] == "rider_assigned" and r.json()["rider"]["id"] == rc
    assert (await get(Rider, ra)).active_orders_count == 0
    assert (await get(Rider, rc)).active_orders_count == 1

    # Explicit target with a free slot (A again).
    r = await reassign({"rider_id": ra})
    assert r.status_code == 200 and r.json()["rider_id"] == ra
    assert ((await get(Rider, ra)).active_orders_count, (await get(Rider, rc)).active_orders_count) == (1, 0)

    # Only rider_assigned orders; guards.
    placed = (await client.post("/api/orders", json=body(store, A_LAT, A_LNG), headers=admin)).json()["id"]
    r = await client.post(f"/api/orders/{placed}/reassign", json={"rider_id": rc}, headers=admin)
    assert r.status_code == 400 and "rider_assigned" in r.json()["detail"]
    assert (await client.post("/api/orders/9999/reassign", headers=admin)).status_code == 404
    rider_h = await auth_headers(client, "ra@test.dev")
    assert (await reassign({"rider_id": rc}, headers=rider_h)).status_code == 403
