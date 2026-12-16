"""Connexion, déconnexion, et pages ouvertes depuis un lien d'invitation ou de réinitialisation."""

import re
from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    CurrentAuth,
    CurrentUser,
    close_session,
    hash_password,
    login_limiter,
    now,
    open_session,
    token_hash,
    verify_password,
)
from app.db import SessionDep
from app.models import AuthSession, Invitation, User
from app.schemas import (
    USERNAME_PATTERN,
    InvitationAccept,
    InvitationInfo,
    LoginIn,
    MeOut,
    UserOut,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

INVALID_LINK = "Lien invalide, déjà utilisé ou expiré : demande-en un nouveau."


@router.post("/login", response_model=UserOut)
async def login(credentials: LoginIn, response: Response, session: SessionDep) -> User:
    username = credentials.username.strip().lower()
    if login_limiter.blocked(username):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Trop d'essais : réessaie dans quelques minutes."
        )
    user = await session.scalar(select(User).where(User.username == username))
    if not verify_password(user, credentials.password):
        login_limiter.failed(username)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Identifiant ou mot de passe incorrect")
    login_limiter.succeeded(username)
    assert user is not None
    await open_session(user, response, session)
    return user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    session: SessionDep,
    practice_session: Annotated[str | None, Cookie()] = None,
) -> None:
    await close_session(practice_session, response, session)


@router.get("/me", response_model=MeOut)
async def me(user: CurrentUser, auth: CurrentAuth, session: SessionDep) -> MeOut:
    impersonator = await session.get(User, auth.impersonator_id) if auth.impersonator_id else None
    return MeOut.model_validate(user).model_copy(
        update={"impersonator": impersonator.username if impersonator else None}
    )


@router.post("/impersonation/stop", response_model=MeOut)
async def stop_impersonation(
    auth: CurrentAuth,
    response: Response,
    session: SessionDep,
    practice_session: Annotated[str | None, Cookie()] = None,
) -> MeOut:
    """L'admin connecté à la place d'un utilisateur revient sur son propre compte."""
    admin = await session.get(User, auth.impersonator_id) if auth.impersonator_id else None
    if admin is None or admin.role != "admin":
        raise HTTPException(status.HTTP_409_CONFLICT, "Pas de connexion à la place d'un compte")
    await close_session(practice_session, response, session)
    await open_session(admin, response, session)
    return MeOut.model_validate(admin)


async def _valid_invitation(token: str, session: AsyncSession) -> Invitation:
    invitation = await session.get(Invitation, token_hash(token), with_for_update=True)
    if invitation is None or invitation.used_at is not None or invitation.expires_at < now():
        raise HTTPException(status.HTTP_404_NOT_FOUND, INVALID_LINK)
    return invitation


@router.get("/invitations/{token}", response_model=InvitationInfo)
async def get_invitation(token: str, session: SessionDep) -> InvitationInfo:
    invitation = await _valid_invitation(token, session)
    username = None
    if invitation.kind == "reset" and invitation.user_id is not None:
        user = await session.get(User, invitation.user_id)
        username = user.username if user else None
    return InvitationInfo(kind=invitation.kind, username=username)  # type: ignore[arg-type]


@router.post("/invitations/{token}", response_model=UserOut)
async def accept_invitation(
    token: str, accept: InvitationAccept, response: Response, session: SessionDep
) -> User:
    """Crée le compte (invitation) ou change le mot de passe (réinitialisation), puis connecte."""
    invitation = await _valid_invitation(token, session)

    if invitation.kind == "invite":
        username = accept.username or ""
        if not re.fullmatch(USERNAME_PATTERN, username):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "Identifiant : 2 à 40 caractères, lettres sans accent, chiffres, « . », « - » "
                "ou « _ ».",
            )
        taken = await session.scalar(select(func.count()).where(User.username == username))
        if taken:
            raise HTTPException(status.HTTP_409_CONFLICT, "Cet identifiant est déjà pris")
        user = User(username=username, password_hash=hash_password(accept.password))
        user.role = invitation.role
        session.add(user)
    else:
        found = await session.get(User, invitation.user_id) if invitation.user_id else None
        if found is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, INVALID_LINK)
        user = found
        user.password_hash = hash_password(accept.password)
        # Nouveau mot de passe : les sessions ouvertes ailleurs sont fermées.
        await session.execute(delete(AuthSession).where(AuthSession.user_id == user.id))

    invitation.used_at = now()
    await session.flush()
    await open_session(user, response, session)
    return user
