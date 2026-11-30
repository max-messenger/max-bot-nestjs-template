import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import {
  JWT_CLAIM_CHAT_ID,
  JWT_CLAIM_TOKEN_TYPE,
  JWT_CLAIM_USER_ID,
  JWT_TYPE_ACCESS,
} from '../src/auth/refresh-token.store'
import { BotService } from '../src/bot/bot.service'
import { PrismaService } from '../src/infra/prisma/prisma.service'
import { S3Service } from '../src/infra/s3/s3.service'

/**
 * E2E примера файлов: реальные HTTP-маршруты, Postgres и объектное хранилище
 * (RustFS из `make dev_env_up`, в CI — сервис-контейнер).
 *
 * Проверяются сценарии, которые нельзя закрыть юнит-тестами: потоковая
 * отдача multipart-загрузки, заголовки скачивания, presigned URL и
 * изоляция файлов по владельцу. BotService подменён стабом, чтобы тест
 * не ходил в Bot API.
 *
 * Требования: поднятая инфраструктура (`make dev_env_up`), применённые
 * миграции и созданный бакет `S3_BUCKET` (его создаёт infra, не приложение).
 */
describe('Files (e2e, real S3)', () => {
  let app: INestApplication
  let token: string
  let prisma: PrismaService
  // Отдельный диапазон user_id: тест не пересекается с данными других прогонов.
  const userId = 999_000_001

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(BotService)
      .useValue({ webhookMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() })
      .compile()

    app = moduleRef.createNestApplication()
    await app.init()

    token = await app.get(JwtService).signAsync({
      [JWT_CLAIM_USER_ID]: userId,
      [JWT_CLAIM_CHAT_ID]: userId,
      [JWT_CLAIM_TOKEN_TYPE]: JWT_TYPE_ACCESS,
    })

    prisma = app.get(PrismaService)
    // Прогон не зависит от предыдущих: чистим возможные остатки своего user_id.
    await prisma.file.deleteMany({ where: { userId } })
  })

  afterAll(async () => {
    await prisma.file.deleteMany({ where: { userId } })
    await app.close()
  })

  it('upload → list → url → download → delete', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/v1/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('hello e2e'), { filename: 'отчёт.txt', contentType: 'text/plain' })
      .expect(200)

    expect(uploaded.body).toMatchObject({ file_name: 'отчёт.txt', content_type: 'text/plain', size: 9 })
    const id = uploaded.body.id as number
    // ключ не содержит имени клиента — только user_id и uuid
    expect(uploaded.body).not.toHaveProperty('object_key')

    const list = await request(app.getHttpServer())
      .post('/v1/files/list')
      .set('Authorization', `Bearer ${token}`)
      .send({ page: 1 })
      .expect(200)
    expect(list.body.total).toBe(1)
    expect(list.body.items[0]).toMatchObject({ id, file_name: 'отчёт.txt' })

    const presigned = await request(app.getHttpServer())
      .get(`/v1/files/${id}/url`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
    expect(presigned.body.url).toContain('X-Amz-Signature')
    await request(presigned.body.url).get('').expect(200)

    const download = await request(app.getHttpServer())
      .get(`/v1/files/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
    expect(download.text).toBe('hello e2e')
    expect(download.headers['content-type']).toContain('text/plain')
    expect(download.headers['x-content-type-options']).toBe('nosniff')

    await request(app.getHttpServer())
      .delete(`/v1/files/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204)

    await request(app.getHttpServer()).get(`/v1/files/${id}`).set('Authorization', `Bearer ${token}`).expect(404)
  })

  it('чужой файл недоступен: 404', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/v1/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('owner only'), { filename: 'a.txt', contentType: 'text/plain' })
      .expect(200)

    const otherToken = await app.get(JwtService).signAsync({
      [JWT_CLAIM_USER_ID]: userId + 1,
      [JWT_CLAIM_CHAT_ID]: userId + 1,
      [JWT_CLAIM_TOKEN_TYPE]: JWT_TYPE_ACCESS,
    })

    await request(app.getHttpServer())
      .get(`/v1/files/${uploaded.body.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404)

    await request(app.getHttpServer())
      .delete(`/v1/files/${uploaded.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204)
  })

  it('запрещённый тип и пустой файл → 400', async () => {
    await request(app.getHttpServer())
      .post('/v1/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('#!/bin/sh'), { filename: 'evil.sh', contentType: 'application/x-sh' })
      .expect(400)

    await request(app.getHttpServer())
      .post('/v1/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.alloc(0), { filename: 'empty.txt', contentType: 'text/plain' })
      .expect(400)
  })

  it('объект удалён из хранилища → 404 (метаданные есть, содержимого нет)', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/v1/files/upload')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('gone'), { filename: 'gone.txt', contentType: 'text/plain' })
      .expect(200)

    const row = await prisma.file.findUniqueOrThrow({ where: { id: uploaded.body.id } })
    await app.get(S3Service).deleteObject(row.objectKey)

    await request(app.getHttpServer())
      .get(`/v1/files/${uploaded.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404)
  })
})
