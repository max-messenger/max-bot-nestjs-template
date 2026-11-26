import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { ConfigService } from '@nestjs/config'
import { JwtModule } from '@nestjs/jwt'
import type { TypedConfigService } from '../config/app.settings'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { JwtAuthGuard } from './guards/jwt-auth.guard'
import { RefreshTokenStore } from './refresh-token.store'

/**
 * Модуль аутентификации:
 * JWT-пара по подписанному init_data, refresh-токены в Redis,
 * глобальный JwtAuthGuard для всех маршрутов (кроме @Public()).
 */
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: TypedConfigService) => ({
        secret: config.get('app.jwt.secret', { infer: true }),
        signOptions: { issuer: 'max-bot-nestjs-template' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenStore, { provide: APP_GUARD, useClass: JwtAuthGuard }],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
