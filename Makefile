COMPOSE ?= docker compose
COMPOSE_FILE := docker-compose.yaml
IMAGE ?= max-bot-nestjs-template

dev_env_up: dev_env_down ## Поднять dev-инфраструктуру (postgres, redis, redpanda, tempo, prometheus, grafana, ...)
	$(COMPOSE) -f $(COMPOSE_FILE) up -d

dev_env_down: ## Остановить dev-инфраструктуру (контейнеры + volumes + orphans)
	$(COMPOSE) -f $(COMPOSE_FILE) down -v --remove-orphans

env-cleanup: ## Полная очистка dev-окружения: контейнеры, volumes, сети и dangling-образы
	$(COMPOSE) -f $(COMPOSE_FILE) down -v --remove-orphans || true
	docker volume prune -f
	docker network prune -f
	docker image prune -f

generate: ## Сгенерировать Prisma-клиент
	npx prisma generate

migrate-new: ## Создать миграцию: make migrate-new name=add_index
	npx prisma migrate dev --name $(name)

migrate-up: ## Применить миграции (prod-режим)
	npx prisma migrate deploy

migrate-reset: ## Пересоздать БД (данные будут удалены)
	npx prisma migrate reset --force

lint: ## Линтер с автофиксами
	npm run lint:fix

test: ## Юнит-тесты
	node --experimental-vm-modules node_modules/jest/bin/jest.js

test-e2e: ## E2E-тесты
	node --experimental-vm-modules node_modules/jest/bin/jest.js --config ./test/jest-e2e.json

build: ## Сборка (nest build)
	npx nest build

docker-build: ## Собрать production-образ
	docker build -t $(IMAGE) .

start: ## Запуск собранного приложения
	node dist/main.js

start-dev: ## Запуск в watch-режиме
	npx nest start --watch

type-check: ## Проверка типов без сборки (src + test)
	npx tsc --noEmit && npx tsc --noEmit -p tsconfig.test.json
