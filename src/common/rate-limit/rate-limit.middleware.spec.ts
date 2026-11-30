import { Controller, Global, HttpCode, HttpStatus, Module, Post, type INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_FILTER } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { RedisService } from '../../infra/redis/redis.service'
import { AllExceptionsFilter } from '../filters/all-exceptions.filter'
import { RateLimitModule } from './rate-limit.module'
import { RateLimitMetrics } from './rate-limit.metrics'
import { normalizeApiPath, resolveRateLimitAction } from './rate-limit.middleware'

const ROUTES = {
  '/v1/auth/login': 'auth:login',
  '/v1/auth/refresh': 'auth:refresh',
  '/v1/auth/logout': 'auth:logout',
}

describe('normalizeApiPath / resolveRateLimitAction', () => {
  it('публичные auth-ручки получают отдельные строгие бакеты', () => {
    expect(resolveRateLimitAction('/v1/auth/login', ROUTES)).toBe('auth:login')
    expect(resolveRateLimitAction('/v1/auth/refresh', ROUTES)).toBe('auth:refresh')
    expect(resolveRateLimitAction('/v1/auth/logout', ROUTES)).toBe('auth:logout')
  })

  it('вариации пути не обходят строгий лимит', () => {
    expect(resolveRateLimitAction('/v1/auth/login/', ROUTES)).toBe('auth:login')
    expect(resolveRateLimitAction('/V1/Auth/Login', ROUTES)).toBe('auth:login')
    expect(resolveRateLimitAction('/v1/auth/login?foo=bar', ROUTES)).toBe('auth:login')
    expect(resolveRateLimitAction('/v1/auth/login#fragment', ROUTES)).toBe('auth:login')
  })

  it('префикс шлюза (без стрипания базового пути) не мешает', () => {
    expect(resolveRateLimitAction('/gateway/api/back/v1/auth/login', ROUTES)).toBe('auth:login')
  })

  it('остальные /v1/* попадают в общий бакет api', () => {
    expect(resolveRateLimitAction('/v1/auth/me', ROUTES)).toBe('api')
    expect(resolveRateLimitAction('/v1/orders/list', ROUTES)).toBe('api')
  })

  it('пути вне /v1 не лимитируются', () => {
    expect(resolveRateLimitAction('/healthz', ROUTES)).toBeNull()
    expect(resolveRateLimitAction('/metrics', ROUTES)).toBeNull()
    expect(resolveRateLimitAction('/bot/webhook', ROUTES)).toBeNull()
  })

  it('normalizeApiPath возвращает null без сегмента /v1', () => {
    expect(normalizeApiPath('/healthz')).toBeNull()
    expect(normalizeApiPath('/v10/other')).toBe('/v10/other')
  })
})

/**
 * Интеграционный тест: middleware + глобальный AllExceptionsFilter —
 * проверяет, что 429 из middleware уходит в едином формате ошибок.
 */
@Controller('v1/auth')
class StubAuthController {
  @HttpCode(HttpStatus.OK)
  @Post('login')
  login(): { ok: true } {
    return { ok: true }
  }

  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  refresh(): { ok: true } {
    return { ok: true }
  }
}

@Controller('v1/orders')
class StubOrdersController {
  @HttpCode(HttpStatus.OK)
  @Post('list')
  list(): { ok: true } {
    return { ok: true }
  }
}

/** Мок ioredis-клиента: эмуляция Lua token bucket в JS (см. token-bucket.script.ts). */
function makeRedisStub() {
  const buckets = new Map<string, { tokens: number; lastRefill: number }>()
  let lastKey: string | undefined

  const tokenBucket = async (
    key: string,
    rate: string,
    capacityStr: string,
    nowStr: string,
    requestedStr: string,
  ): Promise<[number, number, number]> => {
    lastKey = key
    const rateNum = Number(rate)
    const capacity = Number(capacityStr)
    const now = Number(nowStr)
    const requested = Number(requestedStr)

    const existing = buckets.get(key)
    const bucket = existing ?? { tokens: capacity, lastRefill: now }
    if (!existing) {
      buckets.set(key, bucket)
    }

    const delta = Math.max(0, now - bucket.lastRefill)
    const filled = Math.min(capacity, bucket.tokens + delta * rateNum)

    let allowed = 0
    let tokens = filled
    if (filled >= requested) {
      allowed = 1
      tokens = filled - requested
    }

    bucket.tokens = tokens
    bucket.lastRefill = now

    const retryAfter = allowed === 0 ? Math.max(1, Math.ceil((requested - tokens) / rateNum)) : 0

    return [allowed, Math.max(0, Math.floor(tokens)), retryAfter]
  }

  return {
    client: { status: 'ready', defineCommand: () => {}, tokenBucket },
    lastKey: () => lastKey,
  }
}

