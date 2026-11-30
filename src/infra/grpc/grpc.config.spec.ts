import { existsSync } from 'node:fs'
import { Transport } from '@nestjs/microservices'
import {
  buildGrpcServerOptions,
  HEALTH_PROTO_PATH,
  HEALTH_PROTO_PACKAGE,
  parseGrpcClientTargets,
} from './grpc.config'

/**
 * Конфигурация gRPC: сервер поднимается только при заданном GRPC_ADDR,
 * а GRPC_CLIENTS с опечаткой падает на старте, а не на первом вызове.
 */
describe('buildGrpcServerOptions', () => {
  it('пустой адрес — сервер выключен (чистый HTTP API)', () => {
    expect(buildGrpcServerOptions({ addr: '', gracePeriodMs: 5_000 })).toBeUndefined()
    expect(buildGrpcServerOptions({ addr: '   ', gracePeriodMs: 5_000 })).toBeUndefined()
  })

  it('заданный адрес — gRPC-транспорт с health.proto и graceful shutdown', () => {
    const options = buildGrpcServerOptions({ addr: '0.0.0.0:9000', gracePeriodMs: 5_000 })

    expect(options?.transport).toBe(Transport.GRPC)
    expect(options?.options).toMatchObject({
      url: '0.0.0.0:9000',
      package: [HEALTH_PROTO_PACKAGE],
      protoPath: [HEALTH_PROTO_PATH],
      gracefulShutdown: true,
      gracePeriod: 5_000,
    })
  })

  it('health.proto существует рядом с исходниками', () => {
    expect(existsSync(HEALTH_PROTO_PATH)).toBe(true)
  })
})

describe('parseGrpcClientTargets', () => {
  it('пустое значение — клиентов нет', () => {
    expect(parseGrpcClientTargets(undefined)).toEqual({})
    expect(parseGrpcClientTargets('')).toEqual({})
  })

  it('разбирает список name=host:port', () => {
    expect(parseGrpcClientTargets('orders=orders-api:9000, payments=payments-api:9000')).toEqual({
      orders: 'orders-api:9000',
      payments: 'payments-api:9000',
    })
  })

  it('запись без адреса — ошибка старта', () => {
    expect(() => parseGrpcClientTargets('orders')).toThrow(/name=host:port/)
    expect(() => parseGrpcClientTargets('=orders-api:9000')).toThrow(/name=host:port/)
  })

  it('адрес без порта или с портом не того вида — ошибка старта', () => {
    expect(() => parseGrpcClientTargets('orders=orders-api')).toThrow(/ожидается host:port/)
    expect(() => parseGrpcClientTargets('orders=orders-api:port')).toThrow(/ожидается host:port/)
    expect(() => parseGrpcClientTargets('orders=orders-api:999999')).toThrow(/ожидается host:port/)
  })

  it('повторяющееся имя клиента — ошибка старта', () => {
    expect(() => parseGrpcClientTargets('orders=a:1,orders=b:2')).toThrow(/задано дважды/)
  })
})
