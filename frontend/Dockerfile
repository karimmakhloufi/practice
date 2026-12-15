# Image du frontend, avec deux cibles :
#   dev : serveur de développement Vite (compose.yaml)
#   web : build statique servi par Caddy, qui relaie /api vers l'API (compose.prod.yaml)
#
# L'image web ne contient que le binaire de Caddy et les fichiers construits, déjà compressés :
# ni Node, ni système d'exploitation.

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci


FROM deps AS dev
COPY . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]


FROM deps AS build
COPY . .
RUN npm run build
# Versions compressées (Brotli et gzip) de chaque fichier texte, servies telles quelles par Caddy :
# meilleure compression qu'à la volée, et aucun calcul à chaque requête.
RUN node -e ' \
  const fs = require("fs"), path = require("path"), zlib = require("zlib"); \
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => \
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]); \
  for (const file of walk("dist").filter((f) => /\.(html|js|css|svg|json|txt|map)$/.test(f))) { \
    const data = fs.readFileSync(file); \
    fs.writeFileSync(file + ".br", zlib.brotliCompressSync(data, { \
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })); \
    fs.writeFileSync(file + ".gz", zlib.gzipSync(data, { level: 9 })); \
  }'


FROM caddy:2-alpine AS caddy


FROM scratch AS web
# Caddy est un binaire Go autonome : il n'a besoin d'aucune bibliothèque du système.
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=caddy /etc/mime.types /etc/mime.types
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
ENV XDG_CONFIG_HOME=/config \
    XDG_DATA_HOME=/data
WORKDIR /config
WORKDIR /data
WORKDIR /srv
EXPOSE 80
ENTRYPOINT ["/usr/bin/caddy"]
CMD ["run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
