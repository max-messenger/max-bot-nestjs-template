import { Readable } from 'node:stream'
import type { TypedConfigService } from '../../config/app.settings'
import { UpstreamUnavailableError } from '../../common/errors/domain-errors'
import type { S3Metrics } from './s3.metrics'
import { S3Service } from './s3.service'

describe('S3Service', () => {
  let service: S3Service
  let send: jest.Mock
  let destroy: jest.Mock

  const metricsMock = { observe: jest.fn() }

  const settings = {
    endpoint: 'http://localhost:9000',
    publicEndpoint: '',
    region: 'us-east-1',
    bucket: 'maxbot-files',
    accessKey: 'rustfsadmin',
    secretKey: 'rustfsadmin',
    forcePathStyle: true,
    presignTtlSeconds: 300,
    maxFileSizeMb: 10,
    allowedMimeTypes: [],
    requestTimeoutMs: 5_000,
  }

  const createService = (overrides: Partial<typeof settings> = {}): S3Service =>
    new S3Service(
      { get: () => ({ ...settings, ...overrides }) } as unknown as TypedConfigService,
      metricsMock as unknown as S3Metrics,
    )

  beforeEach(() => {
    jest.clearAllMocks()
    service = createService()

    const client = (service as unknown as { client: { send: jest.Mock; destroy: jest.Mock } }).client
    send = jest.fn()
    destroy = jest.fn()
    client.send = send
    client.destroy = destroy
  })

  describe('putObject', () => {
    it('отправляет объект с типом содержимого и размером', async () => {
      send.mockResolvedValue({})

      await service.putObject('files/7/key.png', Buffer.from('data'), 'image/png')

      const [command, options] = send.mock.calls[0] as [{ input: Record<string, unknown> }, { abortSignal: AbortSignal }]

      expect(command.input).toMatchObject({
        Bucket: 'maxbot-files',
        Key: 'files/7/key.png',
        ContentType: 'image/png',
        ContentLength: 4,
      })
      expect(options.abortSignal).toBeInstanceOf(AbortSignal)
      expect(metricsMock.observe).toHaveBeenCalledWith('upload', expect.any(Number))
    })

    it('сетевую ошибку превращает в 503 без деталей SDK', async () => {
      send.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { name: 'TimeoutError' }))

      const error = await service.putObject('files/7/key.png', Buffer.from('data'), 'image/png').catch((e) => e)

      expect(error).toBeInstanceOf(UpstreamUnavailableError)
      expect(error.message).toBe('Хранилище файлов недоступно')
      expect(metricsMock.observe).toHaveBeenCalledWith('upload', expect.any(Number), expect.any(Error))
    })
  })

  describe('getObject', () => {
    it('возвращает поток и метаданные объекта', async () => {
      const body = Readable.from(['data'])
      send.mockResolvedValue({ Body: body, ContentType: 'image/png', ContentLength: 4 })

      const result = await service.getObject('files/7/key.png')

      expect(result).toEqual({ body, contentType: 'image/png', contentLength: 4 })
      expect(metricsMock.observe).toHaveBeenCalledWith('download', expect.any(Number))
    })

    it('отсутствие объекта — null (не ошибка)', async () => {
      send.mockRejectedValue(Object.assign(new Error('not found'), { name: 'NoSuchKey' }))

      await expect(service.getObject('files/7/key.png')).resolves.toBeNull()
    })

    it('прочие ошибки — 503', async () => {
      send.mockRejectedValue(Object.assign(new Error('boom'), { name: 'InternalError' }))

      await expect(service.getObject('files/7/key.png')).rejects.toBeInstanceOf(UpstreamUnavailableError)
    })
  })

  describe('deleteObject', () => {
    it('удаляет объект идемпотентно (отсутствие не ошибка)', async () => {
      send.mockResolvedValue({})
      await expect(service.deleteObject('files/7/key.png')).resolves.toBeUndefined()

      send.mockRejectedValue(Object.assign(new Error('not found'), { name: 'NotFound' }))
      await expect(service.deleteObject('files/7/key.png')).resolves.toBeUndefined()
    })

    it('сбой S3 — 503', async () => {
      send.mockRejectedValue(Object.assign(new Error('boom'), { name: 'InternalError' }))

      await expect(service.deleteObject('files/7/key.png')).rejects.toBeInstanceOf(UpstreamUnavailableError)
    })
  })

  describe('presignGet', () => {
    beforeEach(() => {
      service = createService()
    })

    it('подписывает ссылку локально (без запроса в S3) с TTL из конфига', async () => {
      const before = Date.now()
      const { url, expiresAt } = await service.presignGet('files/7/key.png')

      expect(url).toContain('http://localhost:9000/maxbot-files/files/7/key.png')
      expect(url).toContain('X-Amz-Signature=')
      expect(url).toContain('X-Amz-Expires=300')
      expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 300_000)
    })

    it('TTL можно переопределить, минимум — 1 секунда', async () => {
      const { url } = await service.presignGet('files/7/key.png', 0)

      expect(url).toContain('X-Amz-Expires=1')
    })
  })

  it('освобождает соединения при остановке приложения', () => {
    service.onModuleDestroy()

    expect(destroy).toHaveBeenCalledTimes(1)
  })
})
