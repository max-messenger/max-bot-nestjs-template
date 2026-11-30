# Гайдлайны разработки сервисов

Документация по разработке сервисов MAX Bot + REST API (NestJS).

Общие соглашения и матрица обязательных проверок — в [AGENTS.md](../AGENTS.md).
Скиллы для типовых задач — в [.agents/skills](../.agents/skills).

<!-- example:start -->
В проекте есть рабочий пример (todo-лист): он служит эталоном реализации —
не упрощайте его.
<!-- example:end -->
<!-- template:start -->
Имена приложения при генерации заменяются, идентификаторы скиллов `max-bot-*`
остаются прежними.
<!-- template:end -->

## Основные документы

- [Архитектура](architecture.md) — слои, DI, границы модулей, обработка ошибок
- [Авторизация](auth.md) — `init_data` → JWT, guard, refresh-токены
- [Бот MAX](bot.md) — `BotService`, обработчики, webhook, состояния диалога
- [PostgreSQL и Prisma](postgresql.md) — клиент, репозитории, транзакции
- [Redis](redis.md) — ключи, TTL, Sentinel, Cluster, refresh-токены
- [gRPC](grpc.md) — гибридный сервер, health-протокол, клиенты внешних сервисов
- [Kafka](kafka.md) — аналитика, consumer group, деградация без брокера
- [S3 / файлы](s3.md) — объектное хранилище, ключи, presigned URL, лимиты
- [Очередь](queue.md) — фоновые задачи на Redis Streams, ack-режимы
- [Фоновые задачи](bgtasker.md) — пул воркеров, `drop`/`block`, таймауты
- [Rate limiting](rate-limiting.md) — token bucket, fail-open, метрики
- [Миграции БД](migrations.md) — `prisma migrate`, совместимость версий
- [Тестирование](testing.md) — unit, testkit бота, интеграционные, e2e, что мокать
- [Наблюдаемость](observability.md) — логи, метрики, health-check, Tempo
- [Чек-лист разработки](checklist.md) — пошаговый список перед коммитом

## Быстрый старт

1. Ознакомиться с [архитектурой](architecture.md).
2. Изучить примеры: [бот](bot.md), [PostgreSQL](postgresql.md), [Redis](redis.md).
3. Следовать [чек-листу](checklist.md) при разработке.

## Полезные ссылки

- [NestJS](https://docs.nestjs.com/) — фреймворк и DI-контейнер
- [MAX Bot API](https://dev.max.ru/docs) — документация платформы MAX
- [@maxhub/max-bot-api](https://www.npmjs.com/package/@maxhub/max-bot-api) — SDK бота
- [Prisma 7](https://www.prisma.io/docs) — ORM и миграции
- [ioredis](https://github.com/redis/ioredis) — Redis-клиент
- [kafkajs](https://kafka.js.org/) — Kafka-клиент
- [nestjs-pino](https://github.com/iamolegga/nestjs-pino) — структурные логи
