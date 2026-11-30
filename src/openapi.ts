import type { INestApplication } from '@nestjs/common'
import type { OpenAPIObject } from '@nestjs/swagger'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'

/** Адрес Swagger UI относительно корня приложения (только dev). */
export const SWAGGER_PATH = 'docs'

/**
 * Собирает OpenAPI-документ основного контекста (REST /v1/*).
 *
 * Один и тот же билдер используется в main.ts (Swagger UI в dev),
 * scripts/generate-openapi.ts (артефакт docs/openapi.json) и e2e-тестом
 * валидности — это гарантирует, что UI, артефакт и тест не расходятся.
 *
 * Системный контур (/healthz, /metrics, /info) живёт на отдельном порту
 * вне Nest-контекста и в контракт не входит.
 */
export function buildOpenApiDocument(app: INestApplication, version: string): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('MAX Bot NestJS Template API')
    // Описание домено-агностично: create.sh не переписывает его при генерации,
    // а упоминание примера (todo/файлы) попадало бы в контракт strip-сервиса.
    .setDescription(
      'REST API: аутентификация мини-аппа (init_data → JWT) и доменные эндпоинты. ' +
        'Все защищённые эндпоинты требуют `Authorization: Bearer <access_token>` из POST /v1/auth/login. ' +
        'Ошибки отдаются в едином формате `{ error: { code, message, path, timestamp } }`.',
    )
    .setVersion(version)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build()

  return SwaggerModule.createDocument(app, config)
}
