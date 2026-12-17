import math
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import inspect as sa_inspect
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    Numeric,
    String,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.config import settings
from app.database import Base

USER_ROLES = ("admin", "rider")
ORDER_STATUSES = ("placed", "accepted", "rider_assigned", "picked_up", "delivered", "cancelled")
ACTIVE_ORDER_STATUSES = ("rider_assigned", "picked_up")

LatLng = tuple[float, float]


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ticks(a: LatLng, b: LatLng) -> int:
    """Simulation ticks to cover a->b (the simulation steps RIDER_STEP_DEG per tick in lat/lng space)."""
    return math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / settings.RIDER_STEP_DEG)


def estimate_eta_seconds(status: str, rider: LatLng, store: LatLng, customer: LatLng) -> int | None:
    """Direct-route ETA to the customer: rider->store->customer when awaiting pickup, rider->customer after."""
    if status == "rider_assigned":
        steps = _ticks(rider, store) + _ticks(store, customer)
    elif status == "picked_up":
        steps = _ticks(rider, customer)
    else:
        return None
    return int(round(steps * settings.SIMULATION_TICK_SECONDS))


def _in(col: str, values: tuple[str, ...]) -> str:
    return f"{col} IN ({', '.join(repr(v) for v in values)})"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(_in("role", USER_ROLES), name="ck_users_role"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, server_default=func.now(), nullable=False
    )

    rider: Mapped["Rider | None"] = relationship(back_populates="user", uselist=False)


class Store(Base):
    __tablename__ = "stores"
    __table_args__ = (
        CheckConstraint("lat >= -90 AND lat <= 90", name="ck_stores_lat"),
        CheckConstraint("lng >= -180 AND lng <= 180", name="ck_stores_lng"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    address: Mapped[str] = mapped_column(String(255), nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)

    orders: Mapped[list["Order"]] = relationship(back_populates="store")


class Rider(Base):
    __tablename__ = "riders"
    __table_args__ = (
        CheckConstraint(
            "active_orders_count >= 0 AND active_orders_count <= 2",
            name="ck_riders_active_orders_count",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    current_lat: Mapped[float] = mapped_column(Float, nullable=False)
    current_lng: Mapped[float] = mapped_column(Float, nullable=False)
    is_online: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    active_orders_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)

    user: Mapped[User] = relationship(back_populates="rider")
    orders: Mapped[list["Order"]] = relationship(back_populates="rider")

    # Require `user` to be eager-loaded (async sessions cannot lazy-load).
    @property
    def name(self) -> str:
        return self.user.name

    @property
    def email(self) -> str:
        return self.user.email


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(_in("status", ORDER_STATUSES), name="ck_orders_status"),
        CheckConstraint("amount > 0", name="ck_orders_amount_positive"),
        CheckConstraint("customer_lat >= -90 AND customer_lat <= 90", name="ck_orders_lat"),
        CheckConstraint("customer_lng >= -180 AND customer_lng <= 180", name="ck_orders_lng"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("stores.id", ondelete="RESTRICT"), index=True, nullable=False)
    rider_id: Mapped[int | None] = mapped_column(
        ForeignKey("riders.id", ondelete="SET NULL"), index=True, nullable=True
    )
    customer_name: Mapped[str] = mapped_column(String(120), nullable=False)
    customer_lat: Mapped[float] = mapped_column(Float, nullable=False)
    customer_lng: Mapped[float] = mapped_column(Float, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20), default="placed", server_default="placed", index=True, nullable=False
    )
    # Added in Phase 6; database.ensure_schema() back-fills the column on existing deployments.
    is_priority: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, server_default=func.now(), index=True, nullable=False
    )
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    picked_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # Phase 8 (additive)

    store: Mapped[Store] = relationship(back_populates="orders")
    rider: Mapped[Rider | None] = relationship(back_populates="orders")

    @property
    def waypoint(self) -> LatLng:
        """Next physical stop: the store until picked up, then the customer. Requires `store` loaded."""
        if self.status == "rider_assigned":
            return (self.store.lat, self.store.lng)
        return (self.customer_lat, self.customer_lng)

    @property
    def eta_seconds(self) -> int | None:
        """Live ETA for active orders. Never triggers a lazy load: None unless rider + store are loaded."""
        if self.status not in ACTIVE_ORDER_STATUSES:
            return None
        unloaded = sa_inspect(self).unloaded
        if "rider" in unloaded or "store" in unloaded or self.rider is None:
            return None
        return estimate_eta_seconds(
            self.status,
            (self.rider.current_lat, self.rider.current_lng),
            (self.store.lat, self.store.lng),
            (self.customer_lat, self.customer_lng),
        )
