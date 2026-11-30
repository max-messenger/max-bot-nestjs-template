import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  Client,
  credentials,
  InterceptingCall,
  makeGenericClientConstructor,
  status as GrpcStatus,
  type CallOptions,
  type ChannelCredentials,
  type ClientOptions,
  type ClientUnaryCall,
  type Interceptor,
  type InterceptingListener,
  type ServiceDefinition,
  type ServiceError,
} from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'
import type { TypedConfigService } from '../../config/app.settings'
import { HEALTH_PROTO_PATH, HEALTH_SERVING, HEALTH_SERVICE_NAME, type GrpcHealthCheckResponse } from './grpc.config'
import { GrpcMetrics } from './grpc.metrics'

/** Конструктор типизированного клиента из proto-loader. */
export type ServiceClientConstructor<T extends Client> = new (
  address: string,
  credentials: ChannelCredentials,
  options?: Partial<ClientOptions>,
) => T

/** Ответный контракт health-сервиса (метод проставляет proto-loader). */
interface HealthClient extends Client {
  check(
    request: { service: string },
    options: CallOptions,
    callback: (error: ServiceError | null, response: GrpcHealthCheckResponse) => void,
  ): ClientUnaryCall
}

type GrpcCallType = 'unary' | 'client_stream' | 'server_stream' | 'bidi_stream'

/**
 * Интерсептор канала: метрики клиента.
 *
 * Метки повторяют grpc_prometheus (`grpc_type`, `grpc_service`, `grpc_method`,
 * `grpc_code`) — плюс `target`, потому что в одном процессе несколько
 * внешних сервисов.
 */
function createMetricsInterceptor(target: string, metrics: GrpcMetrics): Interceptor {
  return (options, nextCall) => {
    const { path, requestStream, responseStream } = options.method_definition
    const [, service = '', method = ''] = /^\/(.+)\/(.+)$/.exec(path) ?? []
    const grpcType: GrpcCallType = requestStream
      ? responseStream
        ? 'bidi_stream'
        : 'client_stream'
      : responseStream
        ? 'server_stream'
        : 'unary'
    const startedAt = process.hrtime.bigint()

    return new InterceptingCall(nextCall(options), {
      start(metadata, listener, next) {
        // Слушатель оборачивается, а не подменяется: исходный получает все
        // события, метрики считаются по финальному статусу вызова.
        const wrapped: InterceptingListener = {
          onReceiveMetadata: (responseMetadata) => listener.onReceiveMetadata(responseMetadata),
          onReceiveMessage: (message) => listener.onReceiveMessage(message),
          onReceiveStatus: (status) => {
            const labels = { target, grpc_type: grpcType, grpc_service: service, grpc_method: method }

            metrics.clientHandledTotal.inc({ ...labels, grpc_code: GrpcStatus[status.code] ?? 'UNKNOWN' })
            metrics.clientHandling.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1e9)

            listener.onReceiveStatus(status)
          },
        }

        next(metadata, wrapped)
      },
    })
  }
}

/**
 * Владелец соединений с внешними gRPC-сервисами (аналог пула `grpccli`
 * в Go-сервисе): один канал на имя из `GRPC_CLIENTS`, ленивое создание,
 * закрытие при остановке приложения.
 *
 * Домен не создаёт свои `Client`: это дало бы второе TCP-соединение и
 * потеряло бы метрики. Использование:
 * - `getClient(name)` — общий канал (уровень `Invoke` в Go);
 * - `createServiceClient(name, Ctor)` — типизированный клиент proto-loader
 *   поверх того же канала (`channelOverride`);
 * - `ping(name)` — стандартный `grpc.health.v1.Health/Check`.
 */
