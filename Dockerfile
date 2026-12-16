# Build from source by default. Release CI supplies the already verified site artifact.
ARG SITE_SOURCE=build
FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS base
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig*.json ./
RUN corepack enable && pnpm fetch --frozen-lockfile
COPY apps/ apps/
COPY packages/ packages/
COPY scripts/ scripts/
COPY config/ config/
COPY content/ content/
RUN pnpm install --offline --frozen-lockfile && pnpm build

FROM base AS artifact
COPY dist/ dist/
RUN test -s dist/manifest.json && test ! -e dist/.local-preview

FROM ${SITE_SOURCE} AS site
COPY packages/generator/src/headers.ts packages/generator/src/headers.ts
COPY scripts/docker-nginx.ts scripts/docker-nginx.ts
RUN node scripts/docker-nginx.ts > /app/nginx.conf

FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
COPY --from=site /app/dist/ /srv/market/
COPY --from=site /app/nginx.conf /etc/nginx/nginx.conf
USER nginx
RUN nginx -t
EXPOSE 8080
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
