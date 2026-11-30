import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { MulterModule } from '@nestjs/platform-express'
import type { AppSettings } from '../config/app.settings'
import { FilesController } from './files.controller'
import { FilesRepository } from './files.repository'
import { FilesService } from './files.service'

/**
 * Модуль файлов: загрузка/скачивание через S3 + метаданные в Postgres.
 *
 * Лимит размера задаётся здесь же (multer), чтобы тело запроса больше лимита
 * отсекалось до чтения в память (ответ 413), а не после.
 */
@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const settings = config.getOrThrow<AppSettings>('app')

        return {
          // Имена файлов в multipart приходят в UTF-8, а busboy по умолчанию
          // декодирует параметры заголовка как latin1 — без этой опции
          // «отчёт.txt» превращается в кракозябры.
          defParamCharset: 'utf8',
          limits: {
            fileSize: settings.s3.maxFileSizeMb * 1024 * 1024,
            files: 1,
            fields: 4,
          },
        }
      },
    }),
  ],
  controllers: [FilesController],
  providers: [FilesService, FilesRepository],
  exports: [FilesService],
})
export class FilesModule {}
