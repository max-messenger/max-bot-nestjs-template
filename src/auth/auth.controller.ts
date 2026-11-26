import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, UnauthorizedException } from '@nestjs/common'
import { AuthService } from './auth.service'
import { type AuthUser, type TokenPair } from './refresh-token.store'
import { LoginDto } from './dto/login.dto'
import { CurrentUser } from './guards/current-user.decorator'
import { Public } from './guards/public.decorator'
import { extractBearerToken } from './guards/jwt-auth.guard'

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /** Обмен init_data на JWT-пару. */
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto): Promise<{ data: TokenPair; user: AuthUser }> {
    const { tokens, user } = await this.authService.login(dto.init_data)
    return { data: tokens, user }
  }

  /**
   * Ротация JWT-пары по refresh-токену.
   * Refresh-токен передаётся в `Authorization: Bearer <refresh_token>`
   * и одноразовый: после ротации предыдущий становится невалидным.
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Headers('authorization') authorization?: string): Promise<{ data: TokenPair }> {
    const refreshToken = extractBearerToken(authorization)

    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token')
    }

    return { data: await this.authService.refresh(refreshToken) }
  }

  /**
   * Деавторизация: удаляет refresh-токен из Redis.
   * Access-токен остаётся валидным до истечения своего TTL.
   */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Headers('authorization') authorization?: string): Promise<void> {
    const refreshToken = extractBearerToken(authorization)

    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token')
    }

    await this.authService.logout(refreshToken)
  }

  /** Информация о текущем пользователе из access-токена */
  @Get('me')
  me(@CurrentUser() user: AuthUser): { data: AuthUser } {
    return { data: user }
  }
}
