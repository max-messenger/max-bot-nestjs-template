import Redis, { Cluster, type ClusterNode, type RedisOptions } from 'ioredis'
import { parseRedisAddrs } from '../../config/app.settings'

/**
 * Настройки соединения Redis (секция `app.redis`).
 *
 * Один набор env покрывает три топологии (как `UniversalClient` в Go-сервисе):
 * standalone, Sentinel (`REDIS_MASTER_NAME`) и Cluster (`REDIS_CLUSTER`).
 */
export interface RedisConnectionConfig {
  /** Один URL/адрес либо список нод через запятую (Sentinel или seed-ноды кластера). */
  url: string
  user?: string
  pass?: string
  masterName?: string
  keyPrefix?: string
  cluster: boolean
  /** Чтение с реплик кластера (`clusterScaleReads` в ioredis). */
  clusterScaleReads: 'master' | 'all'
}

/** Топология подключения. */
export type RedisClientMode = 'standalone' | 'sentinel' | 'cluster'

/**
 * Клиент Redis приложения: одиночный инстанс/Sentinel (`Redis`) либо кластер
 * (`Cluster`). Оба класса поддерживают команды сервиса (включая custom-команды
 * из `defineCommand`: Cluster наследует их от `Commander`), поэтому потребители
 * типизируются этим объединением.
 */
export type RedisClient = Redis | Cluster

/**
 * Определяет топологию по настройкам.
 *
 * Cluster и Sentinel взаимоисключающи: в кластере нет «мастера», за которым
 * следит Sentinel, а Sentinel-инсталляция не имеет слотов. Несовместимая
 * комбинация — ошибка старта, а не тихий выбор одного из режимов
 * (как проверка конфигурации в Go-сервисе).
 */
export function resolveRedisClientMode(settings: Pick<RedisConnectionConfig, 'cluster' | 'masterName'>): RedisClientMode {
  if (settings.cluster && settings.masterName) {
    throw new Error(
      'Некорректная конфигурация Redis: REDIS_CLUSTER=true несовместим с REDIS_MASTER_NAME (Sentinel и Cluster — взаимоисключающие режимы)',
    )
  }

  if (settings.cluster) {
    return 'cluster'
  }

  return settings.masterName ? 'sentinel' : 'standalone'
}

/**
 * Копия клиента для отдельного соединения (блокирующие чтения очереди).
 *
 * Сигнатуры `duplicate()` у `Redis` и `Cluster` несовместимы в union,
 * поэтому ветвление по классу: топология копии повторяет исходную.
 */
export function duplicateRedisClient(client: RedisClient): RedisClient {
  return client instanceof Cluster ? client.duplicate() : (client as Redis).duplicate()
}

/** Дополнительные параметры фабрики (в проде не нужны). */
export interface CreateRedisClientOptions {
  /** Не подключаться к сети при создании: нужно юнит-тестам конфигурации. */
  lazyConnect?: boolean
}

/**
 * Создаёт клиент Redis по настройкам и возвращает его вместе с топологией.
 *
 * Отдельная функция (а не тело конструктора RedisService) нужна, чтобы
 * конфигурацию можно было проверить в юнит-тесте без живого Redis и без
 * поднятия Nest-контекста: ioredis подключается в конструкторе, поэтому в
 * тестах передаётся `lazyConnect`.
 */
export function createRedisClient(
  settings: RedisConnectionConfig,
  options: CreateRedisClientOptions = {},
): { client: RedisClient; mode: RedisClientMode } {
  const mode = resolveRedisClientMode(settings)
  const lazy = options.lazyConnect ? { lazyConnect: true } : {}

  // Как у Go-сервиса: бесконечные ретраи подключения с ограниченной паузой;
  // `maxRetriesPerRequest: null` — команды ждут переподключения, а не падают.
  const retryStrategy = (times: number): number => Math.min(times * 500, 10_000)
  const auth = { username: settings.user, password: settings.pass }

  if (mode === 'cluster') {
    // REDIS_URL — список seed-нод: ioredis сам узнает топологию через CLUSTER SLOTS.
    const nodes: ClusterNode[] = parseRedisAddrs(settings.url)

    const client = new Cluster(nodes, {
      ...lazy,
      keyPrefix: settings.keyPrefix,
      // Аналог read-only/route-* настроек Go-сервиса: master (по умолчанию) или all.
      scaleReads: settings.clusterScaleReads,
      clusterRetryStrategy: retryStrategy,
      redisOptions: {
        ...auth,
        maxRetriesPerRequest: null,
      },
    })

    return { client, mode }
  }

  const common: RedisOptions = {
    ...lazy,
    maxRetriesPerRequest: null,
    retryStrategy,
    ...auth,
    keyPrefix: settings.keyPrefix,
  }

  if (mode === 'sentinel') {
    const client = new Redis({
      ...common,
      sentinels: parseRedisAddrs(settings.url),
      name: settings.masterName,
      // Sentinel-ноды в проде закрыты той же авторизацией
      sentinelPassword: settings.pass,
    })

    return { client, mode }
  }

  return { client: new Redis(settings.url, common), mode }
}
