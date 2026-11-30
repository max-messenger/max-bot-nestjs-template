import { UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { AuthService } from './auth.service'
import { RefreshTokenStore } from './refresh-token.store'
import type { TypedConfigService } from '../config/app.settings'

jest.mock('./init-data/init-data.validator', () => ({
  validateInitData: jest.fn(),
}))

import { validateInitData } from './init-data/init-data.validator'

const mockedValidateInitData = validateInitData as unknown as jest.Mock

describe('AuthService', () => {
  let service: AuthService
  const jwtMock = { signAsync: jest.fn(), verifyAsync: jest.fn() }
  const refreshStoreMock = { store: jest.fn(), consume: jest.fn(), delete: jest.fn() }
  const configMock = {
    get: jest.fn((path: string) => {
      if (path === 'app.bot.token') return 'bot-token'
      if (path === 'app.initDataMaxAgeSeconds') return 3600
      if (path === 'app.jwt.accessTokenTtl') return '15m'
      return '30d'
    }),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    service = new AuthService(
      jwtMock as unknown as JwtService,
      refreshStoreMock as unknown as RefreshTokenStore,
      configMock as unknown as TypedConfigService,
    )
  })

  const accessClaims = { user_id: 7, chat_id: 8, user_name: 'Вася', token_type: 'access' }
  const refreshClaims = { user_id: 7, chat_id: 8, user_name: 'Вася', token_type: 'refresh' }

  describe('login', () => {
    beforeEach(() => {
      mockedValidateInitData.mockReturnValue({
        user: { id: 7, first_name: 'Вася', username: null },
        chatId: 8,
        authDate: 1_700_000_000,
      })
      jwtMock.signAsync.mockImplementation((payload: Record<string, unknown>) =>
        Promise.resolve(payload.token_type === 'access' ? 'access-jwt' : 'refresh-jwt'),
      )
    })

    it('валидный init_data → JWT-пара + сохранение refresh в стор', async () => {
      const { tokens, user } = await service.login('init-data-string')

      expect(mockedValidateInitData).toHaveBeenCalledWith('init-data-string', 'bot-token', {
        maxAgeSeconds: 3600,
      })
      expect(user).toEqual({ userId: 7, chatId: 8, username: 'Вася', firstName: 'Вася', lastName: null })
      expect(tokens).toEqual({
        access_token: 'access-jwt',
        refresh_token: 'refresh-jwt',
        token_type: 'Bearer',
      })
      expect(refreshStoreMock.store).toHaveBeenCalledWith(7, 'refresh-jwt')
    })
  })

  describe('refresh (ротация)', () => {
    beforeEach(() => {
      jwtMock.signAsync.mockImplementation((payload: Record<string, unknown>) =>
        Promise.resolve(payload.token_type === 'access' ? 'new-access' : 'new-refresh'),
      )
    })

    it('валидный refresh, consume=true → новая пара перезаписывает старую', async () => {
      jwtMock.verifyAsync.mockResolvedValue(refreshClaims)
      refreshStoreMock.consume.mockResolvedValue(true)

      const tokens = await service.refresh('old-refresh')

      expect(tokens).toEqual({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        token_type: 'Bearer',
      })
      expect(refreshStoreMock.consume).toHaveBeenCalledWith(7, 'old-refresh')
      expect(refreshStoreMock.store).toHaveBeenCalledWith(7, 'new-refresh')
    })

    it('consume=false (ревокация/повторное использование) → 401', async () => {
      jwtMock.verifyAsync.mockResolvedValue(refreshClaims)
      refreshStoreMock.consume.mockResolvedValue(false)

      await expect(service.refresh('reused-refresh')).rejects.toThrow(UnauthorizedException)
      expect(refreshStoreMock.store).not.toHaveBeenCalled()
    })

    it('две ротации подряд дают разные refresh-токены (уникальный jti)', async () => {
      jwtMock.verifyAsync.mockResolvedValue(refreshClaims)
      refreshStoreMock.consume.mockResolvedValue(true)
      // Реальный signAsync кодирует payload в токен; здесь достаточно вернуть его как есть,
      // чтобы проверить уникальность claims между выпусками.
      jwtMock.signAsync.mockImplementation((payload: Record<string, unknown>) => Promise.resolve(JSON.stringify(payload)))

      const first = await service.refresh('refresh-1')
      const second = await service.refresh('refresh-2')

      const firstClaims = JSON.parse(first.refresh_token) as { jti?: string; token_type: string }
      const secondClaims = JSON.parse(second.refresh_token) as { jti?: string; token_type: string }

      expect(firstClaims.token_type).toBe('refresh')
      expect(firstClaims.jti).toEqual(expect.any(String))
      expect(secondClaims.jti).toEqual(expect.any(String))
      expect(firstClaims.jti).not.toBe(secondClaims.jti)
    })

    it('access вместо refresh → 401 (разделение типов токенов)', async () => {
      jwtMock.verifyAsync.mockResolvedValue(accessClaims)

      await expect(service.refresh('access-jwt')).rejects.toThrow(UnauthorizedException)
      expect(refreshStoreMock.consume).not.toHaveBeenCalled()
    })

    it('битая подпись/просроченный → 401', async () => {
      jwtMock.verifyAsync.mockRejectedValue(new Error('jwt expired'))

      await expect(service.refresh('garbage')).rejects.toThrow(UnauthorizedException)
    })
  })

  describe('logout', () => {
    it('удаляет refresh из стора по claims токена', async () => {
      jwtMock.verifyAsync.mockResolvedValue(refreshClaims)

      await service.logout('refresh-jwt')

      expect(refreshStoreMock.delete).toHaveBeenCalledWith(7)
    })
  })

  describe('verifyAccessToken', () => {
    it('access-токен проходит', async () => {
      jwtMock.verifyAsync.mockResolvedValue(accessClaims)

      const claims = await service.verifyAccessToken('access-jwt')

      // В старых токенах first_name нет — имя берётся из user_name.
      expect(claims).toEqual({
        userId: 7,
        chatId: 8,
        username: 'Вася',
        firstName: 'Вася',
        lastName: null,
      })
    })

    it('токены с first_name/last_name отдают их как есть', async () => {
      jwtMock.verifyAsync.mockResolvedValue({
        ...accessClaims,
        first_name: 'Василий',
        last_name: 'Петров',
      })

      const claims = await service.verifyAccessToken('new-access-jwt')

      expect(claims).toEqual({
        userId: 7,
        chatId: 8,
        username: 'Вася',
        firstName: 'Василий',
        lastName: 'Петров',
      })
    })

    it('refresh вместо access → 401', async () => {
      jwtMock.verifyAsync.mockResolvedValue(refreshClaims)

      await expect(service.verifyAccessToken('refresh-jwt')).rejects.toThrow(UnauthorizedException)
    })
  })
})
