from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Racine du dépôt (le dossier qui contient backend/ et frontend/).
ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Configuration lue depuis les variables d'environnement ou le fichier .env à la racine."""

    model_config = SettingsConfigDict(env_file=ROOT_DIR / ".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://practice:practice@localhost:5432/practice"
    redis_url: str = "redis://localhost:6379"
    storage_dir: Path = ROOT_DIR / "storage"

    # Adresse de l'API vue par le worker, et jeton partagé pour les routes internes.
    api_url: str = "http://localhost:8000"
    worker_token: str = "dev-worker-token"


settings = Settings()
