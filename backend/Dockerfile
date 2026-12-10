# Image du backend, avec deux cibles :
#   api    : FastAPI (léger)
#   worker : arq + Demucs + PyTorch CPU + ffmpeg (lourd, environ 1,5 Go)
# Les dépendances sont installées avant de copier le code : modifier le code ne
# réinstalle rien, seul un changement de pyproject.toml ou uv.lock le fait.

FROM python:3.12-slim AS python-base
COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /uvx /bin/
ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH"
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./


FROM python-base AS api-deps
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev


FROM python-base AS worker-deps
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --extra worker


FROM api-deps AS api
COPY . .
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]


FROM worker-deps AS worker
COPY . .
CMD ["arq", "worker.main.WorkerSettings"]
