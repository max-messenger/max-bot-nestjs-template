import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Bot } from '@maxhub/max-bot-api'
import type { NextFunction, Request, Response } from 'express'
import { Logger } from 'nestjs-pino'
import type { AppSettings, TypedConfigService } from '../config/app.settings'
import { joinWebhookUrl } from '../config/app.settings'
import { KafkaService } from '../infra/kafka/kafka.service'
import { getContextUser } from './bot-user'
import { BotMetrics } from './bot-metrics'
import { createWebhookMiddleware, type WebhookMiddleware } from './webhook.middleware'
import { formatUpdateTrace } from './update-trace'
import { BOT_HANDLERS } from './handlers/types'
import type { Handler } from './handlers/types'

const BOT_COMMANDS: Parameters<Bot['api']['setMyCommands']>[0] = [
  { name: 'list', description: 'Показать список задач' },
  { name: 'add', description: 'Добавить задачу' },
  { name: 'help', description: 'Открыть справку' },
  { name: 'ping', description: 'Проверить связь' },
]

/**
 * Жизненный цикл бота:
 * - создаёт экземпляр Bot и регистрирует хендлеры;
 * - всегда стартует под webhook (прод, приоритетный режим):
 *     1. getMyInfo — проверка, что токен жив и бот доступен;
 *     2. отписка от ВСЕХ существующих подписок (poll и webhook несовместимы);
 *     3. POST /subscriptions с WEBHOOK_SECRET;
 *   если webhook не работает (нет домена/сети/ошибка Bot API) — автоматический
 *   откат на long polling, чтобы бот оставался на связи;
 * - UPDATE_MODE=poll принудительно стартует long polling (локальная разработка);
 * - на каждый апдейт: метрика Prometheus + событие в Kafka-аналитику.
 */
