import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'
import { AppConfigModule } from '../../src/config/config.module'
import { PrismaModule } from '../../src/infra/prisma/prisma.module'
import { PrismaService } from '../../src/infra/prisma/prisma.service'

/**
 * Общая обвязка интеграционных тестов репозиториев.
 *
 * Поднимает только PrismaModule: остальные соединения (Redis/Kafka/S3)
 * репозиториям не нужны. Таблицы чистятся TRUNCATE-ом в setup (как в
 * Go-эталоне), а не в teardown — упавший тест не оставляет мусор
 * следующему прогону.
 *
 * ВНИМАНИЕ: тесты работают с БД из DATABASE_URL (dev-инфраструктура)
 * и очищают таблицы todos/files — данные не переживают запуск.
 */

/** Доменные таблицы, которые чистятся между тестами. */
const DOMAIN_TABLES = ['todos', 'files']

/** Собирает тестовый модуль с Prisma. */
export async function createPrismaIntegrationModule(providers: unknown[]): Promise<{
  moduleRef: TestingModule
  prisma: PrismaService
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppConfigModule, PrismaModule],
    providers: providers as never,
  }).compile()

  return { moduleRef, prisma: moduleRef.get(PrismaService) }
}

/**
 * Чистит доменные таблицы. Вызывается в beforeEach каждого теста
 * (как в Go-эталоне): тесты не зависят от порядка запуска.
 */
export async function truncateDomainTables(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${DOMAIN_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`)
}

/**
 * Redis-изоляция: интеграционные тесты сторов работают в отдельной
 * БД Redis (db 1), чтобы не задевать данные dev-окружения и e2e (db 0).
 * Присваивается до создания модуля: process.env приоритетнее .env.
 */
export function useIsolatedRedisDb(): void {
  process.env.REDIS_URL = 'redis://localhost:6379/1'
}
