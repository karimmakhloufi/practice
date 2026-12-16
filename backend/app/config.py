from pathlib import Path
from typing import Literal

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

    # Où séparer les pistes : "modal" (GPU à la demande, repli sur le CPU en cas d'échec)
    # ou "local" (CPU uniquement). Modal lit ses identifiants dans MODAL_TOKEN_ID et
    # MODAL_TOKEN_SECRET, ou dans ~/.modal.toml (créé par `modal token new`).
    separation: Literal["modal", "local"] = "modal"

    # Cookie de session marqué Secure (envoyé seulement en HTTPS) : à activer en production.
    # En développement, l'appli tourne en HTTP sur localhost.
    cookie_secure: bool = False
    session_days: int = 30
    # Durée d'une connexion de l'admin à la place d'un utilisateur.
    impersonation_hours: int = 2
    # Durée de validité des liens d'invitation et de réinitialisation du mot de passe.
    invitation_days: int = 7


settings = Settings()
