# Practice : apprendre des morceaux à la guitare

Appli web pour s'entraîner sur un backing track (le morceau original sans la guitare), avec mixer de pistes, ralenti, transposition et paroles. Le plan complet est dans [PLAN.md](PLAN.md).

## Structure

```
backend/          API FastAPI + worker arq (Python 3.12, géré avec uv)
  app/            API : routes, modèles SQLAlchemy, configuration
  worker/         Worker : séparation des pistes avec Demucs (CPU)
  alembic/        Migrations de la base de données
  Dockerfile      Deux cibles : api (léger) et worker (Demucs + PyTorch CPU + ffmpeg)
frontend/         React + TypeScript (Vite), forme d'onde avec wavesurfer.js
compose.yaml      Environnement de développement complet
storage/          Fichiers audio importés et pistes séparées (créé automatiquement)
```

Le worker ne touche jamais la base : il lit ses tâches dans Redis et signale l'avancement à l'API (`/internal/...`).

## Prérequis

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Docker Compose 2.23 ou plus récent)

## Lancer en développement

```bash
docker compose up --watch
```

- Frontend : http://localhost:5173
- API et sa documentation : http://localhost:8000/docs

Le premier lancement est long : l'image du worker contient PyTorch et ffmpeg (environ 1,5 Go), et Demucs télécharge son modèle `htdemucs_6s` à la première séparation. Ce modèle est conservé dans un volume Docker.

Avec `--watch` :
- toute modification du code est copiée dans les conteneurs. L'API et le frontend se rechargent tout seuls, et le worker redémarre ;
- toute modification de `pyproject.toml`, `uv.lock`, `package.json` ou `package-lock.json` reconstruit l'image concernée ;
- les migrations Alembic sont appliquées à chaque démarrage de l'API.

Pour tout arrêter : `Ctrl+C`, puis `docker compose down`. Ajoute `-v` pour effacer aussi la base de données.

## Pour l'éditeur (facultatif)

Pour avoir l'autocomplétion et les vérifications dans VS Code, installe aussi les dépendances en local. Il faut [uv](https://docs.astral.sh/uv/) et Node.js 20 ou plus récent.

```bash
cd backend && uv sync
cd frontend && npm install
```

## Commandes utiles

```bash
# Nouvelle migration après une modification de app/models.py.
# À lancer en local (pas dans le conteneur), pour que le fichier arrive dans ton dossier.
# Se connecte au PostgreSQL de Docker sur localhost:5432.
cd backend && uv run alembic revision --autogenerate -m "description"

# Logs d'un service
docker compose logs -f worker

# Backend : lint et formatage (en local)
cd backend && uv run ruff check . && uv run ruff format .

# Frontend : vérification des types et build (en local)
cd frontend && npm run build
```
