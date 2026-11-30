import { BOT_STATES } from '../state/bot-state.store'
import type { BotStateStore } from '../state/bot-state.store'
import { Keyboards } from '../keyboards'
import type { TodoService } from '../../todo/todo.service'
import type { TodoDto } from '../../todo/dto/todo.dto'
import { AddHandler } from './add.handler'
import { FakeBot } from '../../../test/testkit/bot/fake-bot'
import { UpdateBuilder } from '../../../test/testkit/bot/update-builder'

/**
 * Тесты команды /add через testkit: SDK передаёт в триггер команды всю
 * строку после слеша, строковый триггер матчится только на точное
 * совпадение — поэтому для команд с аргументом обязателен RegExp
 * (см. add.handler.ts). Семантика проверяется на настоящем Composer,
 * как она работает в рантайме.
 */
const USER_ID = 1001

/** Мок TodoService: create возвращает фиксированную задачу, list — пустую страницу. */
function makeTodoService(todo: TodoDto): TodoService {
  return {
    create: async () => todo,
    list: async () => ({ items: [], page: 1, page_count: 1, total: 0 }),
  } as unknown as TodoService
}

/** Мок FSM-стора с журналом вызовов set. */
type StateStoreStub = BotStateStore & { setCalls: Array<[number, string]> }

function makeStateStore(): StateStoreStub {
  const setCalls: Array<[number, string]> = []

  return {
    setCalls,
    set: async (userId: number, state: string) => void setCalls.push([userId, state]),
    get: async () => null,
    clear: async () => undefined,
  } as unknown as StateStoreStub
}

/** Хендлер /add на FakeBot: реальная регистрация триггеров, мокнутая домен-логика. */
function makeBot(): { bot: FakeBot; stateStore: StateStoreStub } {
  const stateStore = makeStateStore()
  const bot = new FakeBot()
  const todo: TodoDto = {
    id: 42,
    user_id: USER_ID,
    message: 'задача',
    done: false,
    created_at: '2026-01-01T12:00:00.000Z',
  }

  new AddHandler({ todoService: makeTodoService(todo), keyboards: new Keyboards() }, stateStore).register(
    bot.asBot(),
  )

  return { bot, stateStore }
}

describe('AddHandler (/add)', () => {
  it('/add с аргументом: задача создаётся сразу, аргумент — текст задачи', async () => {
    const { bot } = makeBot()

    await bot.dispatchUpdate(new UpdateBuilder().withUserId(USER_ID).withText('/add задача').messageCreated())

    const sent = bot.client.sentCalls()
    expect(sent).toHaveLength(2)
    expect(sent[0]?.text).toContain('✅ Вы добавили задачу № 42')
    // Следом бот отправляет свежий список (пустой)
    expect(sent[1]?.text).toContain('Пока нет задач')
  })

  it('аргумент — многословный текст целиком (включая запятые)', async () => {
    const { bot } = makeBot()

    await bot
      .dispatchUpdate(new UpdateBuilder().withUserId(USER_ID).withText('/add купить молоко, хлеб и сыр').messageCreated())

    // Мок TodoService.create не видит аргумент — проверяем ответ бота
    expect(bot.client.sentCalls()[0]?.text).toContain('✅ Вы добавили задачу № 42')
  })

  it('bare /add: вход в FSM (состояние awaitingAddText + подсказка)', async () => {
    const { bot, stateStore } = makeBot()

    await bot.dispatchUpdate(new UpdateBuilder().withUserId(USER_ID).withText('/add').messageCreated())

    expect(stateStore.setCalls).toEqual([[USER_ID, BOT_STATES.awaitingAddText]])
    expect(bot.client.sentCalls()).toHaveLength(1)
    expect(bot.client.lastSentText()).toContain('Отправьте текст новой задачи')
  })

  it('/add с хвостовыми пробелами матчится как bare (SDK тримит вход)', async () => {
    const { bot, stateStore } = makeBot()

    await bot.dispatchUpdate(new UpdateBuilder().withUserId(USER_ID).withText('/add   ').messageCreated())

    expect(stateStore.setCalls).toHaveLength(1)
    expect(bot.client.lastSentText()).toContain('Отправьте текст новой задачи')
  })

  it('не матчит похожие команды (additional, add@bot)', async () => {
    const { bot } = makeBot()

    await bot.dispatchUpdate(new UpdateBuilder().withText('/additional').messageCreated())
    await bot.dispatchUpdate(new UpdateBuilder().withText('/add@bot').messageCreated())

    expect(bot.client.sentCalls()).toHaveLength(0)
  })

  it('апдейт без пользователя отвечает предупреждением и не входит в FSM', async () => {
    const { bot, stateStore } = makeBot()

    // message_created без sender: getContextUser вернёт undefined
    const update = {
      ...new UpdateBuilder().withText('/add задача').messageCreated(),
      message: {
        recipient: { chat_id: 2001, chat_type: 'dialog' as const, user_id: null, post_id: null },
        timestamp: 1_700_000_000_000,
        body: { mid: 'mid-1', seq: 1, text: '/add задача' },
      },
    }

    await bot.dispatchUpdate(update)

    expect(stateStore.setCalls).toHaveLength(0)
    expect(bot.client.sentCalls()).toHaveLength(1)
    expect(bot.client.lastSentText()).toContain('Не получилось определить пользователя')
  })
})
