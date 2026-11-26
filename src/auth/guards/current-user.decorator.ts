import { type ExecutionContext, createParamDecorator } from '@nestjs/common'
import type { Request } from 'express'
import type { AuthUser } from '../refresh-token.store'

export const AUTH_USER_KEY = 'authUser'

/**
 * Параметр-декоратор: достаёт аутентифицированного пользователя,
 * помещённого в request гвардом JwtAuthGuard.
 *
 * @example
 * ```ts
 * @Get('me')
 * me(@CurrentUser() user: AuthUser) { ... }
 * ```
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest<Request & { [AUTH_USER_KEY]?: AuthUser }>()
    return request[AUTH_USER_KEY] as AuthUser
  },
)
