#!/usr/bin/env bash
# Déploie l'état actuel du dépôt (fichiers non commités compris, sauf ceux ignorés par git)
# sur le serveur, puis reconstruit et relance les conteneurs.
#
#   deploy/deploy.sh            serveur : hôte ssh « hetzner »
#   DEPLOY_HOST=autre deploy/deploy.sh
#
# Les images sont construites sur le serveur : à faire de préférence quand personne ne lance de
# séparation sur le CPU (la construction prend de la RAM). Après le premier build, seules les
# couches modifiées sont refaites (le code, rarement torch).
set -euo pipefail

HOST="${DEPLOY_HOST:-hetzner}"
DIR=/srv/practice

cd "$(git rev-parse --show-toplevel)"

echo "→ Envoi du code vers $HOST:$DIR/src"
git ls-files -z --cached --others --exclude-standard \
  | tar --null -T - -czf - \
  | ssh "$HOST" "set -e
      test -f $DIR/.env || { echo 'Il manque $DIR/.env (voir .env.prod.example)'; exit 1; }
      rm -rf $DIR/src.new && mkdir -p $DIR/src.new $DIR/storage
      tar -xzf - -C $DIR/src.new
      rm -rf $DIR/src && mv $DIR/src.new $DIR/src"

echo "→ Construction et redémarrage"
ssh "$HOST" "set -e
  cd $DIR/src
  docker compose --env-file $DIR/.env -f compose.prod.yaml up -d --build --remove-orphans
  docker image prune -f > /dev/null
  docker compose --env-file $DIR/.env -f compose.prod.yaml ps --format '{{.Service}}: {{.Status}}'"
