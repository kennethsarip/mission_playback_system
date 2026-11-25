# Production: the app is built once and served as static files by unprivileged nginx (no Node at
# runtime, no root). `make dev` uses the `dev` stage instead: the Vite dev server with hot reload.

FROM node:24-bookworm-slim AS deps
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci

# Hot-reload dev server, for docker-compose.dev.yml (the source is bind-mounted over /web).
FROM deps AS dev
ENV PATH=/web/node_modules/.bin:$PATH
CMD ["npm", "start", "--", "--port", "8080"]

FROM deps AS build
COPY . .
# Baked in at build time: Vite inlines import.meta.env.VITE_API_URL (src/config.ts).
ARG VITE_API_URL=http://localhost:8000
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 8080
