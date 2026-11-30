import { randomUUID } from 'node:crypto'
import { FILES_KEY_PREFIX } from './files.constants'

/**
 * Расширение из имени файла: только буквы/цифры, не длиннее 10 символов.
 * Остальное (`../`, `.tar.gz`, пробелы) в ключ не попадает.
 */
export function safeExtension(originalName: string): string {
  const match = /\.([a-zA-Z0-9]{1,10})$/.exec(originalName.trim())

  return match ? `.${match[1].toLowerCase()}` : ''
}

/**
 * Ключ объекта в бакете: `files/<userId>/<uuid><ext>`.
 * UUID исключает коллизии и перебор чужих файлов по имени.
 */
export function buildObjectKey(userId: number, originalName: string): string {
  return `${FILES_KEY_PREFIX}/${userId}/${randomUUID()}${safeExtension(originalName)}`
}

/**
 * Имя файла для ответа: без управляющих символов, кавычек и обратных слэшей
 * (иначе можно «сломать» заголовок Content-Disposition).
 */
export function sanitizeFileName(name: string): string {
  const cleaned = [...name]
    .filter((char) => char >= ' ' && char !== '\u007f' && char !== '"' && char !== '\\')
    .join('')
    .trim()

  return cleaned === '' ? 'file' : cleaned.slice(0, 255)
}

/**
 * Content-Disposition для скачивания: `filename` — ASCII-версия для старых
 * клиентов, `filename*` — корректное UTF-8 имя (RFC 5987).
 */
export function contentDisposition(fileName: string): string {
  const safe = sanitizeFileName(fileName)
  const ascii = [...safe].map((char) => (char >= ' ' && char <= '~' ? char : '_')).join('')

  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`
}
