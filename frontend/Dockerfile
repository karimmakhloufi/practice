# Serveur de développement Vite. L'image de production (build statique servi par Caddy)
# viendra en semaine 5.
FROM node:24-slim AS dev
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
