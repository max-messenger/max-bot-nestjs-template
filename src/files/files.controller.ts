import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseIntPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger'
import type { Response } from 'express'
import { CurrentUser } from '../auth/guards/current-user.decorator'
import type { AuthUser } from '../auth/refresh-token.store'
import { ApiErrorResponses } from '../common/dto/error-response.dto'
import type { PaginatedResult } from '../common/pagination/pagination'
import {
  FileDto,
  PaginatedFileDto,
  PresignedUrlDto,
  type UploadedFile as UploadedFilePayload,
  ListFilesDto,
} from './dto/file.dto'
import { FilesService } from './files.service'
import { contentDisposition } from './files.utils'

/**
 * REST API файлов (метаданные в Postgres, содержимое в S3):
 *
 *   POST   /v1/files/upload   — загрузка (multipart, поле `file`)
 *   POST   /v1/files/list     — страница списка файлов пользователя
 *   GET    /v1/files/:id      — скачивание потоком
 *   GET    /v1/files/:id/url  — временная ссылка на скачивание
 *   DELETE /v1/files/:id      — удаление
 *
 * Все маршруты под глобальным JwtAuthGuard; владелец файла — user_id из токена.
 */
@ApiTags('files')
@ApiBearerAuth()
@Controller('v1/files')
export class FilesController {
  private readonly logger = new Logger(FilesController.name)

  constructor(private readonly filesService: FilesService) {}

  /** Лимит размера проверяет multer (413), MIME и пустой файл — сервис. */
  @Post('upload')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Загрузка файла (multipart, поле `file`)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary', description: 'Содержимое файла' } },
    },
  })
  @ApiOkResponse({ type: FileDto, description: 'Метаданные загруженного файла' })
  // Недопустимый MIME — бизнес-валидация сервиса (InvalidInputError → 400),
  // поэтому 415 в контракте не заявляем: см. docs/api.md, раздел «Ошибки».
  @ApiErrorResponses(HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED, HttpStatus.PAYLOAD_TOO_LARGE)
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedFilePayload | undefined,
  ): Promise<FileDto> {
    return this.filesService.upload(user.userId, file)
  }

  @Post('list')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Страница списка файлов' })
  @ApiOkResponse({ type: PaginatedFileDto, description: 'Страница списка файлов пользователя' })
  @ApiErrorResponses(HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED)
  list(@CurrentUser() user: AuthUser, @Body() dto: ListFilesDto): Promise<PaginatedResult<FileDto>> {
    return this.filesService.list(user.userId, dto.page ?? 1)
  }

  /** Временная presigned-ссылка: клиент скачивает из S3 напрямую, минуя приложение. */
  @Get(':id/url')
  @ApiOperation({ summary: 'Временная presigned-ссылка на скачивание' })
  @ApiParam({ name: 'id', example: 7, description: 'Идентификатор файла' })
  @ApiOkResponse({ type: PresignedUrlDto, description: 'Ссылка и момент истечения' })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
  presign(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number): Promise<PresignedUrlDto> {
    return this.filesService.presign(user.userId, id)
  }

  /**
   * Скачивание потоком: файл не читается в память целиком.
   * `X-Content-Type-Options: nosniff` — браузер не должен угадывать тип.
   */
  @Get(':id')
  @ApiOperation({ summary: 'Скачивание файла потоком' })
  @ApiParam({ name: 'id', example: 7, description: 'Идентификатор файла' })
  @ApiOkResponse({
    schema: { type: 'string', format: 'binary' },
    description: 'Содержимое файла (Content-Disposition с исходным именем)',
  })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { file, object } = await this.filesService.download(user.userId, id)

    response.set({
      'Content-Type': object.contentType,
      'Content-Disposition': contentDisposition(file.fileName),
      'X-Content-Type-Options': 'nosniff',
    })

    if (object.contentLength !== undefined) {
      response.set('Content-Length', String(object.contentLength))
    }

    return new StreamableFile(object.body)
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удаление файла (S3 + метаданные)' })
  @ApiParam({ name: 'id', example: 7, description: 'Идентификатор файла' })
  @ApiNoContentResponse({ description: 'Файл удалён' })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
  async delete(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.filesService.delete(user.userId, id)
    this.logger.log(`Удаление файла через API: userId=${user.userId}, fileId=${id}`)
  }
}
