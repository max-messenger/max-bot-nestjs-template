import type { TelemetryConfig } from './telemetry.config'
import { resolveTelemetryConfig, resolveSamplerArg } from './telemetry.config'

describe('resolveTelemetryConfig', () => {
  it('по умолчанию трассировка выключена и не требует коллектора', () => {
    // Arrange / Act
    const config = resolveTelemetryConfig({})

    // Assert
    expect(config.enabled).toBe(false)
    expect(config.endpoint).toBe('http://localhost:4317')
    expect(config.samplerArg).toBe(0.1)
    expect(config.serviceName).toBe('max-bot-nestjs-template')
    expect(config.serviceVersion).toBe('dev')
  })

  it.each([
    ['true', true],
    ['1', true],
    ['false', false],
    ['0', false],
    ['yes', false],
    [undefined, false],
  ])('OTEL_ENABLED=%s → enabled=%s', (value, expected) => {
    // Arrange
    const env = { OTEL_ENABLED: value }

    // Act
    const config = resolveTelemetryConfig(env)

    // Assert
    expect(config.enabled).toBe(expected)
  })

  it('берёт endpoint, имя сервиса и версию из окружения, обрезая пробелы', () => {
    // Arrange
    const env = {
      OTEL_EXPORTER_OTLP_ENDPOINT: ' http://tempo:4317 ',
      OTEL_SERVICE_NAME: ' my-service ',
      APP_VERSION: '1.2.3',
    }

    // Act
    const config = resolveTelemetryConfig(env)

    // Assert
    expect(config.endpoint).toBe('http://tempo:4317')
    expect(config.serviceName).toBe('my-service')
    expect(config.serviceVersion).toBe('1.2.3')
  })

  it('нечисловые и пустые значения sampler arg заменяет дефолтом', () => {
    // Arrange
    const env = {
      OTEL_TRACES_SAMPLER_ARG: '',
    }

    // Act
    const config = resolveTelemetryConfig(env)

    // Assert
    expect(config.samplerArg).toBe(0.1)
  })

  it('ограничивает долю сэмплирования диапазоном 0..1', () => {
    // Arrange / Act / Assert
    expect(resolveSamplerArg('0')).toBe(0)
    expect(resolveSamplerArg('0.25')).toBe(0.25)
    expect(resolveSamplerArg('1')).toBe(1)
    expect(resolveSamplerArg('2')).toBe(1)
    expect(resolveSamplerArg('-0.5')).toBe(0.1)
    expect(resolveSamplerArg('abc')).toBe(0.1)
  })

  it('возвращает полный набор полей конфигурации', () => {
    // Arrange
    const expected: TelemetryConfig = {
      enabled: true,
      endpoint: 'http://collector:4317',
      samplerArg: 0.5,
      serviceName: 'svc',
      serviceVersion: '9.9.9',
    }

    // Act
    const config = resolveTelemetryConfig({
      OTEL_ENABLED: 'true',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4317',
      OTEL_TRACES_SAMPLER_ARG: '0.5',
      OTEL_SERVICE_NAME: 'svc',
      APP_VERSION: '9.9.9',
    })

    // Assert
    expect(config).toEqual(expected)
  })
})
