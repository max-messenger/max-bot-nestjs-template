import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { type INestApplication, type LoggerService } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { credentials, makeGenericClientConstructor, type ClientUnaryCall, type ServiceError } from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'
import type { AppSettings } from '../../config/app.settings'
import { connectGrpcServer, startGrpcServer, stopGrpcServer } from './grpc.bootstrap'
import { HEALTH_PROTO_PATH, HEALTH_SERVING, HEALTH_SERVICE_NAME, type GrpcHealthCheckResponse } from './grpc.config'
import { GrpcModule } from './grpc.module'

/**
 * Гибридный сервер (HTTP + gRPC) целиком: приложение с GrpcModule поднимает
 * gRPC-транспорт, а проверяется он обычным grpc-js клиентом — как это сделает
 * k8s grpc-проба или соседний сервис.
 */
describe('gRPC-сервер (hybrid app)', () => {
  const logger: LoggerService = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  }
  let app: INestApplication | undefined

  /** Свободный порт: gRPC-сервер, в отличие от HTTP, не сообщает занятый адрес. */
  async function freePort(): Promise<number> {
    const probe = createServer()

    const port = await new Promise<number>((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', () => resolve((probe.address() as AddressInfo).port))
    })

    await new Promise<void>((resolve) => probe.close(() => resolve()))

    return port
  }

  /** Приложение только с gRPC-инфраструктурой: конфиг подменён загрузчиком. */
  async function startApp(addr: string): Promise<void> {
    const grpc: AppSettings['grpc'] = { addr: '', gracePeriodMs: 500, clientConnectTimeoutMs: 500, clients: {} }
    const moduleRef = await Test.createTestingModule({
      imports: [
        GrpcModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ app: { grpc } })] }),
      ],
    }).compile()

    app = moduleRef.createNestApplication({ logger: false })

    connectGrpcServer(app, { addr, gracePeriodMs: 500 })

    await app.init()
    await startGrpcServer(app, logger)
  }

  afterEach(async () => {
    if (app) {
      await stopGrpcServer(app, logger)
      await app.close()
      app = undefined
    }
  })

  it('отвечает SERVING на grpc.health.v1.Health/Check', async () => {
    const port = await freePort()

    await startApp(`127.0.0.1:${port}`)

    const definition = loadSync(HEALTH_PROTO_PATH, { keepCase: false, longs: String, defaults: false, oneofs: true })
    const HealthClient = makeGenericClientConstructor(definition[HEALTH_SERVICE_NAME] as never, HEALTH_SERVICE_NAME)
    const client = new HealthClient(`127.0.0.1:${port}`, credentials.createInsecure())

    const response = await new Promise<GrpcHealthCheckResponse>((resolve, reject) => {
      ;(
        client as unknown as {
          check(
            request: { service: string },
            callback: (error: ServiceError | null, value: GrpcHealthCheckResponse) => void,
          ): ClientUnaryCall
        }
      ).check({ service: '' }, (error, value) => (error ? reject(error) : resolve(value)))
    })

    expect(response.status).toBe(HEALTH_SERVING)

    client.close()
  })

  it('пустой GRPC_ADDR — сервер не поднимается, приложение остаётся HTTP-only', async () => {
    await startApp('')

    expect(app?.getMicroservices()).toHaveLength(0)
  })
})
