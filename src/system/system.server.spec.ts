import type { PrismaService } from '../infra/prisma/prisma.service'
import type { RedisService } from '../infra/redis/redis.service'
import { createSystemHealthChecks } from './system.server'

/**
 * Проба gRPC в /healthz: появляется только когда клиенты настроены.
 * Иначе системный контур отчитывался бы о зависимости, которой нет
 * в конфигурации (пустой GRPC_CLIENTS).
 */
describe('createSystemHealthChecks', () => {
  const prisma = { $queryRawUnsafe: jest.fn().mockResolvedValue([{ '?column?': 1 }]) } as unknown as PrismaService
  const redis = { client: { ping: jest.fn().mockResolvedValue('PONG') } } as unknown as RedisService

  it('без gRPC-клиентов пробы grpc нет', () => {
    const checks = createSystemHealthChecks(prisma, redis)

    expect(checks.checkGrpcClients).toBeUndefined()
  })

  it('клиенты объявлены, но список пуст — пробы grpc нет', () => {
    const pingAll = jest.fn().mockResolvedValue(undefined)
    const checks = createSystemHealthChecks(prisma, redis, { names: [], pingAll })

    expect(checks.checkGrpcClients).toBeUndefined()
    expect(pingAll).not.toHaveBeenCalled()
  })

  it('проба grpc вызывает pingAll всех клиентов', async () => {
    const pingAll = jest.fn().mockResolvedValue(undefined)
    const checks = createSystemHealthChecks(prisma, redis, { names: ['orders'], pingAll })

    await checks.checkGrpcClients?.()

    expect(pingAll).toHaveBeenCalledTimes(1)
  })

  it('недоступный gRPC-сервис пробрасывает ошибку — /healthz станет 503', async () => {
    const pingAll = jest.fn().mockRejectedValue(new Error('gRPC-клиент «orders»: health-check не прошёл (UNAVAILABLE)'))
    const checks = createSystemHealthChecks(prisma, redis, { names: ['orders'], pingAll })

    await expect(checks.checkGrpcClients?.()).rejects.toThrow(/UNAVAILABLE/)
  })

  it('базовые пробы работают без gRPC', async () => {
    const checks = createSystemHealthChecks(prisma, redis)

    await expect(checks.checkDatabase()).resolves.toBeUndefined()
    await expect(checks.checkRedis()).resolves.toBeUndefined()
  })
})
