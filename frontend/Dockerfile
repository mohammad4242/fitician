FROM python:3.12-slim AS public-exercises
WORKDIR /workspace
COPY frontend/scripts/export-exercises.py frontend/scripts/export-exercises.py
COPY backend/app/exercises/seed_data.py backend/app/exercises/seed_data.py
COPY backend/app/exercises/enums.py backend/app/exercises/enums.py
COPY backend/app/exercises/curated_safety_notes.py backend/app/exercises/curated_safety_notes.py
COPY backend/app/exercises/media_metadata.py backend/app/exercises/media_metadata.py
COPY backend/app/exercises/catalog_categories.py backend/app/exercises/catalog_categories.py
COPY backend/app/exercises/taxonomy.py backend/app/exercises/taxonomy.py
COPY backend/app/exercises/publication_slugs.json backend/app/exercises/publication_slugs.json
COPY frontend/src/seo/exercise-publications.json frontend/src/seo/exercise-publications.json
RUN mkdir -p frontend/src/seo && python3 frontend/scripts/export-exercises.py

FROM node:20.19.4-bookworm-slim AS build

ARG VITE_MEDIA_PUBLIC_BASE_URL=
ENV VITE_MEDIA_PUBLIC_BASE_URL=${VITE_MEDIA_PUBLIC_BASE_URL}
ARG VITE_GOOGLE_CLIENT_ID=
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}

WORKDIR /workspace

COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY packages/fitician-core/package.json packages/fitician-core/package.json
COPY vendor vendor
RUN npm ci

COPY frontend frontend
COPY packages packages
COPY mobile/assets/landing/pic_land.jpg mobile/assets/landing/pic_land.jpg
COPY onboarding/F-first.gif onboarding/F-first-poster.webp onboarding/F-days.webp onboarding/trainingDaysPresentation.ts onboarding/
COPY onboarding/F-goal.gif onboarding/F-goal-poster.webp onboarding/trainingGoalPresentation.ts onboarding/
COPY onboarding/F-home-gym.webp onboarding/trainingLocationPresentation.ts onboarding/
COPY onboarding/goal-icons onboarding/goal-icons
COPY --from=public-exercises /workspace/frontend/src/seo/exercise-data.json frontend/src/seo/exercise-data.json
COPY --from=public-exercises /workspace/frontend/src/seo/exercise-categories.json frontend/src/seo/exercise-categories.json
ARG SENTRY_ORG=
ENV SENTRY_ORG=${SENTRY_ORG}
ARG SENTRY_PROJECT=
ENV SENTRY_PROJECT=${SENTRY_PROJECT}
ARG SENTRY_URL=https://us.sentry.io
ENV SENTRY_URL=${SENTRY_URL}
ARG SENTRY_BUILD_ARTIFACTS=0
ENV SENTRY_BUILD_ARTIFACTS=${SENTRY_BUILD_ARTIFACTS}
ARG VITE_SENTRY_DSN=
ENV VITE_SENTRY_DSN=${VITE_SENTRY_DSN}
ARG VITE_SENTRY_ENVIRONMENT=development
ENV VITE_SENTRY_ENVIRONMENT=${VITE_SENTRY_ENVIRONMENT}
ARG VITE_APP_BUILD_SHA=
ENV VITE_APP_BUILD_SHA=${VITE_APP_BUILD_SHA}
RUN --mount=type=secret,id=sentry_auth_token \
    npm run build:core \
    && npm run prepare:mediapipe --workspace frontend \
    && npm exec --workspace frontend -- tsc -b \
    && SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token 2>/dev/null || true)" \
       npm exec --workspace frontend -- vite build \
    && SEO_SERVER=1 npm exec --workspace frontend -- vite build --ssr src/seo/render.tsx --outDir dist-server
WORKDIR /workspace/frontend
RUN node scripts/prerender.mjs

FROM scratch AS sentry-artifacts
COPY --from=build /workspace/frontend/dist/assets /assets

FROM build AS public-build
RUN find /workspace/frontend/dist -type f -name '*.map' -delete

FROM nginx:1.27-alpine
ARG VITE_APP_BUILD_SHA=
LABEL org.opencontainers.image.revision=${VITE_APP_BUILD_SHA}

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=public-build /workspace/frontend/dist /usr/share/nginx/html

COPY --from=build /workspace/frontend/dist/nginx-member-routes.conf /etc/nginx/conf.d/member-routes.inc

EXPOSE 80
