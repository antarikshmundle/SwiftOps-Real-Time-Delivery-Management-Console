# SwiftOps — Real-Time Delivery Management Console

A real-time operations console for hyperlocal delivery in Nagpur. Admins create and accept orders, watch riders move on a live map and track analytics. Riders see their own assignments update instantly. **All dispatch logic runs on the server.** The browser only renders state pushed over Socket.IO.

## 🚀 Live Links & Demo

<table>
  <tr><td>🌐 <b>Live Frontend (Vercel)</b></td><td><a href="https://swift-ops-real-time-delivery-manage.vercel.app/">swift-ops-real-time-delivery-manage.vercel.app</a></td></tr>
  <tr><td>🎬 <b>Demo Video (Google Drive)</b></td><td><a href="https://drive.google.com/drive/folders/16YKiBkJkbuUY80MF2xVE9YgwoUOhR8dd?usp=sharing">Watch the demo</a></td></tr>
  <tr><td>💻 <b>GitHub Repository</b></td><td><a href="https://github.com/antarikshmundle/SwiftOps-Real-Time-Delivery-Management-Console">antarikshmundle/SwiftOps-Real-Time-Delivery-Management-Console</a></td></tr>
  <tr><td>👤 <b>Portfolio</b></td><td><a href="https://antariksh-portfolio-six.vercel.app/">antariksh-portfolio-six.vercel.app</a></td></tr>
</table>

