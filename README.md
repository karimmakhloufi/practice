# Practice : apprendre des morceaux à la guitare

Appli web pour s'entraîner sur un backing track (le morceau original sans la guitare), avec mixer de pistes, ralenti, transposition et paroles. Le plan complet est dans [PLAN.md](PLAN.md).

## Structure

```
backend/          API FastAPI + worker arq (Python 3.12, géré avec uv)
  app/            API : routes, modèles SQLAlchemy, configuration
  worker/         Worker : séparation des pistes avec Demucs (GPU chez Modal, CPU en secours)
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

Le premier lancement est long : l'image du worker contient PyTorch et un ffmpeg audio compilé pour l'occasion (environ 1,6 Go), et Demucs télécharge son modèle `htdemucs_6s` à la première séparation. Ce modèle est conservé dans un volume Docker.

Avec `--watch` :
- toute modification du code est copiée dans les conteneurs. L'API et le frontend se rechargent tout seuls, et le worker redémarre ;
- toute modification de `pyproject.toml`, `uv.lock`, `package.json` ou `package-lock.json` reconstruit l'image concernée ;
- les migrations Alembic sont appliquées à chaque démarrage de l'API.

Pour tout arrêter : `Ctrl+C`, puis `docker compose down`. Ajoute `-v` pour effacer aussi la base de données.

### Comptes

L'appli demande un compte, créé uniquement sur invitation. Pour le premier compte admin :

```bash
docker compose exec api python -m app.cli admin-link
```

Ouvre le lien affiché pour choisir ton identifiant et ton mot de passe. Ensuite, le bouton **Comptes** crée les liens d'invitation et de réinitialisation du mot de passe, à envoyer toi-même. Les morceaux importés avant les comptes n'ont pas de propriétaire : `docker compose exec api python -m app.cli adopt TON_IDENTIFIANT` les rattache à ton compte.

## Production

L'appli tourne sur https://practice.karimcode.fr, derrière le Caddy commun du serveur (réseau Docker `web`). La configuration est dans `compose.prod.yaml` : les fichiers importés vont dans `/srv/practice/storage`, et les secrets dans `/srv/practice/.env` (modèle : `.env.prod.example`).

```bash
deploy/deploy.sh
```

Le script envoie le code actuel (fichiers non commités compris, sauf ceux ignorés par git), construit les images sur le serveur et relance les conteneurs. Les migrations s'appliquent au démarrage de l'API. Pour un premier compte admin en production :

```bash
ssh hetzner 'cd /srv/practice/src && docker compose --env-file ../.env -f compose.prod.yaml exec api python -m app.cli admin-link https://practice.karimcode.fr'
```

## Pour l'éditeur (facultatif)

Pour avoir l'autocomplétion et les vérifications dans VS Code, installe aussi les dépendances en local. Il faut [uv](https://docs.astral.sh/uv/) et Node.js 20 ou plus récent.

```bash
cd backend && uv sync
cd frontend && npm install
```

## Séparation des pistes sur GPU (Modal)

La séparation tourne sur un GPU à la demande chez [Modal](https://modal.com). Le plan Starter est gratuit et donne 30 $ de crédit par mois, soit plusieurs milliers de morceaux. Si Modal n'est pas configuré ou échoue, le worker sépare sur le CPU, en 5 à 10 minutes par morceau.

À faire une fois :

1. Créer un compte sur modal.com (plan Starter), puis mettre une limite de dépense dans les réglages de facturation de l'espace de travail.
2. Créer un jeton et déployer la fonction :
   ```bash
   cd backend
   uv run --extra worker modal token new
   uv run --extra worker modal deploy -m worker.modal_separation
   ```
   Le premier déploiement construit l'image (PyTorch CUDA et modèle Demucs) : il faut compter quelques minutes.
3. Copier le jeton (*Settings > API Tokens*, ou le fichier `~/.modal.toml`) dans `.env` : `MODAL_TOKEN_ID` et `MODAL_TOKEN_SECRET`. Le worker dans Docker ne voit que ces variables.

Le déploiement est à refaire après toute modification de `worker/separation.py` ou de `worker/modal_separation.py`. Pour séparer uniquement sur le CPU, mettre `SEPARATION=local` dans `.env`.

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
