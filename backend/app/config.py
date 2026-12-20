from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite:///./handtype_cricket.db"
    allowed_origins: str = "http://localhost:3000,http://127.0.0.1:5500,http://localhost:8000"
    rate_limit_per_token_per_minute: int = 60
    rate_limit_per_ip_per_minute: int = 120
    max_request_body_bytes: int = 131072
    log_level: str = "INFO"
    timed_max_balls: int = 120
    blocklist_path: str = "app/blocklist.txt"
    environment: str = "development"

    @property
    def cors_origins(self) -> list[str]:
        return [
            origin.strip().rstrip("/")
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @property
    def resolved_blocklist_path(self) -> Path:
        return Path(self.blocklist_path)


settings = Settings()
