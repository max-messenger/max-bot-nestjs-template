import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AppModule } from '../src/app.module'
import { BotService } from '../src/bot/bot.service'
import { PrismaService } from '../src/infra/prisma/prisma.service'
import { RedisService } from '../src/infra/redis/redis.service'
import { buildOpenApiDocument } from '../src/openapi'

/**
 * Валидность OpenAPI-контракта (docs/openapi.json).
 *
 * Поднимает Nest-контекст без инфраструктуры (стабы вместо Bot/Postgres/Redis):
 * для схемы важны только контроллеры и DTO. Три проверки:
 *
 * 1. анти-дрейф: артефакт совпадает с регенерацией (изменился API — обнови `make docs`);
 * 2. структурная валидность: openapi/paths/каждая операция (без внешних валидаторов);
 * 3. покрытие: paths документа === маршруты реального Express-роутера —
 *    ни одна ручка не забыта и не задокументирована лишнего.
 *
 * В сгенерированном из шаблона сервисе артефакт отсутствует (вырезается
 * create.sh): анти-дрейф пропускается, структурные проверки остаются.
 */
describe('OpenAPI (e2e)', () => {
  let app: INestApplication
  let document: Record<string, unknown>

  // Версия должна совпадать с make docs (scripts/generate-openapi.ts),
  // иначе анти-дрейф падает на info.version.
  const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
  const ARTIFACT = resolve('docs/openapi.json')
  const artifactExists = existsSync(ARTIFACT)

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(BotService)
      .useValue({ webhookMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(RedisService)
      .useValue({ client: { defineCommand: () => undefined } })
      .compile()

    app = moduleRef.createNestApplication()
    await app.init()

    document = JSON.parse(JSON.stringify(buildOpenApiDocument(app, version))) as Record<string, unknown>
  })

  afterAll(async () => {
    await app.close()
  })

  describe('структурная валидность', () => {
    it('корень: openapi, info, paths, components.schemas', () => {
      expect(document.openapi).toMatch(/^\d+\.\d+\.\d+$/)
      expect(document.info).toMatchObject({
        title: expect.any(String),
        version,
      })
      expect(document.paths).toBeInstanceOf(Object)

      const components = document.components as { schemas?: object } | undefined
      expect(components?.schemas).toBeInstanceOf(Object)
    })

    it('каждая операция: summary, tags и хотя бы один отклик', () => {
      const paths = document.paths as Record<string, Record<string, { summary?: string; tags?: string[]; responses?: Record<string, unknown> }>>

      for (const [path, methods] of Object.entries(paths)) {
        for (const [method, operation] of Object.entries(methods)) {
          expect(operation.summary).toBeTruthy()
          expect(operation.tags?.length).toBeGreaterThan(0)
          expect(Object.keys(operation.responses ?? {}).length).toBeGreaterThan(0)
          expect(method).toMatch(/^(get|post|put|patch|delete)$/)
          expect(path).toMatch(/^\//)
        }
      }
    })

    it('upload (если домен файлов есть): multipart-тело с полем file', () => {
      const paths = document.paths as Record<string, Record<string, { requestBody?: { content?: Record<string, object> } }>>
      const upload = paths['/v1/files/upload']?.post

      // Проверка только при наличии домена: в strip-режиме шаблона его нет
      if (!upload) {
        return
      }

      expect(upload.requestBody?.content?.['multipart/form-data']).toBeDefined()
    })

    it('защищённые ручки помечены Bearer, публичные — нет', () => {
      const paths = document.paths as Record<
        string,
        Record<string, { security?: Array<Record<string, string[]>> }>
      >

      // auth — постоянная часть шаблона; /v1/auth/me защищён access-токеном
      expect(paths['/v1/auth/me']?.get?.security).toEqual([{ bearer: [] }])
      // Домены примера (todos/files): проверяем, только если домены не вырезаны
      if (paths['/v1/todos/list']) {
        expect(paths['/v1/todos/list']?.post?.security).toEqual([{ bearer: [] }])
      }
      if (paths['/v1/files/{id}']) {
        expect(paths['/v1/files/{id}']?.get?.security).toEqual([{ bearer: [] }])
      }
      // login/refresh/logout — публичные (JwtAuthGuard пропускает их)
      expect(paths['/v1/auth/login']?.post?.security).toBeUndefined()
    })

    it('все именованные схемы непустые (не «any»)', () => {
      // Если @ApiProperty потерялись, схема превращается в {} — контракт врёт.
      // Проверяются все схемы документа: тест домено-агностичен и работает
      // в том числе в сгенерированном (strip) сервисе.
      const components = document.components as { schemas?: Record<string, Record<string, unknown>> }
      const schemas = components.schemas ?? {}

      expect(Object.keys(schemas)).not.toHaveLength(0)

      for (const schema of Object.values(schemas)) {
        const properties = (schema.properties ?? {}) as Record<string, unknown>
        expect(Object.keys(properties)).not.toHaveLength(0)
      }
    })

    it('определена Bearer-схема авторизации', () => {
      const components = document.components as { securitySchemes?: Record<string, { type?: string; scheme?: string }> }

      expect(components.securitySchemes?.bearer).toMatchObject({ type: 'http', scheme: 'bearer' })
    })
  })

  describe('покрытие маршрутов', () => {
    /** :param → {param}, чтобы пути Express и OpenAPI сравнивались напрямую. */
    const normalizePath = (path: string): string => path.replace(/:(\w+)/g, '{$1}')

    it('paths документа === маршруты Express-роутера', () => {
      // Express 5: stack живёт в app.router; узлы с route — реальные маршруты Nest.
      // Шаблоны вида /{*splat} — это middleware (rate-limit, http-метрики),
      // а не документируемые ручки: их выфильтровываем.
      const express = app.getHttpAdapter().getInstance() as {
        router: { stack: Array<{ route?: { path?: string } }> }
      }

      const routerPaths = new Set(
        express.router.stack
          .map((layer) => layer.route?.path)
          .filter((path): path is string => typeof path === 'string' && !path.includes('*'))
          .map(normalizePath),
      )
      const docPaths = new Set(Object.keys(document.paths as object))

      expect([...docPaths].sort()).toEqual([...routerPaths].sort())
    })
  })

  describe('анти-дрейф с docs/openapi.json', () => {
    // Хелпер-условие вместо it.skip: если артефакт вырезан create.sh,
    // блок честно отчитывается пропуском, а не зелёной проверкой.
    ;(artifactExists ? it : it.skip)(
      'артефакт совпадает с регенерацией (изменился API — запусти make docs)',
      () => {
        const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as Record<string, unknown>

        expect(artifact).toEqual(document)
      },
    )

    it('нестабильных полей нет: документ детерминирован между запусками', async () => {
      // Вторая регенерация тем же контекстом: UUID/времени в документе быть не должно.
      const again = JSON.parse(JSON.stringify(buildOpenApiDocument(app, version))) as Record<string, unknown>

      expect(again).toEqual(document)
    })
  })
})
