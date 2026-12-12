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
RUN apk update \
    && apk upgrade --no-cache libxml2 \
    && installed="$(apk info -v libxml2 | sed 's/^libxml2-//')" \
    && test "$(apk version -t "$installed" 2.13.9-r3)" != "<"
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
