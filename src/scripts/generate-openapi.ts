/**
 * Генерация артефакта контракта: docs/openapi.json (make docs).
 *
 * Запускается из собранного dist (node dist/scripts/generate-openapi.js),
 * а не через ts-node/tsx: DI Nest требует emitDecoratorMetadata, который
 * esbuild-рантаймы не эмитят. Компиляция тем же `nest build`, что и
 * приложение, гарантирует одинаковые декораторы в dist.
 *
 * Поднимает Nest-контекст без внешних зависимостей: Bot, Postgres и Redis
 * подменяются стабами (их жизненный цикл не участвует в выводе схемы —
 * важны только контроллеры и DTO). Валидный .env по-прежнему нужен:
 * ConfigModule валидирует окружение при сборке модуля.
 */
import 'reflect-metadata'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Test } from '@nestjs/testing'
import { AppModule } from '../app.module'
import { BotService } from '../bot/bot.service'
import { PrismaService } from '../infra/prisma/prisma.service'
import { RedisService } from '../infra/redis/redis.service'
import { buildOpenApiDocument } from '../openapi'

const OUTPUT = resolve('docs/openapi.json')

/** Стаб RedisService: QueueService в конструкторе вызывает client.defineCommand. */
const redisStub = { client: { defineCommand: () => undefined } }

async function main(): Promise<void> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(BotService)
    .useValue({ webhookMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(RedisService)
    .useValue(redisStub)
    .compile()

  const app = moduleRef.createNestApplication()
  await app.init()

  try {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
    const document = buildOpenApiDocument(app, version)

    await mkdir(dirname(OUTPUT), { recursive: true })
    await writeFile(OUTPUT, `${JSON.stringify(document, null, 2)}\n`, 'utf8')

    const paths = Object.keys(document.paths ?? {})
    console.log(`docs/openapi.json: ${paths.length} маршрутов (${paths.join(', ')})`)
  } finally {
    await app.close()
  }
}

void main().catch((error: unknown) => {
  console.error('Не удалось сгенерировать OpenAPI-документ:', error)
  process.exit(1)
})
