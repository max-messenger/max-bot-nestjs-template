import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { AuthService } from '../auth.service'
import type { AuthUser } from '../refresh-token.store'
import { IS_PUBLIC_KEY } from './public.decorator'
import { AUTH_USER_KEY } from './current-user.decorator'

/**
 * Глобальный guard JWT-аутентификации:
 * достаёт Bearer access-токен, валидирует его и кладёт AuthUser в request.
 * Маршруты с @Public() пропускаются без проверки.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])

    if (isPublic) {
      return true
    }

    const request = context.switchToHttp().getRequest<Request>()
    const token = extractBearerToken(request.headers.authorization)

    if (!token) {
      throw new UnauthorizedException('Передайте токен в заголовке Authorization')
    }

    const claims = await this.authService.verifyAccessToken(token)

    ;(request as Request & { [AUTH_USER_KEY]?: AuthUser })[AUTH_USER_KEY] = {
      userId: claims.userId,
      chatId: claims.chatId,
      username: claims.username,
      firstName: claims.firstName,
      lastName: claims.lastName,
    }

    return true
  }
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) {
    return null
  }

  const [scheme, token] = header.split(' ')

  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null
  }

  return token
}
