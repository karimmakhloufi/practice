import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import SessionDep
from app.models import Setlist, Song
from app.schemas import SetlistCreate, SetlistOut, SetlistUpdate

router = APIRouter(prefix="/api/setlists", tags=["setlists"])


async def _get_setlist(setlist_id: uuid.UUID, session: AsyncSession) -> Setlist:
    setlist = await session.get(Setlist, setlist_id)
    if setlist is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Setlist introuvable")
    return setlist


@router.get("", response_model=list[SetlistOut])
async def list_setlists(session: SessionDep) -> list[Setlist]:
    result = await session.scalars(select(Setlist).order_by(Setlist.created_at))
    return list(result)


@router.post("", response_model=SetlistOut, status_code=status.HTTP_201_CREATED)
async def create_setlist(create: SetlistCreate, session: SessionDep) -> Setlist:
    setlist = Setlist(name=create.name.strip() or create.name, song_ids=[])
    session.add(setlist)
    await session.commit()
    return setlist


@router.patch("/{setlist_id}", response_model=SetlistOut)
async def update_setlist(
    setlist_id: uuid.UUID, update: SetlistUpdate, session: SessionDep
) -> Setlist:
    setlist = await _get_setlist(setlist_id, session)
    if update.name is not None:
        setlist.name = update.name.strip() or update.name
    if update.song_ids is not None:
        wanted = set(update.song_ids)
        found = set(await session.scalars(select(Song.id).where(Song.id.in_(wanted))))
        if found != wanted:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")
        setlist.song_ids = [str(song_id) for song_id in update.song_ids]
    await session.commit()
    return setlist


@router.delete("/{setlist_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_setlist(setlist_id: uuid.UUID, session: SessionDep) -> None:
    setlist = await _get_setlist(setlist_id, session)
    await session.delete(setlist)
    await session.commit()
