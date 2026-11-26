import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { appSettings } from './app.settings'
import { envValidationSchema } from './env.validation'

/**
 * Глобальный модуль конфигурации: env-валидация (Joi) + типизированная секция `app`.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // В контейнере конфиг может монтироваться в /etc/configs/config.env;
      // локально используется .env. Берётся первый существующий файл из списка,
      // реальные переменные process.env контейнера приоритетнее в любом случае.
      envFilePath: ['/etc/configs/config.env', '.env'],
      validationSchema: envValidationSchema,
      load: [appSettings],
    }),
  ],
})
export class AppConfigModule {}
