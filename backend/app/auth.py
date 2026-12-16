"""Mots de passe, sessions par cookie et dépendances FastAPI pour l'utilisateur connecté."""

import hashlib
import secrets
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Cookie, Depends, HTTPException, Response, status
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import SessionDep
from app.models import AuthSession, User

SESSION_COOKIE = "practice_session"

_hasher = PasswordHasher()
# Empreinte d'un mot de passe quelconque : vérifiée quand l'identifiant n'existe pas, pour que la
# réponse prenne le même temps et ne révèle pas quels comptes existent.
_DUMMY_HASH = _hasher.hash("practice-dummy-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(user: User | None, password: str) -> bool:
    try:
        return _hasher.verify(user.password_hash if user else _DUMMY_HASH, password) and bool(user)
    except (VerifyMismatchError, InvalidHashError):
        return False


def new_token() -> tuple[str, str]:
    """Jeton aléatoire à donner (cookie, lien) et son empreinte, seule gardée en base."""
    token = secrets.token_urlsafe(32)
    return token, token_hash(token)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def now() -> datetime:
    return datetime.now(UTC)


async def open_session(
    user: User, response: Response, session: AsyncSession, impersonator: User | None = None
) -> None:
    """Crée une session pour l'utilisateur et pose le cookie correspondant.

    impersonator : admin qui se connecte à la place de l'utilisateur, pour une durée courte.
    """
    token, digest = new_token()
    if impersonator is None:
        max_age = timedelta(days=settings.session_days)
    else:
        max_age = timedelta(hours=settings.impersonation_hours)
    session.add(
        AuthSession(
            token_hash=digest,
            user_id=user.id,
            impersonator_id=impersonator.id if impersonator else None,
            expires_at=now() + max_age,
        )
    )
    # Au passage, on fait le ménage des sessions expirées.
    await session.execute(delete(AuthSession).where(AuthSession.expires_at < now()))
    await session.commit()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(max_age.total_seconds()),
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


async def close_session(token: str | None, response: Response, session: AsyncSession) -> None:
    if token:
        await session.execute(
            delete(AuthSession).where(AuthSession.token_hash == token_hash(token))
        )
        await session.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")


async def current_auth(
    session: SessionDep,
    practice_session: Annotated[str | None, Cookie()] = None,
) -> AuthSession:
    """Session valide désignée par le cookie."""
    if practice_session:
        auth = await session.get(AuthSession, token_hash(practice_session))
        if auth is not None and auth.expires_at > now():
            return auth
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Connexion requise")


async def current_user(
    session: SessionDep, auth: Annotated[AuthSession, Depends(current_auth)]
) -> User:
    """Utilisateur de la session : celui à la place duquel l'admin s'est connecté, le cas échéant."""
    user = await session.get(User, auth.user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Connexion requise")
    return user


async def admin_user(user: Annotated[User, Depends(current_user)]) -> User:
    if user.role != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Réservé à l'admin")
    return user


CurrentAuth = Annotated[AuthSession, Depends(current_auth)]
CurrentUser = Annotated[User, Depends(current_user)]
AdminUser = Annotated[User, Depends(admin_user)]


class LoginLimiter:
    """Limite les essais de mot de passe ratés par identifiant, en mémoire (une seule API)."""

    def __init__(self, max_failures: int = 10, window_s: float = 15 * 60) -> None:
        self.max_failures = max_failures
        self.window_s = window_s
        self._failures: dict[str, deque[float]] = defaultdict(deque)

    def _recent(self, key: str) -> deque[float]:
        failures = self._failures[key]
        limit = time.monotonic() - self.window_s
        while failures and failures[0] < limit:
            failures.popleft()
        return failures

    def blocked(self, key: str) -> bool:
        return len(self._recent(key)) >= self.max_failures

    def failed(self, key: str) -> None:
        self._recent(key).append(time.monotonic())

    def succeeded(self, key: str) -> None:
        self._failures.pop(key, None)


login_limiter = LoginLimiter()
