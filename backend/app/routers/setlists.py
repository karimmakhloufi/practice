import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import CurrentUser
from app.db import SessionDep
from app.models import Setlist, Song, User
from app.schemas import SetlistCreate, SetlistOut, SetlistUpdate

router = APIRouter(prefix="/api/setlists", tags=["setlists"])


async def _get_setlist(setlist_id: uuid.UUID, user: User, session: AsyncSession) -> Setlist:
    """Setlist de l'utilisateur ; celles des autres sont introuvables (404)."""
    setlist = await session.get(Setlist, setlist_id)
    if setlist is None or setlist.owner_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Setlist introuvable")
    return setlist


@router.get("", response_model=list[SetlistOut])
async def list_setlists(user: CurrentUser, session: SessionDep) -> list[Setlist]:
    result = await session.scalars(
        select(Setlist).where(Setlist.owner_id == user.id).order_by(Setlist.created_at)
    )
    return list(result)


@router.post("", response_model=SetlistOut, status_code=status.HTTP_201_CREATED)
async def create_setlist(create: SetlistCreate, user: CurrentUser, session: SessionDep) -> Setlist:
    setlist = Setlist(owner_id=user.id, name=create.name.strip() or create.name, song_ids=[])
    session.add(setlist)
    await session.commit()
    return setlist


@router.patch("/{setlist_id}", response_model=SetlistOut)
async def update_setlist(
    setlist_id: uuid.UUID, update: SetlistUpdate, user: CurrentUser, session: SessionDep
) -> Setlist:
    setlist = await _get_setlist(setlist_id, user, session)
    if update.name is not None:
        setlist.name = update.name.strip() or update.name
    if update.song_ids is not None:
        # Uniquement des morceaux de sa propre bibliothèque.
        wanted = set(update.song_ids)
        found = set(
            await session.scalars(
                select(Song.id).where(Song.id.in_(wanted), Song.owner_id == user.id)
            )
        )
        if found != wanted:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")
        setlist.song_ids = [str(song_id) for song_id in update.song_ids]
    await session.commit()
    return setlist


@router.delete("/{setlist_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_setlist(setlist_id: uuid.UUID, user: CurrentUser, session: SessionDep) -> None:
    setlist = await _get_setlist(setlist_id, user, session)
    await session.delete(setlist)
    await session.commit()
