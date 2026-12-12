FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
# The live editor imports the document schema it shares with the backend (the @live-schema alias).
COPY backend/src/live-documents/schema ./backend/src/live-documents/schema
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build -- --configLoader runner

FROM ghcr.io/nginx/nginx-unprivileged:1.30.7-alpine3.24@sha256:0c53a1f2890c3526bfd201440f0fd3970e5b78f80630f58284aad0d34b5ec7bd
USER root
# Patched Alpine packages the nginx base image lags behind on; each must reach at least the
# fixed version, or the build stops.
RUN apk update \
    && apk upgrade --no-cache libxml2 busybox busybox-binsh libcrypto3 libssl3 \
    && at_least() { installed="$(apk info -v "$1" | sed "s/^$1-//")"; test "$(apk version -t "$installed" "$2")" != "<" || { echo "$1 $installed is older than $2"; exit 1; }; } \
    && at_least libxml2 2.13.9-r3 \
    && at_least busybox 1.37.0-r32 \
    && at_least libcrypto3 3.5.10-r0 \
    && at_least libssl3 3.5.10-r0
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
