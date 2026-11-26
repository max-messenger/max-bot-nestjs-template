# syntax=docker/dockerfile:1
# Production-образ приложения (multi-stage).
#
# Базовый образ и npm-реестр можно переопределить на этапе сборки:
#   docker build --build-arg NODE_IMAGE=node:24-alpine .

ARG NODE_IMAGE=node:24.22.3-alpine
ARG NPM_REGISTRY=https://registry.npmjs.org

FROM ${NODE_IMAGE} AS builder

# Глобальные ARG (до FROM) видны только в FROM — переобъявляем для RUN
ARG NPM_REGISTRY

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --registry=${NPM_REGISTRY}

# Всё нужное для генерации (schema, prisma.config.ts, tsconfig.json) берём из контекста.
COPY . .

# Генерация строго после COPY и поверх любых локальных артефактов:
# клиент Prisma 7 пишется в src/generated и компилируется вместе с проектом.
RUN rm -rf src/generated && npx prisma generate && npx nest build

# Страховка: dist на месте и в нём нет require("*.ts") — признак клиента,
# сгенерированного без importFileExtension (ломается в рантайме).
RUN test -d dist && ! grep -rlE 'require\("[^"]*\.ts"\)' dist

# --- Runtime ---
FROM ${NODE_IMAGE}

WORKDIR /app

ARG NPM_REGISTRY

ENV NODE_ENV=production

COPY package.json package-lock.json ./
# `prisma` CLI нужен в рантайме: миграции применяются при старте приложения.
RUN npm ci --omit=dev --registry=${NPM_REGISTRY} && npm cache clean --force

# Клиент Prisma 7 генерируется в src/generated → попадает в dist на этапе сборки,
# поэтому копировать node_modules/.prisma (как в Prisma 6) не нужно.
COPY --from=builder /app/dist ./dist
COPY prisma ./prisma
# Конфиг CLI: `prisma migrate deploy` при старте читает url датасорса отсюда
COPY prisma.config.ts ./

# Непривилегированный пользователь из базового образа (node:alpine уже содержит `node`)
RUN chown -R node:node /app
USER node

EXPOSE 8080

CMD ["node", "dist/main.js"]