/** Мок метрик: в интеграционном тесте @prometheus-io/client не поднимаем. */
function makeMetricsStub(): RateLimitMetrics {
  return {
    actionsTotal: { inc: jest.fn() },
    exceedTotal: { inc: jest.fn() },
    failsTotal: { inc: jest.fn() },
    duration: { observe: jest.fn() },
  } as unknown as RateLimitMetrics
}

type RateLimitSettings = {
  disabled: boolean
  rules: Record<string, { rate: number; burst?: number }>
  routes: Record<string, string>
}

function testRateLimit(overrides: Partial<RateLimitSettings> = {}): RateLimitSettings {
  return {
    disabled: false,
    rules: {
      'auth:login': { rate: 2, burst: 2 },
      'auth:refresh': { rate: 2, burst: 2 },
      'auth:logout': { rate: 2, burst: 2 },
      api: { rate: 2, burst: 2 },
    },
    routes: ROUTES,
    ...overrides,
  }
}

async function makeApp(rateLimit: RateLimitSettings, redisStub: unknown) {
  // Глобальный модуль-заглушка RedisService (в реальном приложении его даёт RedisModule)
  @Global()
  @Module({
    providers: [{ provide: RedisService, useValue: redisStub }],
    exports: [RedisService],
  })
  class RedisStubModule {}

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ app: { rateLimit } })],
      }),
      RateLimitModule,
      RedisStubModule,
    ],
    controllers: [StubAuthController, StubOrdersController],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  })
    .overrideProvider(RateLimitMetrics)
    .useValue(makeMetricsStub())
    .compile()

  const app = moduleRef.createNestApplication()
  await app.init()
  return app
}

describe('RateLimitMiddleware (интеграция)', () => {
  let app: INestApplication
  let redisStub: ReturnType<typeof makeRedisStub>

  beforeEach(async () => {
    redisStub = makeRedisStub()
    app = await makeApp(testRateLimit(), redisStub)
  })

  afterEach(async () => {
    await app.close()
  })

  it('429 после лимита: единый формат ошибок + Retry-After', async () => {
    const server = app.getHttpServer()

    // Лимит 2 (capacity 2): первые два запроса проходят
    await request(server).post('/v1/auth/login').expect(200)
    await request(server).post('/v1/auth/login').expect(200)

    // Третий — 429 в едином формате ошибок
    const response = await request(server).post('/v1/auth/login')

    expect(response.status).toBe(429)
    expect(response.headers['retry-after']).toBe('1')
    expect(response.body.error).toMatchObject({
      code: 'TooManyRequestsException',
      message: expect.stringContaining('Слишком много запросов'),
      path: '/v1/auth/login',
    })
    expect(typeof response.body.error.timestamp).toBe('string')
  })

  it('счётчик в Redis ведётся по бакету ручки и IP клиента', async () => {
    await request(app.getHttpServer()).post('/v1/auth/login')

    expect(redisStub.lastKey()).toMatch(/^ratelimit:auth:login:/)
  })

  it('вариации пути попадают в тот же строгий бакет (нет обхода лимита)', async () => {
    const server = app.getHttpServer()

    await request(server).post('/v1/auth/login')
    await request(server).post('/V1/Auth/Login/')

    const response = await request(server).post('/v1/auth/login?x=1')

    expect(response.status).toBe(429)
  })

  it('каждая auth-ручка считает запросы независимо', async () => {
    const server = app.getHttpServer()

    // Исчерпали лимит login
    await request(server).post('/v1/auth/login')
    await request(server).post('/v1/auth/login')
    await request(server).post('/v1/auth/login').expect(429)

    // refresh — другой счётчик, лимит не исчерпан: запрос проходит
    await request(server).post('/v1/auth/refresh').expect(200)
  })

  it('остальные /v1/* — отдельный общий бакет', async () => {
    await request(app.getHttpServer()).post('/v1/orders/list')

    expect(redisStub.lastKey()).toMatch(/^ratelimit:api:/)
  })

  it('OPTIONS (CORS preflight) не лимитируется', async () => {
    const response = await request(app.getHttpServer()).options('/v1/auth/login')

    expect(response.status).not.toBe(429)
    expect(redisStub.lastKey()).toBeUndefined()
  })

  it('RATE_LIMIT_DISABLED=true полностью выключает лимитёр', async () => {
    await app.close()
    app = await makeApp(testRateLimit({ disabled: true }), redisStub)

    const server = app.getHttpServer()

    // Лимит 2 давно превышен, но лимитёр выключен — все запросы проходят
    await request(server).post('/v1/auth/login').expect(200)
    await request(server).post('/v1/auth/login').expect(200)
    await request(server).post('/v1/auth/login').expect(200)
  })
})
