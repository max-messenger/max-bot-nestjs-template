import { Kafka } from 'kafkajs'
import type { AppSettings } from '../../config/app.settings'

/**
 * Токен единственного kafkajs-клиента процесса.
 *
 * Провайдер и консьюмер одного процесса обязаны использовать один клиент:
 * второй `new Kafka()` — это вторые соединения и второй набор метрик
 * (см. AGENTS.md, «не создавайте вторые подключения»).
 */
export const KAFKA_CLIENT = Symbol('KAFKA_CLIENT')

/**
 * Создаёт kafkajs-клиент из настроек приложения.
 * Соединение не открывается до первого `producer()`/`consumer()`, поэтому
 * провайдер можно создавать в DI, не дожидаясь доступности брокера.
 */
export function createKafkaClient(settings: AppSettings['kafka']): Kafka {
  return new Kafka({ clientId: settings.clientId, brokers: settings.brokers })
}
