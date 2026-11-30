import { ApiProperty } from '@nestjs/swagger'

/**
 * Пара токенов, отдаваемая клиенту.
 *
 * Класс-проекция интерфейса TokenPair из refresh-token.store.ts: контракт
 * остаётся интерфейсом, а класс нужен, чтобы @nestjs/swagger выводил схему.
 */
export class TokenPairDto {
  @ApiProperty({ example: 'eyJhbGciOi...' })
  access_token!: string

  @ApiProperty({ example: 'd8f1c2...' })
  refresh_token!: string

  @ApiProperty({ example: 'Bearer', enum: ['Bearer'] })
  token_type!: string
}

/**
 * Пользователь, закодированный в JWT-claims.
 * Класс-проекция интерфейса AuthUser (см. TokenPairDto).
 */
export class AuthUserDto {
  @ApiProperty({ example: 999_000_001 })
  userId!: number

  @ApiProperty({ example: 2001, type: Number, nullable: true, description: 'chat_id пользователя, если известен' })
  chatId!: number | null

  @ApiProperty({ example: 'test-user', type: String, description: 'Legacy-алиас имени (first_name)' })
  username!: string

  @ApiProperty({ example: 'Тест', type: String })
  firstName!: string

  @ApiProperty({ example: 'Пользователь', type: String, nullable: true })
  lastName!: string | null
}

/** Ответ POST /v1/auth/login. */
export class LoginResponseDto {
  @ApiProperty({ type: TokenPairDto })
  data!: TokenPairDto

  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto
}

/** Ответ POST /v1/auth/refresh. */
export class RefreshResponseDto {
  @ApiProperty({ type: TokenPairDto })
  data!: TokenPairDto
}

/** Ответ GET /v1/auth/me. */
export class MeResponseDto {
  @ApiProperty({ type: AuthUserDto })
  data!: AuthUserDto
}
