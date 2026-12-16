"""Gestion des comptes par l'admin : liens d'invitation et de réinitialisation, suppression,
connexion à la place d'un utilisateur."""

import shutil
import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response, status
from sqlalchemy import select

from app.auth import AdminUser, CurrentAuth, close_session, new_token, now, open_session
from app.config import settings
from app.db import SessionDep
from app.models import Invitation, Song, User
from app.schemas import InvitationCreate, InvitationLink, MeOut, UserOut
from app.storage import stems_dir, upload_path

router = APIRouter(prefix="/api/admin", tags=["admin"])


async def _link(
    session: SessionDep,
    admin: User,
    kind: str,
    role: str = "user",
    user_id: uuid.UUID | None = None,
) -> InvitationLink:
    token, digest = new_token()
    expires_at = now() + timedelta(days=settings.invitation_days)
    session.add(
        Invitation(
            token_hash=digest,
            kind=kind,
            role=role,
            user_id=user_id,
            created_by=admin.id,
            expires_at=expires_at,
        )
    )
    await session.commit()
    return InvitationLink(token=token, kind=kind, expires_at=expires_at)  # type: ignore[arg-type]


@router.get("/users", response_model=list[UserOut])
async def list_users(admin: AdminUser, session: SessionDep) -> list[User]:
    return list(await session.scalars(select(User).order_by(User.created_at)))


@router.post("/invitations", response_model=InvitationLink, status_code=status.HTTP_201_CREATED)
async def create_invitation(
    create: InvitationCreate, admin: AdminUser, session: SessionDep
) -> InvitationLink:
    return await _link(session, admin, "invite", role=create.role)


@router.post(
    "/users/{user_id}/reset", response_model=InvitationLink, status_code=status.HTTP_201_CREATED
)
async def create_reset_link(
    user_id: uuid.UUID, admin: AdminUser, session: SessionDep
) -> InvitationLink:
    if await session.get(User, user_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Compte introuvable")
    return await _link(session, admin, "reset", user_id=user_id)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(user_id: uuid.UUID, admin: AdminUser, session: SessionDep) -> None:
    """Supprime le compte, sa bibliothèque (fichiers compris), ses setlists et ses sessions."""
    if user_id == admin.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Impossible de supprimer son propre compte")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Compte introuvable")
    songs = list(await session.scalars(select(Song).where(Song.owner_id == user_id)))
    # La base supprime en cascade morceaux, setlists, sessions et liens du compte.
    await session.delete(user)
    await session.commit()
    for song in songs:
        upload_path(song.filename).unlink(missing_ok=True)
        shutil.rmtree(stems_dir(str(song.id)), ignore_errors=True)


@router.post("/users/{user_id}/impersonate", response_model=MeOut)
async def impersonate(
    user_id: uuid.UUID,
    admin: AdminUser,
    auth: CurrentAuth,
    response: Response,
    session: SessionDep,
    practice_session: Annotated[str | None, Cookie()] = None,
) -> MeOut:
    """Connecte l'admin à la place de l'utilisateur, pour une durée courte.

    La session de l'admin est remplacée par une session au nom de l'utilisateur, qui garde
    l'admin à l'origine : /api/auth/impersonation/stop le reconnecte à son propre compte.
    """
    if auth.impersonator_id is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Reviens d'abord sur ton compte")
    if user_id == admin.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "C'est ton propre compte")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Compte introuvable")
    if user.role == "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Impossible avec un compte admin")
    await close_session(practice_session, response, session)
    await open_session(user, response, session, impersonator=admin)
    return MeOut.model_validate(user).model_copy(update={"impersonator": admin.username})
