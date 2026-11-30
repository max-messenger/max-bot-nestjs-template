import { Server, ServerCredentials } from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'
import { register } from '@prometheus-io/client'
import type { AppSettings, TypedConfigService } from '../../config/app.settings'
import { GrpcClientsService } from './grpc-clients.service'
import { HEALTH_PROTO_PATH, HEALTH_SERVING, HEALTH_SERVICE_NAME } from './grpc.config'
import { GrpcMetrics } from './grpc.metrics'

/**
 * Клиенты внешних gRPC-сервисов на живой in-process реализации
 * `grpc.health.v1.Health`: проверяются health-check, метрики и ошибки,
 * без внешней инфраструктуры (loopback-сервер поднимается тестом).
 */
describe('GrpcClientsService', () => {
  let server: Server
  let url: string

  const settings = (clients: Record<string, string>): AppSettings['grpc'] => ({
    addr: '',
    gracePeriodMs: 1_000,
    clientConnectTimeoutMs: 1_000,
    clients,
  })

  const createService = (clients: Record<string, string>): GrpcClientsService => {
    const config = { get: () => settings(clients) } as unknown as TypedConfigService

    return new GrpcClientsService(config, new GrpcMetrics())
  }

  beforeAll(async () => {
    const definition = loadSync(HEALTH_PROTO_PATH, { keepCase: false, longs: String, defaults: false, oneofs: true })

    server = new Server()
    server.addService(definition[HEALTH_SERVICE_NAME] as never, {
      check: (_call: unknown, callback: (error: Error | null, response: unknown) => void) => {
        callback(null, { status: HEALTH_SERVING })
      },
    })

    url = await new Promise<string>((resolve, reject) => {
      server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, port) => {
        if (error) {
          reject(error)
          return
        }

        resolve(`127.0.0.1:${port}`)
      })
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.tryShutdown(() => resolve())
      // Активных вызовов нет, tryShutdown закроет сервер сразу.
    })
  })

  it('ping: standard health-протокол отвечает SERVING', async () => {
    const service = createService({ orders: url })

    await expect(service.ping('orders')).resolves.toBeUndefined()
    await service.onModuleDestroy()
  })

  it('ping: учитывает вызов в метриках grpc_client_handled_total', async () => {
    const service = createService({ orders: url })
    const metric = register.getSingleMetric('grpc_client_handled_total')

    expect(metric).toBeDefined()

    const count = async (): Promise<number> =>
      (await metric?.get())?.values.find(
        (value) => value.labels.target === 'orders' && value.labels.grpc_method === 'Check',
      )?.value ?? 0

    const before = await count()

    await service.ping('orders')

    expect(await count()).toBe(before + 1)
    expect(
      (await metric?.get())?.values.some(
        (value) => value.labels.grpc_service === 'grpc.health.v1.Health' && value.labels.grpc_code === 'OK',
      ),
    ).toBe(true)

    await service.onModuleDestroy()
  })

  it('неизвестное имя клиента — понятная ошибка', async () => {
    const service = createService({})

    expect(() => service.getClient('orders')).toThrow(/не настроен/)
    await expect(service.ping('orders')).rejects.toThrow(/не настроен/)
    await service.onModuleDestroy()
  })

  it('недоступный сервис — ошибка health-check', async () => {
    // Порт из динамического диапазона без слушателя: соединение не установится.
    const service = createService({ orders: '127.0.0.1:1' })

    await expect(service.ping('orders')).rejects.toThrow(/gRPC-клиент «orders»: health-check не прошёл \(UNAVAILABLE\)/)
    await service.onModuleDestroy()
  })

  it('getClient переиспользует канал, onModuleDestroy его закрывает', async () => {
    const service = createService({ orders: url })
    const first = service.getClient('orders')

    expect(service.getClient('orders')).toBe(first)
    expect(first.getChannel().getTarget()).toContain(url)

    await service.onModuleDestroy()
  })
})
