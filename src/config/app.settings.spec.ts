import { appSettings, joinWebhookUrl, parseRedisAddrs, parseTtlMs } from './app.settings'

describe('parseTtlMs', () => {
  it.each([
    ['100ms', 100],
    ['60s', 60_000],
    ['15m', 900_000],
    ['1h', 3_600_000],
    ['30d', 2_592_000_000],
    ['250', 250],
  ])('парсит %s', (input, expected) => {
    expect(parseTtlMs(input)).toBe(expected)
  })

  it('парсит с пробелами', () => {
    expect(parseTtlMs(' 2 h ')).toBe(7_200_000)
  })

  it('бросает ошибку на мусоре', () => {
    expect(() => parseTtlMs('abc')).toThrow(/Некорректный TTL/)
    expect(() => parseTtlMs('')).toThrow(/Некорректный TTL/)
    expect(() => parseTtlMs('5x')).toThrow(/Некорректный TTL/)
  })
})

describe('parseRedisAddrs', () => {
  it('парсит одиночный URL с базой и схемой', () => {
    expect(parseRedisAddrs('redis://localhost:6379/0')).toEqual([{ host: 'localhost', port: 6379 }])
  })

  it('подставляет порт по умолчанию 6379', () => {
    expect(parseRedisAddrs('redis://redis.internal')).toEqual([{ host: 'redis.internal', port: 6379 }])
  })

  it('понимает адрес без схемы (host:port)', () => {
    expect(parseRedisAddrs('redis-1.internal:26379')).toEqual([{ host: 'redis-1.internal', port: 26379 }])
  })

  it('парсит список Sentinel-нод через запятую (с пробелами)', () => {
    expect(parseRedisAddrs('redis://host1:26379, redis://host2:26379,host3:26379')).toEqual([
      { host: 'host1', port: 26379 },
      { host: 'host2', port: 26379 },
      { host: 'host3', port: 26379 },
    ])
  })

  it('игнорирует учётные данные в URL (авторизация передаётся отдельно)', () => {
    expect(parseRedisAddrs('redis://user:pass@host:6379')).toEqual([{ host: 'host', port: 6379 }])
  })

  it('бросает ошибку на адресе без хоста', () => {
    expect(() => parseRedisAddrs('://')).toThrow(/Некорректный адрес Redis/)
    expect(() => parseRedisAddrs(',,,')).toThrow(/Некорректный адрес Redis/)
  })
})

describe('joinWebhookUrl', () => {
  it('склеивает домен и путь', () => {
    expect(joinWebhookUrl('https://bot.example.com', '/bot/webhook')).toBe(
      'https://bot.example.com/bot/webhook',
    )
  })

  it('учитывает базовый путь в домене и лишние слэши', () => {
    expect(joinWebhookUrl('https://example.com/base/', 'bot/webhook')).toBe(
      'https://example.com/base/bot/webhook',
    )
    expect(joinWebhookUrl('https://example.com//', '//bot/webhook')).toBe(
      'https://example.com/bot/webhook',
    )
  })
})

describe('appSettings', () => {
  const ENV_KEYS = [
    'RATE_LIMIT_DISABLED',
    'RATE_LIMIT_AUTH_RPS',
    'RATE_LIMIT_API_RPS',
    'RATE_LIMIT_AUTH_BURST',
    'RATE_LIMIT_API_BURST',
    'INIT_DATA_MAX_AGE_SECONDS',
  ] as const

  const original: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      original[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = original[key]

      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })

  it('rateLimit по умолчанию: включён, 30 rps на auth, 100 rps на api, burst = rate', () => {
    expect(appSettings().rateLimit).toEqual({
      disabled: false,
      rules: {
        'auth:login': { rate: 30, burst: 30 },
        'auth:refresh': { rate: 30, burst: 30 },
        'auth:logout': { rate: 30, burst: 30 },
        api: { rate: 100, burst: 100 },
      },
      routes: {
        '/v1/auth/login': 'auth:login',
        '/v1/auth/refresh': 'auth:refresh',
        '/v1/auth/logout': 'auth:logout',
      },
    })
  })

  it('rateLimit читает значения из env, включая burst', () => {
    process.env.RATE_LIMIT_DISABLED = 'true'
    process.env.RATE_LIMIT_AUTH_RPS = '5'
    process.env.RATE_LIMIT_API_RPS = '50'
    process.env.RATE_LIMIT_AUTH_BURST = '3'
    process.env.RATE_LIMIT_API_BURST = '10'

    expect(appSettings().rateLimit).toEqual({
      disabled: true,
      rules: {
        'auth:login': { rate: 5, burst: 3 },
        'auth:refresh': { rate: 5, burst: 3 },
        'auth:logout': { rate: 5, burst: 3 },
        api: { rate: 50, burst: 10 },
      },
      routes: {
        '/v1/auth/login': 'auth:login',
        '/v1/auth/refresh': 'auth:refresh',
        '/v1/auth/logout': 'auth:logout',
      },
    })
  })

  it('initDataMaxAgeSeconds: по умолчанию 1 час, значение из env переопределяет', () => {
    expect(appSettings().initDataMaxAgeSeconds).toBe(3600)

    process.env.INIT_DATA_MAX_AGE_SECONDS = '600'

    expect(appSettings().initDataMaxAgeSeconds).toBe(600)
  })
})
