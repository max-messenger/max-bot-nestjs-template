/**
 * Пробы здоровья системного контура.
 *
 * Передаются из основного Nest-контекста функциями, а не сервисами:
 * системный контур не должен получать PrismaService/RedisService — иначе при
 * его закрытии Nest вызовет хуки жизненного цикла и закроет чужие соединения.
 */
export interface SystemHealthChecks {
  checkDatabase: () => Promise<void>
  checkRedis: () => Promise<void>
  /** Внешние gRPC-сервисы; пробы нет, если `GRPC_CLIENTS` пуст. */
  checkGrpcClients?: () => Promise<void>
}

/** DI-токен для передаваемых проб. */
export const SYSTEM_HEALTH_CHECKS = Symbol('SYSTEM_HEALTH_CHECKS')
