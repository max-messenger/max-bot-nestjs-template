import type { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ModuleRef } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import type { Server } from 'node:http'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { BotService } from '../src/bot/bot.service'
import type { AppSettings } from '../src/config/app.settings'
import { PrismaService } from '../src/infra/prisma/prisma.service'
import { RedisService } from '../src/infra/redis/redis.service'
import { startSystemServer } from '../src/system/system.server'

/**
 * E2E-смоук приложения.
 *
 * Требует поднятой dev-инфраструктуры (make dev_env_up) и применённых миграций:
 * /healthz пингует Postgres и Redis. BotService подменён стабом,
 * чтобы тест не ходил в Bot API (setMyCommands / polling).
 *
 * Health/metrics/info живут на отдельном системном порту: в тесте поднимаем
 * второй Nest-контекст на свободном порту (port: 0).
 */
describe('App (e2e)', () => {
  let app: INestApplication
  let systemApp: INestApplication
  let systemServer: Server

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(BotService)
      .useValue({
        // main.ts вешает этот middleware — в тестах просто пропускаем запрос дальше
        webhookMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
      })
      .compile()

    app = moduleRef.createNestApplication()
    await app.init()

    const settings = app.get(ConfigService).getOrThrow<AppSettings>('app')

    systemApp = await startSystemServer({
      prisma: app.get(PrismaService),
      redis: app.get(RedisService),
      buildInfo: settings.build,
      port: 0,
    })
    systemServer = systemApp.getHttpServer() as Server
  })

  afterAll(async () => {
    await systemApp.close()
    await app.close()
  })

  it('системный контур: GET /healthz → 200, Postgres и Redis живы', async () => {
    const response = await request(systemServer).get('/healthz').expect(200)

    expect(response.body).toMatchObject({
      status: 'ok',
      info: expect.objectContaining({
        database: expect.anything(),
        redis: expect.anything(),
      }),
    })
  })

  it('системный контур: GET /health — алиас с тем же результатом', async () => {
    const response = await request(systemServer).get('/health').expect(200)

    expect(response.body).toMatchObject({ status: 'ok' })
  })

  it('системный контур: GET /metrics → 200, Prometheus-формат', async () => {
    const response = await request(systemServer).get('/metrics').expect(200)

    expect(response.text).toContain('process_')
  })

  it('системный контур: GET /info → версия и коммит сборки', async () => {
    const response = await request(systemServer).get('/info').expect(200)

    expect(response.body).toMatchObject({
      version: expect.any(String),
      gitSha: expect.any(String),
      branch: expect.any(String),
      buildTime: expect.any(String),
      nodeVersion: expect.stringContaining('v'),
      uptimeSeconds: expect.any(Number),
    })
  })

  it('публичный порт не отдаёт служебные эндпоинты', async () => {
    await request(app.getHttpServer()).get('/healthz').expect(404)
    await request(app.getHttpServer()).get('/health').expect(404)
    await request(app.getHttpServer()).get('/metrics').expect(404)
    await request(app.getHttpServer()).get('/info').expect(404)
  })

  it('системный контур не содержит провайдеров основного контекста', () => {
    // Владельцы соединений и бот живут только в основном контексте: системный
    // контур получает пробы функциями (см. system-health-checks.ts), иначе его
    // закрытие гасило бы чужие соединения.
    //
    // Проверяем через ModuleRef, а не app.get(): в Nest 12 app.get() для
    // неизвестного провайдера уходит в exceptions zone и завершает процесс,
    // поэтому expect(...).toThrow() на нём не сработает.
    const moduleRef = systemApp.get(ModuleRef)

    expect(() => moduleRef.get(BotService, { strict: true })).toThrow()
    expect(() => moduleRef.get(PrismaService, { strict: true })).toThrow()
    expect(() => moduleRef.get(RedisService, { strict: true })).toThrow()
  })

  it('служебные пути не попадают в http_requests_total', async () => {
    // В Go-аналоге метрики считает middleware только публичного роутера, поэтому
    // /healthz и /metrics в счётчик не попадают. Здесь то же самое достигается
    // топологией: системный контур — отдельный Nest-контекст без middleware.
    await request(systemServer).get('/healthz').expect(200)
    await request(systemServer).get('/metrics').expect(200)

    const response = await request(systemServer).get('/metrics').expect(200)

    for (const pattern of ['/healthz', '/health', '/metrics', '/info']) {
      expect(response.text).not.toContain(`pattern="${pattern}"`)
    }
  })

  it('HTTP-метрики основного приложения видны на системном /metrics', async () => {
    await request(app.getHttpServer()).get('/v1/unknown-route').expect(404)

    const response = await request(systemServer).get('/metrics').expect(200)

    expect(response.text).toContain('http_requests_total')
    expect(response.text).toContain('http_request_duration_seconds')
  })

  it('GET /v1/auth/me без токена → 401 c единым форматом ошибки', async () => {
    const response = await request(app.getHttpServer()).get('/v1/auth/me').expect(401)

    expect(response.body).toEqual({
      error: expect.objectContaining({
        code: expect.any(String),
        message: expect.any(String),
        path: '/v1/auth/me',
        timestamp: expect.any(String),
      }),
    })
  })

  it('POST /v1/todos/list без токена → 401', async () => {
    await request(app.getHttpServer()).post('/v1/todos/list').expect(401)
  })

  it('POST /v1/files/list без токена → 401', async () => {
    await request(app.getHttpServer()).post('/v1/files/list').expect(401)
  })

  it('GET /v1/files/1 без токена → 401 (скачивание только для владельца)', async () => {
    await request(app.getHttpServer()).get('/v1/files/1').expect(401)
  })
})
