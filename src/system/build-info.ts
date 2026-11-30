import type { BuildInfo } from '../config/app.settings'

/**
 * Токен для передачи метаданных сборки в системный контур.
 *
 * SystemModule поднимается отдельным Nest-контекстом и не импортирует
 * ConfigModule: значения приходят из основного контекста как готовый объект.
 */
export const BUILD_INFO = Symbol('BUILD_INFO')

export type { BuildInfo }
