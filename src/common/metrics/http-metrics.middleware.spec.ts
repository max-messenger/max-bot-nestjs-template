import { Controller, Get, NotFoundException, Param, type INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'
import request from 'supertest'
import { HttpMetrics } from './http-metrics'
import { resolveHttpRoute, UNMATCHED_ROUTE } from './http-metrics.middleware'
import { HttpMetricsModule } from './http-metrics.module'

describe('resolveHttpRoute', () => {
  it('склеивает префикс контроллера и шаблон маршрута', () => {
    const req = { baseUrl: '/v1/orders', route: { path: '/:id' } } as unknown as Request

    expect(resolveHttpRoute(req)).toBe('/v1/orders/:id')
  })

  it('корневой маршрут без хвоста даёт "/"', () => {
    const req = { baseUrl: '', route: { path: '/' } } as unknown as Request

    expect(resolveHttpRoute(req)).toBe('/')
  })

  it('запрос без матчинга маршрута попадает в unmatched', () => {
    const req = { baseUrl: '', route: undefined } as unknown as Request

    expect(resolveHttpRoute(req)).toBe(UNMATCHED_ROUTE)
  })

  it('слой middleware (wildcard) трактуется как unmatched', () => {
    const req = { baseUrl: '', route: { path: '/{*path}' } } as unknown as Request

    expect(resolveHttpRoute(req)).toBe(UNMATCHED_ROUTE)
  })

  it('реальный URL с id не попадает в label (кардинальность)', () => {
    const req = { baseUrl: '/v1/orders', route: { path: '/:id' } } as unknown as Request

    expect(resolveHttpRoute(req)).not.toContain('42')
  })
})

@Controller('v1/items')
class StubItemsController {
  @Get('boom')
  boom(): never {
    throw new NotFoundException('нет такого элемента')
  }

  @Get(':id')
  findOne(@Param('id') id: string): { id: string } {
    return { id }
  }
}

async function makeApp(httpDisabled = false): Promise<{ app: INestApplication; observe: jest.Mock }> {
  const observe = jest.fn()

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ app: { metrics: { httpDisabled } } })],
      }),
      HttpMetricsModule,
    ],
    controllers: [StubItemsController],
  })
    .overrideProvider(HttpMetrics)
    .useValue({ observe } as unknown as HttpMetrics)
    .compile()

  const app = moduleRef.createNestApplication()
  await app.init()

  return { app, observe }
}

describe('HttpMetricsMiddleware (интеграция)', () => {
  let app: INestApplication
  let observe: jest.Mock

  afterEach(async () => {
    await app.close()
  })

  it('успешный запрос учитывается по шаблону маршрута, а не по URL', async () => {
    ;({ app, observe } = await makeApp())

    await request(app.getHttpServer()).get('/v1/items/42').expect(200)

    expect(observe).toHaveBeenCalledWith('GET', '/v1/items/:id', 200, expect.any(Number))
  })

  it('ответ с ошибкой учитывается с фактическим статусом', async () => {
    ;({ app, observe } = await makeApp())

    await request(app.getHttpServer()).get('/v1/items/boom').expect(404)

    expect(observe).toHaveBeenCalledWith('GET', '/v1/items/boom', 404, expect.any(Number))
  })

  it('ненайденный маршрут попадает в общий label unmatched', async () => {
    ;({ app, observe } = await makeApp())

    await request(app.getHttpServer()).get('/v1/unknown/path').expect(404)

    expect(observe).toHaveBeenCalledWith('GET', UNMATCHED_ROUTE, 404, expect.any(Number))
  })

  it('HTTP_METRICS_DISABLED=true отключает сбор', async () => {
    ;({ app, observe } = await makeApp(true))

    await request(app.getHttpServer()).get('/v1/items/42').expect(200)

    expect(observe).not.toHaveBeenCalled()
  })
})