@Injectable()
export class BotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger: Logger
  private bot?: Bot
  private webhookHandler?: (req: Request, res: Response) => void
  private webhookUrl?: string

  constructor(
    logger: Logger,
    private readonly metrics: BotMetrics,
    private readonly kafka: KafkaService,
    @Inject(BOT_HANDLERS) private readonly handlers: Handler[],
    @Inject(ConfigService) private readonly config: TypedConfigService,
  ) {
    this.logger = logger
  }

  async onModuleInit(): Promise<void> {
    const settings = this.config.get('app.bot', { infer: true })

    const bot = new Bot(settings.token, settings.apiUrl ? { clientOptions: { baseUrl: settings.apiUrl } } : undefined)

    bot.catch((error) => {
      this.logger.error(
        error instanceof Error ? error.stack : String(error),
        'Необработанная ошибка в боте',
      )
    })

    // Наблюдаемость: метрика + Kafka-аналитика на каждый апдейт.
    // Обёрнуто в try/catch: аналитика не имеет права уронить обработку,
    // next() обязан вызваться всегда.
    bot.use(async (ctx, next) => {
      try {
        this.metrics.incUpdate(ctx.updateType)

        const user = getContextUser(ctx)

        // Трассировка апдейтов: debug-уровень — виден при LOG_LEVEL=debug
        // (dev/стенд), скрыт в проде при LOG_LEVEL=info.
        const update = ctx.update as {
          chat_id?: number
          message?: { recipient?: { chat_id?: number } }
        }
        const chatId = update.chat_id ?? update.message?.recipient?.chat_id

        this.logger.debug(`Апдейт: ${formatUpdateTrace(ctx.update, user, chatId)}`)

        void this.kafka
          .sendEvent({
            event: 'bot_update',
            update_type: ctx.updateType,
            user_id: user?.user_id ?? null,
          })
          .catch(() => undefined)
      } catch (error) {
        this.logger.warn(
          `Ошибка в observability-middleware (апдейт не потерян): ${error instanceof Error ? error.message : String(error)}`,
        )
      }

      await next()
    })

    // Guard: некорректные апдейты (message_created без message) обрываем сразу —
    // SDK-фильтры команд читают update.message.body и падают на таких апдейтах.
    // Метрика/аналитика выше уже отработали, поэтому ставим после них.
    bot.use(async (ctx, next) => {
      const update = ctx.update as { update_type?: string; message?: unknown }

      if (update.update_type === 'message_created' && !update.message) {
        this.logger.warn('Отброшен некорректный апдейт message_created без message')
        return
      }

      await next()
    })

    for (const handler of this.handlers) {
      handler.register(bot)
    }

    this.bot = bot

    // Обработчик создаём всегда (в т.ч. для poll): эндпоинт должен
    // корректно отвечать, даже если webhook не зарегистрирован
    // (dev-режим или fallback на long polling).
    this.webhookHandler = bot.webhookCallback({
      path: settings.webhookPath,
      secret: settings.webhookSecret,
      // domain используется SDK только внутри startWebhook (standalone-сервер)
      // и для конструирования URL подписки, чего мы не делаем — цикл
      // подписки выполняет setupWebhook. Но new URL('') падает, поэтому
      // в poll-режиме подставляем заглушку.
      domain: settings.webhookUrl ?? 'http://localhost',
    })

    await this.registerCommands(bot, settings)

    if (settings.updateMode === 'webhook') {
      try {
        await this.setupWebhook(bot, settings)
      } catch (error) {
        this.logger.error(
          error instanceof Error ? error.stack : String(error),
          'Webhook недоступен — переключаюсь на long polling (fallback)',
        )
        // Подписка не удалась — сбрасываем URL, чтобы onModuleDestroy
        // не пытался отписаться от неё.
        this.webhookUrl = undefined
        this.startPolling(bot, settings)
      }
    } else {
      this.startPolling(bot, settings)
    }
  }

  /**
   * Express-мiddleware webhook-эндпоинта (см. webhook.middleware.ts).
   * Регистрируется в main.ts ДО body-parser Nest: SDK-колбэк читает
   * raw body из стрима. Создаётся лениво при первом запросе —
   * main.ts вешает его раньше, чем проходит инициализация модулей.
   */
  readonly webhookMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    this.webhookGuard ??= createWebhookMiddleware({
      hookPath: this.config.get('app.bot.webhookPath', { infer: true }),
      secret: this.config.get('app.bot.webhookSecret', { infer: true }),
      getHandler: () => this.webhookHandler,
      logger: this.logger,
    })
    this.webhookGuard(req, res, next)
  }

  private webhookGuard?: WebhookMiddleware

  async onModuleDestroy(): Promise<void> {
    if (!this.bot) {
      return
    }

    try {
      this.bot.stopPolling()
    } catch {
      // бот мог быть не запущен
    }

    if (this.webhookUrl) {
      await this.bot.api.unsubscribe(this.webhookUrl).catch(() => undefined)
    }
  }

  /**
   * Цикл подписки webhook (SDK-колбэк уже создан в onModuleInit):
   * 1. getMyInfo — проверка, что бот доступен и токен валиден;
   * 2. отписка от всех существующих подписок (poll и webhook несовместимы);
   * 3. подписка на WEBHOOK_URL + WEBHOOK_PATH с секретом WEBHOOK_SECRET.
   * Любая ошибка → исключение (вызывающий код откатывается на long polling).
   */
  private async setupWebhook(bot: Bot, settings: AppSettings['bot']): Promise<void> {
    if (!settings.webhookUrl) {
      throw new Error('WEBHOOK_URL не задан — невозможно зарегистрировать webhook в MAX')
    }

    this.webhookUrl = joinWebhookUrl(settings.webhookUrl, settings.webhookPath)

    // 1. Проверка, что бот жив и токен валиден (getMyInfo).
    const info = await bot.api.getMyInfo()
    this.logger.log(`Бот «${info.first_name}» (@${info.username ?? '—'}, id=${info.user_id}) доступен`)

    // 2. Чистим ВСЕ подписки: poll и webhook нельзя использовать одновременно,
    //    старая подписка от предыдущего деплоя могла остаться.
    const subscriptions = await bot.api.getSubscriptions().catch(() => [])
    for (const subscription of subscriptions) {
      this.logger.log(`Отписка от старой подписки: ${subscription.url}`)
      await bot.api.unsubscribe(subscription.url).catch(() => undefined)
    }

    // 3. Регистрируем наш URL с секретом — MAX будет слать апдейты на него,
    //    подписывая каждый запрос заголовком X-Max-Bot-Api-Secret.
    await bot.api.subscribe(this.webhookUrl, settings.webhookSecret)
    this.logger.log(`Webhook зарегистрирован в MAX: ${this.webhookUrl}`)
  }

  /**
   * Long polling (dev / fallback при недоступном webhook).
   * bot.start() заполняет botInfo (getMyInfo) и чистит webhook-подписки,
   * затем уходит в long polling — держит промис, поэтому без await.
   */
  private startPolling(bot: Bot, settings: AppSettings['bot']): void {
    void bot
      .start({ mode: 'polling', options: { retry: true } })
      .then(() => this.logger.log('Long polling остановлен'))
      .catch((error: unknown) => {
        this.logger.error(
          error instanceof Error ? error.stack : String(error),
          'Long polling завершился с ошибкой',
        )
      })
    this.logger.log(`Бот запущен в режиме poll (API: ${settings.apiUrl ?? 'https://platform-api2.max.ru'})`)
  }

  private async registerCommands(bot: Bot, settings: AppSettings['bot']): Promise<void> {
    try {
      await bot.api.setMyCommands(BOT_COMMANDS)
      this.logger.log('Команды бота зарегистрированы')
    } catch (error) {
      this.logger.warn(
        `Не удалось зарегистрировать команды бота (${settings.updateMode}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }
}
