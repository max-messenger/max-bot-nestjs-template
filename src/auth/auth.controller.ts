import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, UnauthorizedException } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags, ApiBearerAuth, ApiNoContentResponse } from '@nestjs/swagger'
import { ApiErrorResponses } from '../common/dto/error-response.dto'
import { AuthService } from './auth.service'
import { type AuthUser, type TokenPair } from './refresh-token.store'
import { LoginResponseDto, MeResponseDto, RefreshResponseDto } from './dto/auth-responses.dto'
import { LoginDto } from './dto/login.dto'
import { CurrentUser } from './guards/current-user.decorator'
import { Public } from './guards/public.decorator'
import { extractBearerToken } from './guards/jwt-auth.guard'

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /** Обмен init_data на JWT-пару. */
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Обмен init_data мини-аппа на JWT-пару' })
  @ApiOkResponse({ type: LoginResponseDto, description: 'Токены и пользователь' })
  @ApiErrorResponses(HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED)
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
  @ApiOperation({
    summary: 'Ротация JWT-пары',
    description: 'Refresh-токен передаётся в `Authorization: Bearer <refresh_token>` и одноразовый.',
  })
  @ApiOkResponse({ type: RefreshResponseDto, description: 'Новая пара токенов' })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED)
  async refresh(@Headers('authorization') authorization?: string): Promise<{ data: TokenPair }> {
    const refreshToken = extractBearerToken(authorization)

    if (!refreshToken) {
      throw new UnauthorizedException('Передайте refresh-токен')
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
  @ApiOperation({ summary: 'Деавторизация (удаляет refresh-токен)' })
  @ApiNoContentResponse({ description: 'Refresh-токен удалён' })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED)
  async logout(@Headers('authorization') authorization?: string): Promise<void> {
    const refreshToken = extractBearerToken(authorization)

    if (!refreshToken) {
      throw new UnauthorizedException('Передайте refresh-токен')
    }

    await this.authService.logout(refreshToken)
  }

  /** Информация о текущем пользователе из access-токена */
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Текущий пользователь (из access-токена)' })
  @ApiOkResponse({ type: MeResponseDto, description: 'Пользователь из JWT-claims' })
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED)
  me(@CurrentUser() user: AuthUser): { data: AuthUser } {
    return { data: user }
  }
}
