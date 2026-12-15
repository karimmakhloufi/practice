"""Commandes d'administration, à lancer dans le conteneur de l'API.

python -m app.cli admin-link [URL_DU_SITE]
    Lien d'invitation pour un compte admin : le premier compte se crée ainsi, puisque
    seul un admin peut inviter depuis l'appli. URL par défaut : http://localhost:5173.

python -m app.cli adopt IDENTIFIANT
    Rattache au compte les morceaux et setlists sans propriétaire (importés avant les comptes).
"""

import asyncio
import sys
from datetime import timedelta

from sqlalchemy import select, update

from app.auth import new_token, now
from app.config import settings
from app.db import SessionLocal, engine
from app.models import Invitation, Setlist, Song, User


async def admin_link(base_url: str) -> None:
    token, digest = new_token()
    expires_at = now() + timedelta(days=settings.invitation_days)
    async with SessionLocal() as session:
        session.add(
            Invitation(token_hash=digest, kind="invite", role="admin", expires_at=expires_at)
        )
        await session.commit()
    print(f"{base_url.rstrip('/')}/invitation/{token}")
    print(f"Valable jusqu'au {expires_at:%d/%m/%Y %H:%M} (UTC), une seule fois.")


async def adopt(username: str) -> None:
    async with SessionLocal() as session:
        user = await session.scalar(select(User).where(User.username == username.lower()))
        if user is None:
            sys.exit(f"Compte introuvable : {username}")
        songs = await session.execute(
            update(Song).where(Song.owner_id.is_(None)).values(owner_id=user.id)
        )
        setlists = await session.execute(
            update(Setlist).where(Setlist.owner_id.is_(None)).values(owner_id=user.id)
        )
        await session.commit()
    print(f"{songs.rowcount} morceau(x) et {setlists.rowcount} setlist(s) rattachés à {username}.")


async def main(args: list[str]) -> None:
    try:
        match args:
            case ["admin-link"]:
                await admin_link("http://localhost:5173")
            case ["admin-link", base_url]:
                await admin_link(base_url)
            case ["adopt", username]:
                await adopt(username)
            case _:
                sys.exit(__doc__)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
