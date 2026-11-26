import Joi from 'joi'

/**
 * Joi-схема валидации переменных окружения.
 * Приложение не стартует, если окружение не проходит валидацию.
 */
export const envValidationSchema = Joi.object({
  // --- App ---
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().port().default(8080),
  LOG_LEVEL: Joi.string().valid('debug', 'info', 'warn', 'error').default('debug'),
  // Откуда отвечает бот (для /ping): local — по умолчанию, стенд/prod задают явно
  DEPLOY_ENV: Joi.string().valid('local', 'stg', 'prod').default('local'),

  // --- Bot (MAX) ---
  BOT_TOKEN: Joi.string().required(),
  BOT_API_URL: Joi.string().uri().allow('').optional(),
  // Режим получения апдейтов; webhook — приоритетный (прод), poll — для локальной разработки
  UPDATE_MODE: Joi.string().valid('poll', 'webhook').default('webhook'),
  WEBHOOK_PATH: Joi.string().pattern(/^\//).default('/bot/webhook'),
  // Секрет проверки входящих webhook-запросов (заголовок X-Max-Bot-Api-Secret);
  // обязателен в режиме webhook
  WEBHOOK_SECRET: Joi.alternatives().conditional('UPDATE_MODE', {
    is: 'webhook',
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow('').default(''),
  }),
  // Публичный URL (домен [+ базовый путь]) webhook-эндпоинта; обязателен в режиме webhook
  WEBHOOK_URL: Joi.alternatives().conditional('UPDATE_MODE', {
    is: 'webhook',
    then: Joi.string().uri().required(),
    otherwise: Joi.string().allow('').default(''),
  }),
  // TTL состояний диалога бота в Redis
  BOT_STATE_TTL: Joi.string().default('1h'),

  // --- Database ---
  DATABASE_URL: Joi.string().required(),

  // --- Redis ---
  // Один URL (redis://host:6379/0) либо список адресов Sentinel-нод через запятую
  // (redis://host1:26379,redis://host2:26379) при заданном REDIS_MASTER_NAME
  REDIS_URL: Joi.string().required(),
  // Имя мастера Redis Sentinel; задано → подключение через Sentinel (прод)
  REDIS_MASTER_NAME: Joi.string().allow('').default(''),
  // Авторизация (прод): BasicAuth к Redis / Sentinel
  REDIS_USER: Joi.string().allow('').default(''),
  REDIS_PASS: Joi.string().allow('').default(''),
  // Префикс всех ключей приложения (изоляция сред в общем инстансе)
  REDIS_KEY_PREFIX: Joi.string().allow('').default(''),

  // --- JWT ---
  JWT_SECRET: Joi.string().min(8).required(),
  ACCESS_TOKEN_TTL: Joi.string().default('15m'),
  REFRESH_TOKEN_TTL: Joi.string().default('30d'),

  // --- Rate limit (/v1/*, token bucket в Redis) ---
  // true — полностью выключить лимитёр (например, для нагрузочных тестов)
  RATE_LIMIT_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
  // Лимит (токенов/сек) с одного клиента на публичные auth-ручки
  // (login/refresh/logout — отдельный счётчик на каждую)
  RATE_LIMIT_AUTH_RPS: Joi.number().integer().min(1).default(30),
  // Лимит (токенов/сек) с одного клиента на остальные /v1/*
  RATE_LIMIT_API_RPS: Joi.number().integer().min(1).default(100),
  // Ёмкость бакета (мгновенный пик). По умолчанию = RPS.
  RATE_LIMIT_AUTH_BURST: Joi.number().integer().min(1).optional(),
  RATE_LIMIT_API_BURST: Joi.number().integer().min(1).optional(),

  // --- Mini app auth ---
  // Максимальный возраст auth_date в init_data (секунды).
  // Рекомендация MAX — 1 час; значения меньше минуты нереалистичны.
  INIT_DATA_MAX_AGE_SECONDS: Joi.number().integer().min(60).default(3600),

  // --- Kafka ---
  KAFKA_BROKERS: Joi.string().default('localhost:19092'),
  KAFKA_CLIENT_ID: Joi.string().default('max-bot-nestjs-template'),
  KAFKA_ANALYTIC_TOPIC: Joi.string().default('bot-events'),
  KAFKA_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
})
