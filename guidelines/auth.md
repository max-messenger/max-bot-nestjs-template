# Авторизация

Схема: мини-приложение MAX получает `init_data`, обменивает его на пару JWT,
дальше ходит с `Authorization: Bearer <access_token>`.

## Поток

```text
Клиент MAX ──init_data──► POST /v1/auth/login ──► { access_token, refresh_token, user }
Клиент     ──Bearer access──► /v1/* (JwtAuthGuard)
Клиент     ──Bearer refresh─► POST /v1/auth/refresh ──► новая пара (refresh одноразовый)
Клиент     ──Bearer refresh─► POST /v1/auth/logout  ──► refresh удалён из Redis
```

## Проверка init_data

`src/auth/init-data/init-data.validator.ts`:

```text
secretKey = HMAC_SHA256(key = "WebAppData", data = BOT_TOKEN)
hash      = HMAC_SHA256(key = secretKey, data = "k1=v1\nk2=v2..." по сортировке ключей)
```

- Сравнение подписи — `timingSafeEqual`, длины буферов проверяются заранее.
- `auth_date` ограничен `INIT_DATA_MAX_AGE_SECONDS` (по умолчанию 3600),
  допускается рассинхрон часов в будущее до 5 минут.
- `user` парсится из JSON; `user.id` обязателен. `chat.id` — опционален.
- Любая проблема → `InvalidInitDataError` (наследник `InvalidInputError`) → 400.

**Подпись привязана к `BOT_TOKEN`**: при смене токена старые `init_data`
перестают проходить проверку.

## JWT

- `AuthService.login` создаёт пару: access (`ACCESS_TOKEN_TTL`, 15m) и refresh
  (`REFRESH_TOKEN_TTL`, 30d). Claims: `user_id`, `chat_id`, `user_name`,
  `first_name`, `last_name`, `token_type`.
- `token_type` (`access` / `refresh`) проверяется при верификации — refresh
  нельзя использовать как access и наоборот.
- `issuer` задаётся в `JwtModule.registerAsync` (`max-bot-nestjs-template`).
- Секрет — `JWT_SECRET` (минимум 8 символов по Joi-схеме; для прода — длинная
  случайная строка).

## Refresh-токены

`RefreshTokenStore` хранит один refresh на пользователя в Redis:

- ключ `auth:refresh:<userId>` (с учётом `REDIS_KEY_PREFIX`);
- TTL = `REFRESH_TOKEN_TTL`;
- `consume` использует `GETDEL`: токен одноразовый, повторная ротация с тем же
  refresh вернёт 401;
- `logout` удаляет ключ; access-токен остаётся валидным до истечения TTL.

## Guard и публичные маршруты

- `JwtAuthGuard` зарегистрирован глобально (`APP_GUARD` в `AuthModule`).
- Публичные маршруты помечаются `@Public()` (`/v1/auth/login|refresh|logout`;
  служебные `/healthz`, `/metrics`, `/info` живут на отдельном порту без guard).
- Аутентифицированный пользователь доступен через `@CurrentUser()`:

```ts
@Get('me')
me(@CurrentUser() user: AuthUser) { ... }
```

- Новый приватный контроллер ничего дополнительно подключать не должен;
  новый публичный маршрут обязан иметь `@Public()`.

## Границы

- `username` = `first_name` (исторический контракт ответа login/me).
  Для реального username из MAX добавьте claim и поле в `AuthUser`.
- `init_data` нельзя логировать: это подписанные данные пользователя.
- Не ослабляйте проверку `auth_date` и не отключайте проверку секрета webhook
  в продакшене.
