# Practice : apprendre des morceaux à la guitare

Appli web pour s'entraîner sur un backing track (le morceau original sans la guitare), avec boucle A-B, ralenti et paroles. Le plan complet est dans [PLAN.md](PLAN.md).

## Structure

```
backend/          API FastAPI + worker arq (Python 3.12, géré avec uv)
  app/            API : routes, modèles SQLAlchemy, configuration
  worker/         Worker : séparation des pistes avec Demucs (CPU)
  alembic/        Migrations de la base de données
frontend/         React + TypeScript (Vite), forme d'onde avec wavesurfer.js
compose.yaml      PostgreSQL et Redis pour le développement
storage/          Fichiers audio importés et pistes séparées (créé automatiquement)
```

Le worker ne touche jamais la base : il lit ses tâches dans Redis et signale l'avancement à l'API (`/internal/...`).

## Prérequis

- [uv](https://docs.astral.sh/uv/) (installe aussi Python 3.12)
- Node.js 20 ou plus
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), pour PostgreSQL et Redis
- [ffmpeg](https://ffmpeg.org/), utilisé par Demucs pour lire les fichiers audio. Sous Windows : `winget install Gyan.FFmpeg`

## Lancer en développement

Dans quatre terminaux :

```bash
# 1. PostgreSQL et Redis
docker compose up -d

# 2. API (http://localhost:8000, documentation sur /docs)
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload

# 3. Worker (nécessaire seulement pour séparer les pistes)
cd backend
uv sync --extra worker      # installe Demucs et PyTorch CPU (environ 1 Go)
uv run arq worker.main.WorkerSettings

# 4. Frontend (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Au premier lancement, Demucs télécharge le modèle `htdemucs_6s` (environ 50 Mo).

## Commandes utiles

```bash
# Backend : lint et formatage
cd backend && uv run ruff check . && uv run ruff format .

# Nouvelle migration après une modification de app/models.py
cd backend && uv run alembic revision --autogenerate -m "description"

# Frontend : vérification des types et build
cd frontend && npm run build
```
