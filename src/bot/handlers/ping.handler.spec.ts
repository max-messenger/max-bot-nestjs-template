import { hostname } from 'node:os'
import { PingHandler } from './ping.handler'
import type { TypedConfigService } from '../../config/app.settings'

/** Стаб ConfigService: нужен только app.deployEnv и app.bot.updateMode. */
function makeConfig(values: Record<string, unknown>): TypedConfigService {
  return {
    get: (path: string) => values[path],
  } as unknown as TypedConfigService
}

/** Регистрирует хендлер на стабе Bot и возвращает функцию запуска с перехватом reply. */
function registerPing(deployEnv: string, updateMode: string) {
  let handler: ((ctx: { reply: (text: string) => Promise<void> }) => Promise<void>) | undefined
  const botStub = {
    command: (name: string, fn: (ctx: { reply: (text: string) => Promise<void> }) => Promise<void>) => {
      if (name === 'ping') {
        handler = fn
      }
    },
  }

  new PingHandler(makeConfig({ 'app.deployEnv': deployEnv, 'app.bot.updateMode': updateMode })).register(
    botStub as never,
  )

  return async (): Promise<string> => {
    if (!handler) {
      throw new Error('хендлер /ping не зарегистрирован')
    }
    const replies: string[] = []
    await handler({ reply: async (text) => void replies.push(text) })
    expect(replies).toHaveLength(1)
    return replies[0]
  }
}

describe('PingHandler', () => {
  it('локальный запуск: «локальная машина» + hostname + режим', async () => {
    const reply = await registerPing('local', 'poll')()

    expect(reply).toContain('pong 🏓')
    expect(reply).toContain('Источник: локальная машина')
    expect(reply).toContain(hostname())
    expect(reply).toContain('Режим апдейтов: poll')
  })

  it('стенд: DEPLOY_ENV=stg → «стенд» + webhook', async () => {
    const reply = await registerPing('stg', 'webhook')()

    expect(reply).toContain('pong 🏓')
    expect(reply).toContain('Источник: стенд')
    expect(reply).toContain('Режим апдейтов: webhook')
  })

  it('prod: DEPLOY_ENV=prod → «prod»', async () => {
    const reply = await registerPing('prod', 'webhook')()

    expect(reply).toContain('Источник: prod')
  })
})
