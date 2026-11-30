# gRPC

Гибридный транспорт: HTTP остаётся основным протоколом (публичный API и бот),
gRPC добавляется рядом и включается конфигом. Так же устроен Go-сервис
(`pkg/server/grpc.go` + `pkg/connections/grpccli`).

## Сервер

`GRPC_ADDR` пуст → gRPC-сервер не поднимается (приложение — чистый HTTP API,
как nil-конфиг в Go-сервисе). Задан (`0.0.0.0:9000`) → в `main.ts`
`connectGrpcServer(app, settings.grpc)` подключает микросервис **до**
`app.listen()`, а `startGrpcServer` запускает его после HTTP-порта.

Реализован стандартный health-протокол `grpc.health.v1.Health/Check`
(`src/infra/grpc/grpc-health.controller.ts`, контракт —
`src/proto/grpc/health/v1/health.proto`): статус всегда `SERVING`, потому что
процесс, отвечающий на RPC, жив; состояние зависимостей отдаёт `/healthz`.
`Watch` не реализован (статус не меняется) — клиент получает `UNIMPLEMENTED`,
k8s `grpc_health_probe` использует `Check`.

Свой сервис:

```ts
@Controller()
export class OrdersGrpcController {
  // Имя сервиса — как в proto, метод — как RPC; сюда же добавляется protoPath.
  @GrpcMethod('Orders', 'GetOrder')
  getOrder(request: { id: string }): { id: string } {
    return { id: request.id }
  }
}
```

Новый контракт кладётся в `src/proto/**` (ассеты `nest-cli.json` копируют
`proto/**/*.proto` в `dist`, путь резолвится через
`join(__dirname, '..', '..', 'proto', ...)`), иначе после сборки сервер не
найдёт файл.

Остановка — отдельный шаг `ShutdownManager` (`stopGrpcServer`): `gracefulShutdown`
+ `GRPC_GRACE_PERIOD_MS` дают активным вызовам завершиться, затем
`forceShutdown`. Ошибка запуска фатальна: gRPC-сервер принимает трафик (в
отличие от Kafka, где деградация допустима).

## Клиенты внешних сервисов

`GrpcClientsService` (`src/infra/grpc/grpc-clients.service.ts`) — единственный
владелец каналов, как `RedisService` для Redis. Список задаётся в
`GRPC_CLIENTS=name=host:port,...`; опечатка в адресе — ошибка старта, а не
первого вызова.

```ts
const client = this.grpcClients.createServiceClient('orders', OrdersClient) // типизированный
const channel = this.grpcClients.getClient('orders')                       // сырой Client
await this.grpcClients.ping('orders')                                      // health-check
```

- канал создаётся лениво и переиспользуется: `createServiceClient` передаёт
  `channelOverride`, поэтому второго TCP-соединения не появляется;
- метрики навешаны интерсептором на канал — ручные счётчики не нужны;
- `ping`/`pingAll` вызывают `grpc.health.v1.Health/Check` с таймаутом
  `GRPC_CLIENT_TIMEOUT_MS`; `/healthz` использует `pingAll`, если клиенты есть;
- закрытие каналов — `onModuleDestroy` при остановке приложения.

Домен не создаёт свой `Client`: это второе соединение и потеря метрик.

## Метрики

`grpc_client_handled_total{target,grpc_type,grpc_service,grpc_method,grpc_code}`,
`grpc_client_handling_seconds{target,grpc_type,grpc_service,grpc_method}` —
label'ы как у `grpc_prometheus`, плюс `target` (имя клиента), иначе два внешних
сервиса с одинаковыми методами не различить. Подробности —
[observability.md](observability.md).

## Переменные

| Переменная | Default | Описание |
|---|---|---|
| `GRPC_ADDR` | — | адрес gRPC-сервера в формате `host:port` (`0.0.0.0:9000`, `grpc:9000`); Go-стиль `:9000` Joi не принимает; пусто → выключен |
| `GRPC_GRACE_PERIOD_MS` | `5000` | время на завершение активных вызовов при остановке |
| `GRPC_CLIENT_TIMEOUT_MS` | `1000` | таймаут health-check внешнего клиента |
| `GRPC_CLIENTS` | — | `name=host:port` через запятую |

Формат адресов рассчитан на hostname и IPv4: IPv6-литералы (`[::1]:9000`)
валидацией не пропускаются — для локальных экспериментов используйте
`localhost`.

## Тесты

- `src/infra/grpc/grpc.config.spec.ts` — парсинг `GRPC_CLIENTS` и опции сервера;
- `src/infra/grpc/grpc-clients.service.spec.ts` — клиент против in-process
  сервера: `ping`, метрики, ошибки (внешняя инфраструктура не нужна);
- `src/infra/grpc/grpc.bootstrap.spec.ts` — гибридное приложение целиком:
  `Health/Check` отвечает `SERVING`, пустой адрес оставляет HTTP-only.
