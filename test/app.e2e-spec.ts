import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { BotService } from '../src/bot/bot.service'

/**
 * E2E-смоук приложения.
 *
 * Требует поднятой dev-инфраструктуры (make dev_env_up):
 * /healthz пингует Postgres и Redis. BotService подменён стабом,
 * чтобы тест не ходил в Bot API (setMyCommands / polling).
 */
describe('App (e2e)', () => {
  let app: INestApplication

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
  })

  afterAll(async () => {
    await app.close()
  })

  it('GET /healthz → 200, Postgres и Redis живы', async () => {
    const response = await request(app.getHttpServer()).get('/healthz').expect(200)

    expect(response.body).toMatchObject({
      status: 'ok',
      info: expect.objectContaining({
        database: expect.anything(),
        redis: expect.anything(),
      }),
    })
  })

  it('GET /metrics → 200, Prometheus-формат', async () => {
    const response = await request(app.getHttpServer()).get('/metrics').expect(200)

    expect(response.text).toContain('process_')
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
})