![CI](https://github.com/antarikshmundle/SwiftOps-Real-Time-Delivery-Management-Console/actions/workflows/ci.yml/badge.svg)

---

## Demo credentials

| Role | Email | Password | Lands on |
|---|---|---|---|
| Admin | `admin@swiftops.dev` | `admin123` | Operations Console |
| Rider | `rider1@swiftops.dev` … `rider10@swiftops.dev` | `rider123` | Rider Portal |

The login screen has **Fill Admin Demo** and **Fill Rider 1 Demo** buttons.

The seed creates 5 stores (Sitabuldi, Dharampeth, Sadar, Wardha Rd, Hingna Rd), 10 riders and 200 orders:

| Status | Orders |
|---|---|
| delivered | 149 |
| cancelled | 25 |
| placed | 10 |
| rider_assigned | 6 |
| picked_up | 10 |

Six riders start at 2/2 orders and four at 1/2, so **4 slots are free right after seeding** and accepting an order assigns a rider immediately.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React + TS + Tailwind (Vercel)"]
    A[Admin Console<br/>board · live map · analytics]
    R[Rider Portal<br/>own orders · mini map]
  end
  subgraph API["FastAPI + python-socketio (Render, 1 process)"]
    REST[REST /api/*<br/>JWT + role guards]
    D[Dispatch engine<br/>state machine · Haversine · 2-order cap]
    S[Simulation loop 1 Hz<br/>auto-cancel · retry · movement]
    IO[Socket.IO<br/>rooms: admin, rider:&lt;id&gt;]
  end
  DB[(PostgreSQL 15)]
  A & R -- "REST (hydrate + actions)" --> REST
  A & R <-- "state_update (push)" --> IO
  REST --> D --> DB
  S --> D
  S --> IO
  REST --> IO
```

| Layer | Stack |
|---|---|
| Backend | FastAPI, async SQLAlchemy 2 (asyncpg), Pydantic v2, PyJWT, bcrypt, python-socketio (ASGI) |
| Frontend | Vite, React 18, TypeScript, Tailwind CSS v4, react-leaflet + OpenStreetMap, socket.io-client, lucide-react |
| Data | PostgreSQL 15 in production; SQLite (aiosqlite) for tests and quick local runs |
| Ops | Docker Compose, GitHub Actions CI, Render Blueprint, Vercel |

### Server-side business rules

Every rule lives in `backend/app/services/`. The frontend only displays values; it never decides anything.

**1. Strict state machine** (`dispatch.py`). Any other transition returns **HTTP 400**:

```
placed ──► accepted ──► rider_assigned ──► picked_up ──► delivered
   │           │
   └───────────┴──► cancelled        (cancel allowed ONLY from placed | accepted)
```

**2. Haversine auto-assign.** `POST /api/orders/{id}/accept` moves an order to `accepted`, then immediately calls `auto_assign_order`:
- Candidates are riders with `is_online = true` and `active_orders_count < 2`.
- The order goes to the rider with the smallest great-circle distance to the order's store (ties go to the lowest rider id).
- The order becomes `rider_assigned`, gets its `rider_id` and `accepted_at`, and the rider's `active_orders_count` goes up by 1.

**3. 2-order concurrency cap.** Three layers enforce it:
- Postgres `SELECT … FOR UPDATE` row locks on the order and the candidate riders (SQLite in tests falls back gracefully).
- A process-wide `asyncio.Lock` that serialises the API handlers and the simulation tick.
- A database `CHECK (active_orders_count BETWEEN 0 AND 2)`.

If every rider is full, the order stays `accepted` and the loop retries it every second, oldest first. Cancelling an `accepted` order never leaves a rider slot used up.

**4. 1-second simulation tick** (`simulation.py`). Each tick, in one transaction:
1. **Auto-cancel:** `placed` orders older than **120 s** become `cancelled`.
2. **Retry assignment:** waiting `accepted` orders are assigned, **priority orders first**, then oldest first.
3. **Movement:** each busy rider moves **0.0006°/s (about 65 m/s)** toward their next stop. A store is the stop for a `rider_assigned` order, a customer for a `picked_up` one.
   - **Smart batching:** for a rider with 2 active orders, the next stop is chosen **priority first**, then by the **nearest waypoint** (Haversine). Ties go to the earliest accepted. So a rider may pick up a second order before dropping off the first.
   - When the rider is within one step, the position snaps to the target.
   - Arriving at the store sets `picked_up` and `picked_up_at`.
   - Arriving at the customer sets `delivered` and `delivered_at`, and lowers `active_orders_count` by 1 (never below 0).
4. **Broadcast:** a `state_update` goes out only if something changed.

**5. Socket.IO room isolation** (`realtime.py`). Clients connect with `auth: { token }`; invalid tokens are refused.
- Admins join room `admin` and receive every change.
- Riders join `rider:<id>` and receive **only their own orders and position**.

Payload: `{ ts, orders: OrderDetail[] (changed only), riders: RiderBrief[], stores (admin only, with surge) }`. Clients load everything over REST on each (re)connect, then apply pushes. There is no polling.

**6. Dispatch intelligence** (Phase 7):
- **Live ETA:** `OrderOut.eta_seconds` is computed every tick. For `rider_assigned` it is rider → store → customer; for `picked_up` it is rider → customer. The distance is divided by `RIDER_STEP_DEG` per tick. Other statuses get `null`.
- **Dynamic surge** (`services/surge.py`): each store gets a `surge_multiplier`. Demand is the store's uncompleted orders (`placed` through `picked_up`). Supply is the free slots of online riders within `SURGE_RADIUS_KM` (default 3 km).

  | Demand ÷ supply | `surge_multiplier` |
  |---|---|
  | ≤ 1, or no demand | `1.0` |
  | ≤ 2 | `1.25` |
  | > 2, or no free slots | `1.5` |

  Stores are re-broadcast in the admin `state_update` payload.
- **Force-reassign:** allowed only for `rider_assigned` orders. The target must be online, not the current rider, and below the 2-order cap. With no target given, the server picks the nearest such rider to the store. Both riders' counts change inside the dispatch lock. The previous rider's room is notified so the order disappears from their portal.

### API

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/health` | public | Liveness check, including a database ping |
| `POST` | `/api/auth/login` | public | `{email, password}` returns a JWT and `{id, name, email, role}` |
| `GET` | `/api/auth/me` | any | The current user |
| `GET` | `/api/stores` | any | All stores, with `surge_multiplier`, `active_orders` and `nearby_free_slots` |
| `GET` | `/api/riders` | admin | Riders with user info and active orders |
| `GET` | `/api/riders/me/orders` | rider | `{rider, active[], past[]}` |
| `PATCH` | `/api/riders/{id}/availability` | admin | `{is_online}`. Going offline returns 400 while the rider has active orders. |
| `GET` | `/api/orders?status=` | admin | Orders with store and rider details; optional status filter |
| `POST` | `/api/orders` | admin | Create an order in `placed` |
| `POST` | `/api/orders/simulate-rush` | admin | Place 5 random `placed` orders across the stores |
| `POST` | `/api/orders/bulk-accept` | admin | Atomically accepts the 10 oldest `placed` orders under the dispatch lock, auto-assigning each one (the 2-order cap still applies; extras wait as `accepted`). Returns `{accepted_count, assigned_count, waiting_count, order_ids}`. |
| `POST` | `/api/orders/{id}/accept` | admin | `placed` → `accepted`, then auto-assign |
| `POST` | `/api/orders/{id}/cancel` | admin | Only from `placed` or `accepted`; otherwise 400 |
| `POST` | `/api/orders/{id}/priority` | admin | Toggle `is_priority` on active orders (`placed` through `picked_up`); otherwise 400 |
| `POST` | `/api/orders/{id}/reassign` | admin | Optional body `{rider_id}`. Only for `rider_assigned` orders. Without a `rider_id`, the nearest other online rider with a free slot is chosen. Returns 400 if the target is offline, at capacity, or the same rider. |
| `GET` | `/api/analytics` | admin | Average delivery time, cancellation %, status counts, orders per rider |
| `GET` | `/api/analytics/export` | admin | CSV download of every order, with store, rider, priority and delivery time |

Interactive docs are at `http://localhost:8000/docs`. Use **Authorize** and paste the `access_token`.

---

## Running locally

### Option A: Docker Compose

Requires Docker Desktop.

```bash
cp .env.example .env                 # Windows PowerShell: Copy-Item .env.example .env
docker compose up --build -d         # db :5432 · backend :8000 · frontend :5173
```

The backend seeds the empty database on first boot (`AUTO_SEED_ON_EMPTY`, on by default). To reset the demo data at any time:

```bash
docker compose exec backend python -m app.seed --reset
```

Then open **http://localhost:5173**.

Useful commands:
- `docker compose logs -f backend`
- `docker compose down` stops the stack; `docker compose down -v` also wipes the database.

### Option B: Local without Docker

Requires Python 3.11 or newer and Node 20 or newer. The backend uses SQLite by default here, so you don't need Postgres. To use Postgres instead, set `DATABASE_URL=postgresql+asyncpg://user:pass@localhost:5432/swiftops`.

**Backend**, macOS / Linux:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL="sqlite+aiosqlite:///./swiftops.db"
python -m app.seed --reset           # optional: startup also auto-seeds an empty DB
uvicorn app.main:app --reload --port 8000
```

**Backend**, Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:DATABASE_URL = "sqlite+aiosqlite:///./swiftops.db"
python -m app.seed --reset           # optional: startup also auto-seeds an empty DB
uvicorn app.main:app --reload --port 8000
```

**Frontend**, in a second terminal:

```bash
cd frontend
npm install
npm run dev                          # http://localhost:5173
```

The frontend calls `http://localhost:8000` by default. To point it at a different API, create `frontend/.env.local` with `VITE_API_URL=https://your-api`.

> With SQLite, stop the backend before running `python -m app.seed --reset`. The 1-second simulation loop holds write locks.

### Seeding

```bash
cd backend
python -m app.seed            # adds whatever demo data is missing (safe to run repeatedly)
python -m app.seed --reset    # drops all tables, recreates them, reseeds 5 stores / 10 riders / 200 orders
```

The 10 seeded `placed` orders start with fresh timestamps. They are auto-cancelled after 2 minutes unless you accept them.

---

## Tests and CI

```bash
cd backend && pytest -q                   # 38 tests on a throwaway SQLite DB; the simulation loop is off
cd frontend && npm ci && npm run build    # strict TypeScript type-check plus production bundle
```

The tests cover:
- role guards (401/403)
- every invalid status transition
- assignment to the nearest rider
- the cancel rules, including that no rider slot is left in use
- the 2-order cap: the 11th order waits as `accepted` until a slot frees, then gets a rider
- 2-minute auto-cancel: 121 s yes, 110 s no
- step-by-step rider movement through pickup and delivery
- analytics
- `seed_if_empty`
- priority queueing and CSV export
- smart waypoint sequencing and live ETA
- surge thresholds
- force-reassign, including rejection when the target is at capacity or offline
- bulk-accept: 10 oldest orders accepted, the 2-order cap holds, and extras wait as `accepted`

`.github/workflows/ci.yml` runs on every push and pull request to `main`:

| Job | Runtime | Steps |
|---|---|---|
| `backend-tests` | Python 3.11 | `pip install -r requirements.txt` → `pytest -q` |
| `frontend-build` | Node 20 | `npm ci` → `npm run build` |

---

## Deployment

### Backend and database on Render

1. Push the repo to GitHub.
2. In Render, choose **New → Blueprint** and select the repo. Render reads `render.yaml` and creates:
   - **`swiftops-db`**: free PostgreSQL. Its `connectionString` is injected as `DATABASE_URL`, and `postgresql://` is rewritten to `postgresql+asyncpg://` automatically.
   - **`swiftops-api`**: free Python web service.
     - Root directory: `backend`. Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
     - Health check: `/health`.
     - Environment: `JWT_SECRET` is generated, `CORS_ORIGINS="*"`, `AUTO_SEED_ON_EMPTY=true`.
3. On first boot the empty database is seeded automatically, so no shell access is needed. Check `https://<api>.onrender.com/health`.

### Frontend on Vercel

1. **Add New → Project**, import the repo, and set **Root Directory** to `frontend`. The framework (Vite) is detected; `frontend/vercel.json` adds the SPA rewrite `/(.*) → /index.html`.
2. Add the environment variable `VITE_API_URL=https://<api>.onrender.com`. It is read at build time.
3. Deploy, then fill in the URLs at the top of this README.

**Hardening:** after the frontend is live, set `CORS_ORIGINS=https://<your-app>.vercel.app` on Render. Credentials are disabled automatically when the value is `*`; auth uses bearer tokens, not cookies.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgresql+asyncpg://swiftops:swiftops@localhost:5432/swiftops` | Async SQLAlchemy URL. `postgres://` and `postgresql://` are converted automatically. |
| `JWT_SECRET` | `change-me` | HMAC signing key. **Always override.** |
| `JWT_ALGORITHM` | `HS256` | JWT algorithm |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `1440` | Token lifetime |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated origins, or `*` |
| `AUTO_SEED_ON_EMPTY` | `true` | Seed demo data on startup when the `users` table is empty. Set `false` to boot with an empty database. |
| `SIMULATION_ENABLED` | `true` | Run the 1 Hz dispatch/movement loop |
| `VITE_API_URL` (frontend) | `http://localhost:8000` | API and Socket.IO base URL, set at build time |

The business-rule constants (`MAX_ACTIVE_ORDERS_PER_RIDER=2`, `AUTO_CANCEL_SECONDS=120`, `SIMULATION_TICK_SECONDS=1.0`, `RIDER_STEP_DEG=0.0006`) live in `backend/app/config.py`.

---

## Project structure

```
.
├── .github/workflows/ci.yml        # backend-tests + frontend-build
├── docker-compose.yml              # db (Postgres 15) · backend :8000 · frontend :5173
├── render.yaml                     # Render Blueprint (free Postgres + web service)
├── backend/
│   ├── app/
│   │   ├── main.py                 # FastAPI + Socket.IO ASGI app, lifespan (tables, auto-seed, sim loop)
│   │   ├── config.py · database.py · models.py · schemas.py · auth.py · realtime.py · seed.py
│   │   ├── routers/                # auth · stores · riders · orders · analytics
│   │   └── services/               # dispatch (state machine, auto-assign) · simulation (1 Hz loop) · queries
│   └── tests/                      # test_phase1 · test_phase2 · test_phase4
└── frontend/
    ├── vercel.json                 # SPA rewrite
    └── src/
        ├── context/AuthContext.tsx # JWT in localStorage, role routing
        ├── lib/                    # api client, socket hook, types, utils
        ├── components/             # LiveMap · OrdersBoard · RiderDrawer · CreateOrderModal · AnalyticsView · ui
        └── pages/                  # Login · AdminDashboard · RiderDashboard
```

---

## Notes and limitations

- **Run one backend process.** The `asyncio.Lock` and the simulation loop are per-process. Postgres row locks and the CHECK constraint keep data correct across processes, but several workers would each run a simulation loop.
- **Render free tier:** the service sleeps after about 15 minutes idle, so the first request takes around 30–60 s and the simulation pauses while asleep. Free Postgres instances expire after 30 days.
- **Map tiles** come from the public OpenStreetMap servers, which is fine for demos. Use a tile provider for real traffic.
- **Rider speed** (about 65 m/s) is deliberately unrealistic so full delivery cycles fit into a short demo.

<!-- Final submission check: Dec 19, 2026 -->
