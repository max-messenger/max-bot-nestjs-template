import { Readable } from 'node:stream'
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { TypedConfigService } from '../../config/app.settings'
import { UpstreamUnavailableError } from '../../common/errors/domain-errors'
import { type S3Action, S3Metrics } from './s3.metrics'

/** Объект из бакета: поток тела и метаданные ответа S3. */
export interface S3Object {
  body: Readable
  contentType: string
  contentLength?: number
}

/** Коды S3 «объекта нет»: разные операции сообщают их по-разному. */
const NOT_FOUND_CODES = new Set(['NoSuchKey', 'NotFound', 'NoSuchBucket'])

/**
 * Клиент объектного хранилища (S3 API).
 *
 * Единственный владелец `S3Client` в процессе: клиент держит пул соединений,
 * второй экземпляр не создаётся.
 *
 * Инварианты:
 * - у каждого запроса свой таймаут (`S3_REQUEST_TIMEOUT_MS`): зависший S3 не
 *   держит HTTP-запрос (и слот очереди) бесконечно;
 * - наружу не уходят детали внутренних ошибок: сетевые сбои и таймауты
 *   превращаются в `UpstreamUnavailableError` (HTTP 503);
 * - подписанные URL не логируются (это временный доступ к объекту); ключи
 *   в логах допустимы — они не содержат данных клиента (files/<userId>/<uuid>).
 */
@Injectable()
export class S3Service implements OnModuleDestroy {
  private readonly logger = new Logger(S3Service.name)
  private readonly client: S3Client
  /**
   * Клиент для подписи ссылок. Отдельный только если `S3_PUBLIC_ENDPOINT`
   * отличается от `S3_ENDPOINT` (приложение в docker, клиент снаружи):
   * подпись считается по хосту, по которому пойдёт клиент. Запросов не делает.
   */
  private readonly signer: S3Client
  private readonly bucket: string
  private readonly presignTtlSeconds: number
  private readonly requestTimeoutMs: number

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly metrics: S3Metrics,
  ) {
    const settings = config.get('app.s3', { infer: true })

    const base = {
      region: settings.region,
      forcePathStyle: settings.forcePathStyle,
      credentials: { accessKeyId: settings.accessKey, secretAccessKey: settings.secretKey },
      // SDK сам повторяет только идемпотентные ошибки (сеть, 5xx).
      maxAttempts: 3,
    }

    this.client = new S3Client({ ...base, endpoint: settings.endpoint })
    this.signer =
      settings.publicEndpoint && settings.publicEndpoint !== settings.endpoint
        ? new S3Client({ ...base, endpoint: settings.publicEndpoint })
        : this.client

    this.bucket = settings.bucket
    this.presignTtlSeconds = settings.presignTtlSeconds
    this.requestTimeoutMs = settings.requestTimeoutMs
  }

  /** Загружает объект целиком (буфер): файлы ограничены лимитом размера. */
  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    try {
      await this.run('upload', (signal) =>
        this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
            ContentLength: body.length,
          }),
          { abortSignal: signal },
        ),
      )
    } catch (error) {
      throw this.unavailable('загрузить объект', key, error)
    }
  }

  /**
   * Читает объект потоком. `null` — объекта нет (запись в БД могла остаться
   * после ручной чистки бакета): для API это такая же «не найдено».
   */
  async getObject(key: string): Promise<S3Object | null> {
    try {
      const output = await this.run('download', (signal) =>
        this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: signal }),
      )

      if (!output.Body) {
        this.logger.warn(`S3 вернул пустое тело объекта: key=${key}`)
        return null
      }

      return {
        body: output.Body as Readable,
        contentType: output.ContentType ?? 'application/octet-stream',
        contentLength: output.ContentLength,
      }
    } catch (error) {
      if (isObjectMissing(error)) {
        this.logger.warn(`Объект не найден в S3: key=${key}`)
        return null
      }

      throw this.unavailable('прочитать объект', key, error)
    }
  }

  /** Удаляет объект. Идемпотентно: отсутствие объекта ошибкой не считается. */
  async deleteObject(key: string): Promise<void> {
    try {
      await this.run('delete', (signal) =>
        this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: signal }),
      )
    } catch (error) {
      if (isObjectMissing(error)) {
        return
      }

      throw this.unavailable('удалить объект', key, error)
    }
  }

  /**
   * Подписывает ссылку на скачивание (presigned GET).
   * TTL ограничен конфигом — ссылка не должна жить дольше, чем нужно.
   */
  async presignGet(key: string, ttlSeconds = this.presignTtlSeconds): Promise<{ url: string; expiresAt: Date }> {
    const ttl = Math.max(1, Math.trunc(ttlSeconds))

    try {
      const url = await getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
        expiresIn: ttl,
      })

      return { url, expiresAt: new Date(Date.now() + ttl * 1000) }
    } catch (error) {
      throw this.unavailable('подписать ссылку', key, error)
    }
  }

  /** Освобождает пул соединений при остановке приложения. */
  onModuleDestroy(): void {
    this.client.destroy()
    if (this.signer !== this.client) {
      this.signer.destroy()
    }
  }

  /**
   * Выполняет запрос с таймаутом и метриками.
   * Таймаут — через `AbortController`: SDK прерывает и запрос, и чтение тела.
   */
  private async run<T>(action: S3Action, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs)
    const startedAt = process.hrtime.bigint()

    try {
      const result = await fn(controller.signal)
      this.metrics.observe(action, elapsedSeconds(startedAt))

      return result
    } catch (error) {
      this.metrics.observe(action, elapsedSeconds(startedAt), error)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private unavailable(verb: string, key: string, error: unknown): UpstreamUnavailableError {
    this.logger.error(
      `Не удалось ${verb} в S3: key=${key} — ${error instanceof Error ? error.message : String(error)}`,
      error instanceof Error ? error.stack : undefined,
    )

    // Наружу — без деталей SDK: клиенту нужен только факт недоступности.
    return new UpstreamUnavailableError('Хранилище файлов недоступно')
  }
}

function elapsedSeconds(startedAt: bigint): number {
  return Number(process.hrtime.bigint() - startedAt) / 1e9
}

/** Ошибка «объекта/бакета нет» по коду SDK (StatusCode не всегда заполнен). */
function isObjectMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }

  const name = (error as { name?: string }).name

  return typeof name === 'string' && NOT_FOUND_CODES.has(name)
}
