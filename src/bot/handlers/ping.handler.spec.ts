import { hostname } from 'node:os'
import { PingHandler } from './ping.handler'
import type { TypedConfigService } from '../../config/app.settings'
import { FakeBot } from '../../../test/testkit/bot/fake-bot'
import { UpdateBuilder } from '../../../test/testkit/bot/update-builder'

/** Стаб ConfigService: нужен только app.deployEnv и app.bot.updateMode. */
function makeConfig(values: Record<string, unknown>): TypedConfigService {
  return {
    get: (path: string) => values[path],
  } as unknown as TypedConfigService
}

/**
 * /ping → pong через testkit: PingHandler регистрируется на настоящем
 * Composer (FakeBot), апдейт /ping диспатчится как из webhook.
 */
async function replyFor(deployEnv: string, updateMode: string): Promise<string> {
  const bot = new FakeBot()

  new PingHandler(makeConfig({ 'app.deployEnv': deployEnv, 'app.bot.updateMode': updateMode })).register(
    bot.asBot(),
  )

  await bot.dispatchUpdate(new UpdateBuilder().withText('/ping').messageCreated())

  expect(bot.client.sentCalls()).toHaveLength(1)

  return bot.client.lastSentText() ?? ''
}

describe('PingHandler', () => {
  it('локальный запуск: «локальная машина» + hostname + режим', async () => {
    const reply = await replyFor('local', 'poll')

    expect(reply).toContain('pong 🏓')
    expect(reply).toContain('Источник: локальная машина')
    expect(reply).toContain(hostname())
    expect(reply).toContain('Режим обновлений: long polling')
  })

  it('стенд: DEPLOY_ENV=stg → «стенд» + webhook', async () => {
    const reply = await replyFor('stg', 'webhook')

    expect(reply).toContain('pong 🏓')
    expect(reply).toContain('Источник: стенд')
    expect(reply).toContain('Режим обновлений: webhook')
  })

  it('prod: DEPLOY_ENV=prod → «prod»', async () => {
    const reply = await replyFor('prod', 'webhook')

    expect(reply).toContain('Источник: prod')
  })

  it('обычный текст без слеша не триггерит команду', async () => {
    const bot = new FakeBot()

    new PingHandler(makeConfig({ 'app.deployEnv': 'local', 'app.bot.updateMode': 'poll' })).register(bot.asBot())

    await bot.dispatchUpdate(new UpdateBuilder().withText('ping').messageCreated())

    expect(bot.client.sentCalls()).toHaveLength(0)
  })

  it('ответ уходит в чат апдейта', async () => {
    const bot = new FakeBot()
    const chatId = 4242

    new PingHandler(makeConfig({ 'app.deployEnv': 'local', 'app.bot.updateMode': 'poll' })).register(bot.asBot())

    await bot.dispatchUpdate(new UpdateBuilder().withChatId(chatId).withText('/ping').messageCreated())

    expect(bot.client.sentCalls()).toHaveLength(1)
    expect(bot.client.sentCalls()[0]?.chatId).toBe(chatId)
  })
})