@Injectable()
export class GrpcClientsService implements OnModuleDestroy {
  private readonly logger = new Logger(GrpcClientsService.name)
  private readonly targets: ReadonlyMap<string, string>
  private readonly channels = new Map<string, Client>()
  /** Health-клиенты по имени: /healthz зовёт ping периодически. */
  private readonly healthClients = new Map<string, HealthClient>()
  private readonly connectTimeoutMs: number
  private readonly healthClient: ServiceClientConstructor<HealthClient>

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly metrics: GrpcMetrics,
  ) {
    const grpc = config.get('app.grpc', { infer: true })

    this.targets = new Map(Object.entries(grpc.clients))
    this.connectTimeoutMs = grpc.clientConnectTimeoutMs

    const definition = loadSync(HEALTH_PROTO_PATH, {
      keepCase: false,
      longs: String,
      defaults: false,
      oneofs: true,
    })

    this.healthClient = makeGenericClientConstructor(
      definition[HEALTH_SERVICE_NAME] as unknown as ServiceDefinition,
      HEALTH_SERVICE_NAME,
    ) as unknown as ServiceClientConstructor<HealthClient>

    if (this.targets.size > 0) {
      this.logger.log(
        `gRPC-клиенты: ${[...this.targets].map(([name, url]) => `${name} → ${url}`).join(', ')}`,
      )
    }
  }

  /** Имена настроенных клиентов (для health-пробы системного контура). */
  get names(): string[] {
    return [...this.targets.keys()]
  }

  /**
   * Общий канал к внешнему сервису: создаётся лениво и живёт до остановки.
   * Вызовы делаются методами `Client` (`makeUnaryRequest` и т.п.) или через
   * типизированный клиент из `createServiceClient`.
   */
  getClient(name: string): Client {
    const existing = this.channels.get(name)

    if (existing) {
      return existing
    }

    // Insecure-канал: mTLS/токены домен добавляет на уровне вызовов (metadata)
    // или в конфигурации канала — шаблон не диктует политику безопасности.
    const client = new Client(this.targetUrl(name), credentials.createInsecure(), {
      interceptors: [createMetricsInterceptor(name, this.metrics)],
    })

    this.channels.set(name, client)
    this.logger.log(`gRPC-клиент «${name}» → ${this.targetUrl(name)}`)

    return client
  }

  /**
   * Типизированный клиент proto-loader поверх общего канала.
   * `channelOverride` гарантирует, что второго соединения не появится;
   * такой клиент закрывать не нужно — каналом владеет сервис.
   */
  createServiceClient<T extends Client>(name: string, ServiceClient: ServiceClientConstructor<T>): T {
    return new ServiceClient(this.targetUrl(name), credentials.createInsecure(), {
      channelOverride: this.getClient(name).getChannel(),
      interceptors: [createMetricsInterceptor(name, this.metrics)],
    })
  }

  /**
   * Health-check внешнего сервиса (`grpc.health.v1.Health/Check`).
   * Бросает ошибку, если сервис недоступен или вернул статус, отличный от SERVING.
   */
  async ping(name: string): Promise<void> {
    // Кеш: ping зовётся пробой /healthz периодически, а канал общий — новый
    // экземпляр клиента ничего не даёт, кроме мусора для GC.
    let client = this.healthClients.get(name)

    if (!client) {
      client = this.createServiceClient(name, this.healthClient)
      this.healthClients.set(name, client)
    }

    const response = await new Promise<GrpcHealthCheckResponse>((resolve, reject) => {
      client.check({ service: '' }, { deadline: Date.now() + this.connectTimeoutMs }, (error, value) => {
        if (error) {
          reject(new Error(`gRPC-клиент «${name}»: health-check не прошёл (${GrpcStatus[error.code]}): ${error.details}`))
          return
        }

        resolve(value)
      })
    })

    if (response?.status !== HEALTH_SERVING) {
      throw new Error(`gRPC-клиент «${name}»: статус ${String(response?.status)} (ожидается SERVING)`)
    }
  }

  /** Пинг всех настроенных клиентов: проба `/healthz` системного контура. */
  async pingAll(): Promise<void> {
    await Promise.all(this.names.map((name) => this.ping(name)))
  }

  async onModuleDestroy(): Promise<void> {
    for (const [name, client] of this.channels) {
      client.close()
      this.logger.log(`gRPC-клиент «${name}» закрыт`)
    }

    this.channels.clear()
  }

  private targetUrl(name: string): string {
    const url = this.targets.get(name)

    if (!url) {
      throw new Error(`gRPC-клиент «${name}» не настроен: задайте его в GRPC_CLIENTS (name=host:port)`)
    }

    return url
  }
}
