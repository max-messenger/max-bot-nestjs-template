import express from 'express'
import request from 'supertest'
import { Bot } from '@maxhub/max-bot-api'
import {
  BOT_API_SECRET_HEADER,
  createWebhookMiddleware,
  isWebhookPathMatch,
  isWebhookSecretValid,
  type WebhookHandler,
} from './webhook.middleware'

const HOOK_PATH = '/bot/webhook'
const SECRET = 'test-secret'

const loggerStub = { warn: jest.fn() }

/**
 * Реальный SDK-колбэк (bot.webhookCallback): сеть не трогает,
 * читает raw body из стрима и отвечает 200 OK / 400 Invalid JSON.
 */
function makeSdkHandler(): WebhookHandler {
  const bot = new Bot('test:token')
  return bot.webhookCallback({ path: HOOK_PATH, secret: SECRET, domain: 'https://example.com' })
}

/** Приложение: middleware + фолбэк-«роутер» (как Nest 404 после next()). */
function makeApp(handler?: WebhookHandler): express.Express {
  const app = express()
  app.use(
    createWebhookMiddleware({
      hookPath: HOOK_PATH,
      secret: SECRET,
      getHandler: () => handler,
      logger: loggerStub,
    }),
  )
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NotFoundException', message: 'Cannot match route' } })
  })
  return app
}

const VALID_UPDATE = JSON.stringify({ update_type: 'message_created' })

describe('isWebhookSecretValid', () => {
  it('пустой секрет — проверка отключена', () => {
    expect(isWebhookSecretValid(undefined, '')).toBe(true)
  })

  it('отсутствующий заголовок → false', () => {
    expect(isWebhookSecretValid(undefined, SECRET)).toBe(false)
  })

  it('неверный секрет → false', () => {
    expect(isWebhookSecretValid('wrong-secret', SECRET)).toBe(false)
  })

  it('длина не совпадает → false (без исключения)', () => {
    expect(isWebhookSecretValid('short', SECRET)).toBe(false)
  })

  it('верный секрет → true', () => {
    expect(isWebhookSecretValid(SECRET, SECRET)).toBe(true)
  })
})

describe('isWebhookPathMatch', () => {
  it('точное совпадение', () => {
    expect(isWebhookPathMatch(HOOK_PATH, HOOK_PATH)).toBe(true)
  })

  it('суффикс (прокси без стрипания префикса)', () => {
    expect(isWebhookPathMatch(`/gateway${HOOK_PATH}`, HOOK_PATH)).toBe(true)
  })

  it('чужой путь → false', () => {
    expect(isWebhookPathMatch('/bot/other', HOOK_PATH)).toBe(false)
    expect(isWebhookPathMatch('/foobot/webhook', HOOK_PATH)).toBe(false)
  })
})

describe('createWebhookMiddleware (с реальным SDK-колбэком)', () => {
  beforeEach(() => {
    loggerStub.warn.mockClear()
  })

  it('POST без заголовка секрета → 401 в едином формате ошибок', async () => {
    const response = await request(makeApp(makeSdkHandler()))
      .post(HOOK_PATH)
      .set('Content-Type', 'application/json')
      .send(VALID_UPDATE)
      .expect(401)

    expect(response.body).toEqual({
      error: expect.objectContaining({
        code: 'Unauthorized',
        message: 'Неверный секрет webhook',
        path: HOOK_PATH,
        timestamp: expect.any(String),
      }),
    })
    expect(loggerStub.warn).toHaveBeenCalledTimes(1)
  })

  it('POST с неверным секретом → 401', async () => {
    await request(makeApp(makeSdkHandler()))
      .post(HOOK_PATH)
      .set(BOT_API_SECRET_HEADER, 'wrong-secret')
      .send(VALID_UPDATE)
      .expect(401)
  })

  it('POST с верным секретом и валидным апдейтом → 200 OK', async () => {
    const response = await request(makeApp(makeSdkHandler()))
      .post(HOOK_PATH)
      .set(BOT_API_SECRET_HEADER, SECRET)
      .set('Content-Type', 'application/json')
      .send(VALID_UPDATE)
      .expect(200)

    expect(response.text).toBe('OK')
  })

  it('POST с верным секретом, но битым JSON → 400', async () => {
    await request(makeApp(makeSdkHandler()))
      .post(HOOK_PATH)
      .set(BOT_API_SECRET_HEADER, SECRET)
      .set('Content-Type', 'application/json')
      .send('not-a-json{')
      .expect(400)
  })

  it('POST с путём за прокси (префикс не стрипнут) → 200 OK', async () => {
    await request(makeApp(makeSdkHandler()))
      .post(`/gateway${HOOK_PATH}`)
      .set(BOT_API_SECRET_HEADER, SECRET)
      .set('Content-Type', 'application/json')
      .send(VALID_UPDATE)
      .expect(200)
  })

  it('чужой POST-путь проходит мимо (next) → 404 от роутера', async () => {
    const response = await request(makeApp(makeSdkHandler()))
      .post('/v1/orders/list')
      .send({})
      .expect(404)

    expect(response.body.error.code).toBe('NotFoundException')
  })

  it('GET на путь webhook проходит мимо (next) → 404', async () => {
    await request(makeApp(makeSdkHandler())).get(HOOK_PATH).expect(404)
  })

  it('SDK-колбэк ещё не создан → 503', async () => {
    const response = await request(makeApp(undefined))
      .post(HOOK_PATH)
      .set(BOT_API_SECRET_HEADER, SECRET)
      .send(VALID_UPDATE)
      .expect(503)

    expect(response.body.error.code).toBe('ServiceUnavailable')
  })
})
