COMPOSE ?= docker compose
COMPOSE_FILE := docker-compose.yaml
IMAGE ?= max-bot-nestjs-template

APP_VERSION ?= $(shell node -p "require('./package.json').version")
GIT_SHA ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
GIT_BRANCH ?= $(shell git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)
BUILD_TIME ?= $(shell date -u +%Y-%m-%dT%H:%M:%SZ)

# Параметры smoke-проверки трейсов: имя сервиса совпадает с package.json,
# Tempo по умолчанию слушает 3200 (docker-compose.yaml). OTEL_FLUSH_WAIT —
# пауза перед запросом: batch-экспортёр отправляет спаны раз в 5 с, ещё ~10-15 с
# Tempo доводит их до поискового индекса. SMOKE_REQUESTS — число запросов к
# healthz: спаны берутся не все (OTEL_TRACES_SAMPLER_ARG, по умолчанию 0.1),
# поэтому один запрос почти наверняка не попадёт в выборку.
SERVICE_NAME ?= $(shell node -p "require('./package.json').name" 2>/dev/null || echo unknown)
SYSTEM_PORT ?= 8082
TEMPO_URL ?= http://localhost:3200
OTEL_FLUSH_WAIT ?= 20
SMOKE_LIMIT ?= 5
SMOKE_REQUESTS ?= 100

# Цели — команды, а не файлы: без .PHONY каталоги docs/, dist/, coverage/
# в рабочем дереве делают одноимённые цели «up to date» и они не выполняются.
.PHONY: dev_env_up dev_env_down env-cleanup generate migrate-new migrate-up migrate-reset \
	lint test test-e2e test-integration docs build docker-build start start-dev type-check smoke-tracing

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

test-integration: ## Интеграционные тесты репозиториев и сторов (нужны Postgres и Redis: make dev_env_up)
	npm run test:integration

docs: ## Сгенерировать артефакт контракта OpenAPI (docs/openapi.json)
	npm run docs

build: ## Сборка (nest build)
	npx nest build

docker-build: ## Собрать production-образ (build-args: версия, коммит, ветка, время сборки)
	docker build -t $(IMAGE) \
		--build-arg APP_VERSION=$(APP_VERSION) \
		--build-arg GIT_SHA=$(GIT_SHA) \
		--build-arg GIT_BRANCH=$(GIT_BRANCH) \
		--build-arg BUILD_TIME=$(BUILD_TIME) \
		.

start: ## Запуск собранного приложения (с preload OTel-инструментаций)
	node --require ./dist/telemetry/register.js dist/main.js

start-dev: ## Запуск в watch-режиме (с preload OTel-инструментаций)
	npx nest start --watch --exec ./scripts/node-otel.sh

type-check: ## Проверка типов без сборки (src + test)
	npx tsc --noEmit && npx tsc --noEmit -p tsconfig.test.json

smoke-tracing: ## Проверить доставку спанов в Tempo: healthz → Tempo API (нужна инфраструктура и запущенное приложение с OTEL_ENABLED=true)
	@START=$$(date +%s); \
	curl -fsS -o /dev/null http://127.0.0.1:$(SYSTEM_PORT)/healthz \
		|| { echo "Нет ответа на http://127.0.0.1:$(SYSTEM_PORT)/healthz — запустите приложение с OTEL_ENABLED=true"; exit 1; }; \
	for i in $$(seq 1 $(SMOKE_REQUESTS)); do \
		curl -fsS -o /dev/null http://127.0.0.1:$(SYSTEM_PORT)/healthz || break; \
	done; \
	echo "healthz x$(SMOKE_REQUESTS) ok, ждём экспорт спанов..."; \
	sleep $(OTEL_FLUSH_WAIT); \
	END=$$(date +%s); \
	curl -fsS "$(TEMPO_URL)/api/search?q=%7Bresource.service.name%3D%22$(SERVICE_NAME)%22%7D&start=$$START&end=$$END&limit=$(SMOKE_LIMIT)" \
		| node -e 'let s="";process.stdin.on("data",function(d){s+=d}).on("end",function(){var r=JSON.parse(s);if(!r.traces.length){console.error("Свежих трейсов не найдено: проверьте OTEL_ENABLED, endpoint и логи SDK; при низком OTEL_TRACES_SAMPLER_ARG увеличьте SMOKE_REQUESTS");process.exit(1)}r.traces.forEach(function(t){console.log(t.rootTraceName+"  "+t.traceID+"  "+(t.durationMs||0)+"ms")});console.log("Трейсов найдено: "+r.traces.length)})'
