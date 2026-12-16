"""Order lifecycle + rider auto-assignment (server-side only).

Phase 2: status transition rules, nearest-rider auto-assign respecting
MAX_ACTIVE_ORDERS_PER_RIDER, auto-cancel after AUTO_CANCEL_SECONDS.
"""

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "placed": {"accepted", "cancelled"},
    "accepted": {"rider_assigned", "cancelled"},
    "rider_assigned": {"picked_up", "cancelled"},
    "picked_up": {"delivered"},
    "delivered": set(),
    "cancelled": set(),
}


def can_transition(current: str, target: str) -> bool:
    return target in ALLOWED_TRANSITIONS.get(current, set())
