from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    DATABASE_URL: str = "postgresql+asyncpg://swiftops:swiftops@localhost:5432/swiftops"
    JWT_SECRET: str = "change-me"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440
    CORS_ORIGINS: str = "http://localhost:5173"

    # Business rules (enforced server-side only)
    MAX_ACTIVE_ORDERS_PER_RIDER: int = 2
    AUTO_CANCEL_SECONDS: int = 120
    SIMULATION_TICK_SECONDS: float = 1.0
    RIDER_STEP_DEG: float = 0.0006
    SURGE_RADIUS_KM: float = 3.0  # free rider slots within this radius count as a store's supply
    SIMULATION_ENABLED: bool = True
    AUTO_SEED_ON_EMPTY: bool = True  # seed demo data on startup when the users table is empty

    @field_validator("DATABASE_URL")
    @classmethod
    def _force_async_driver(cls, v: str) -> str:
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://"):]
        if v.startswith("postgresql://"):
            v = "postgresql+asyncpg://" + v[len("postgresql://"):]
        return v

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
