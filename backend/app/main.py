from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from arq import create_pool
from arq.connections import RedisSettings
from fastapi import FastAPI

from app.config import settings
from app.db import engine
from app.routers import admin, auth, internal, setlists, songs
from app.storage import ensure_dirs


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    ensure_dirs()
    app.state.arq = await create_pool(RedisSettings.from_dsn(settings.redis_url))
    yield
    await app.state.arq.aclose()
    await engine.dispose()


app = FastAPI(title="Practice — entraînement guitare", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(songs.router)
app.include_router(setlists.router)
app.include_router(internal.router)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
