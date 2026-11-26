import { envValidationSchema } from './env.validation'

const baseEnv = {
  BOT_TOKEN: 'test-token',
  DATABASE_URL: 'postgresql://localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379/0',
  JWT_SECRET: 'jwt-secret-123',
}

describe('envValidationSchema', () => {
  it('дефолт: UPDATE_MODE=webhook, WEBHOOK_URL/SECRET обязательны', () => {
    const result = envValidationSchema.validate(baseEnv)

    expect(result.error).toBeDefined()
    expect(result.error?.message).toMatch(/WEBHOOK_(URL|SECRET)/)
  })

  it('webhook: проходит с корректными URL и секретом', () => {
    const result = envValidationSchema.validate({
      ...baseEnv,
      WEBHOOK_URL: 'https://bot.example.com',
      WEBHOOK_SECRET: 's3cr3t',
    })

    expect(result.error).toBeUndefined()
    expect(result.value.UPDATE_MODE).toBe('webhook')
  })

  it('webhook: URL должен быть валидным URI (vault-плейсхолдер не пройдёт)', () => {
    const result = envValidationSchema.validate({
      ...baseEnv,
      WEBHOOK_URL: '{{ vault .Values.path }}',
      WEBHOOK_SECRET: 's3cr3t',
    })

    expect(result.error).toBeDefined()
  })

  it('poll: WEBHOOK_URL/SECRET не требуются (локальная разработка)', () => {
    const result = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
    })

    expect(result.error).toBeUndefined()
    expect(result.value.UPDATE_MODE).toBe('poll')
    expect(result.value.WEBHOOK_URL).toBe('')
    expect(result.value.WEBHOOK_SECRET).toBe('')
  })

  it('poll: vault-плейсхолдер в WEBHOOK_URL не мешает (env до рендера helm)', () => {
    const result = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      WEBHOOK_URL: '{{ .Values.max_bot.url }}',
    })

    expect(result.error).toBeUndefined()
  })

  it('redis: Sentinel-переменные опциональны и дефолтятся в пустые строки', () => {
    const result = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      REDIS_MASTER_NAME: 'mymaster',
      REDIS_USER: 'app',
      REDIS_PASS: 'pass',
      REDIS_KEY_PREFIX: 'my-service',
    })

    expect(result.error).toBeUndefined()
    expect(result.value.REDIS_MASTER_NAME).toBe('mymaster')
    expect(result.value.REDIS_KEY_PREFIX).toBe('my-service')
  })

  it('rate limit: дефолты — включён, 30 rps на auth, 100 rps на api', () => {
    const result = envValidationSchema.validate({ ...baseEnv, UPDATE_MODE: 'poll' })

    expect(result.error).toBeUndefined()
    expect(result.value.RATE_LIMIT_DISABLED).toBe(false)
    expect(result.value.RATE_LIMIT_AUTH_RPS).toBe(30)
    expect(result.value.RATE_LIMIT_API_RPS).toBe(100)
    expect(result.value.RATE_LIMIT_AUTH_BURST).toBeUndefined()
    expect(result.value.RATE_LIMIT_API_BURST).toBeUndefined()
  })

  it('rate limit: читает значения из env и отвергает rate < 1', () => {
    const ok = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      RATE_LIMIT_DISABLED: 'true',
      RATE_LIMIT_AUTH_RPS: '5',
      RATE_LIMIT_API_RPS: '50',
      RATE_LIMIT_AUTH_BURST: '3',
      RATE_LIMIT_API_BURST: '10',
    })

    expect(ok.error).toBeUndefined()
    expect(ok.value.RATE_LIMIT_DISABLED).toBe(true)
    expect(ok.value.RATE_LIMIT_AUTH_RPS).toBe(5)
    expect(ok.value.RATE_LIMIT_AUTH_BURST).toBe(3)

    const bad = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      RATE_LIMIT_AUTH_RPS: '0',
    })

    expect(bad.error).toBeDefined()
  })

  it('init_data: дефолтный maxAge — 1 час, меньше минуты не принимается', () => {
    const defaults = envValidationSchema.validate({ ...baseEnv, UPDATE_MODE: 'poll' })

    expect(defaults.error).toBeUndefined()
    expect(defaults.value.INIT_DATA_MAX_AGE_SECONDS).toBe(3600)

    const tooSmall = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      INIT_DATA_MAX_AGE_SECONDS: '30',
    })

    expect(tooSmall.error).toBeDefined()

    const custom = envValidationSchema.validate({
      ...baseEnv,
      UPDATE_MODE: 'poll',
      INIT_DATA_MAX_AGE_SECONDS: '600',
    })

    expect(custom.error).toBeUndefined()
    expect(custom.value.INIT_DATA_MAX_AGE_SECONDS).toBe(600)
  })
})
