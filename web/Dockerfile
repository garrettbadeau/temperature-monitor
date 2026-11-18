# Build context is the repo root (see docker-compose.yml): web is an npm workspace that
# depends on packages/openapi, whose generated types are built by web's `prebuild` hook.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY packages/openapi/package.json packages/openapi/
RUN npm ci --workspace web --workspace packages/openapi
COPY packages/openapi packages/openapi
COPY web web
# Baked into the static export (next.config.mjs also tries to read the root .env, which isn't here).
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build -w web

FROM nginx:alpine
COPY --from=build /app/web/out /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
