import { SetMetadata } from '@nestjs/common'

export const IS_PUBLIC_KEY = 'isPublic'

/**
 * Помечает маршрут как публичный (без JWT-аутентификации).
 * Глобальный JwtAuthGuard пропускает такие маршруты.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true)
