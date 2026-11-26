#!/usr/bin/env bash
# Генерация нового сервиса из шаблона MAX Bot + REST API (NestJS).
#
# Использование:
#   ./create.sh <service-name>                 # шаблон с примером домена
#   ./create.sh <service-name> --strip-example # без примера todo
#
# Скрипт только копирует файлы и печатает подсказки: git-команды не выполняются.

set -euo pipefail

usage() {
  cat <<'USAGE'
Использование: ./create.sh <service-name> [--strip-example]

  <service-name>     имя нового сервиса в kebab-case (например, my-bot)
  --strip-example    удалить демонстрационный домен todo
  -h, --help         показать эту справку

Требования: rsync, perl; для чистки package.json — node.

После генерации скрипт печатает дальнейшие шаги. Git-команды не выполняются.
USAGE
}

STRIP_EXAMPLE=0
SERVICE_NAME=""

for arg in "$@"; do
  case "$arg" in
    --strip-example)
      STRIP_EXAMPLE=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Ошибка: неизвестный флаг $arg" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [ -n "$SERVICE_NAME" ]; then
        echo "Ошибка: ожидается одно имя сервиса (лишнее: $arg)" >&2
        exit 1
      fi
      SERVICE_NAME="$arg"
      ;;
  esac
done

if [ -z "$SERVICE_NAME" ]; then
  usage >&2
  exit 1
fi

if ! printf '%s' "$SERVICE_NAME" | grep -Eq '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'; then
  echo "Ошибка: имя '$SERVICE_NAME' должно быть в kebab-case:" >&2
  echo "  строчные латинские буквы, цифры и дефисы, начинается с буквы" >&2
  exit 1
fi

case "$SERVICE_NAME" in
  max-bot-nestjs-template|maxbot|app|src|test|dist|docs|config|guidelines|node_modules)
    echo "Ошибка: имя '$SERVICE_NAME' зарезервировано" >&2
    exit 1
    ;;
esac

TEMPLATE_NAME="max-bot-nestjs-template"
COMPACT_NAME="${SERVICE_NAME//-/}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/$SERVICE_NAME"

if [ -e "$DEST_DIR" ]; then
  echo "Ошибка: каталог $DEST_DIR уже существует" >&2
  exit 1
fi

echo "Шаблон:  $SCRIPT_DIR"
echo "Сервис:  $SERVICE_NAME (компактно: $COMPACT_NAME)"
echo "Каталог: $DEST_DIR"
echo

command -v rsync >/dev/null 2>&1 || { echo "Ошибка: нужен rsync" >&2; exit 1; }
command -v perl >/dev/null 2>&1 || { echo "Ошибка: нужен perl" >&2; exit 1; }

echo "Копирование файлов..."
mkdir -p "$DEST_DIR"
rsync -a \
  --exclude='.git/' \
  --exclude='node_modules/' \
  --exclude='dist/' \
  --exclude='coverage/' \
  --exclude='src/generated/' \
  --include='.env.example' \
  --exclude='.env' \
  --exclude='.env.*' \
  --exclude='*.tsbuildinfo' \
  --exclude='*.log' \
  --exclude='.DS_Store' \
  --exclude='.idea/' \
  --exclude='.vscode/' \
  --exclude='.claude/' \
  --exclude='.zed/' \
  --exclude='.run/' \
  --exclude='*.code-workspace' \
  --exclude='dev/' \
  "$SCRIPT_DIR/" "$DEST_DIR/"

cd "$DEST_DIR"

if [ "$STRIP_EXAMPLE" -eq 1 ]; then
  echo "Удаление демонстрационного домена todo..."

  rm -rf src/todo
  rm -rf src/bot/state
  rm -f src/bot/keyboards.ts
  rm -f src/bot/handlers/deps.ts
  rm -f src/bot/handlers/todo-list.helper.ts
  rm -f src/bot/handlers/todo-list.helper.spec.ts
  rm -f src/bot/handlers/add-command.spec.ts
  rm -f src/bot/handlers/add.handler.ts
  rm -f src/bot/handlers/list.handler.ts
  rm -f src/bot/handlers/toggle.handler.ts
  rm -f src/bot/handlers/delete.handler.ts
  rm -f src/bot/handlers/page.handler.ts
  rm -f src/bot/handlers/fsm-add-state.handler.ts

  cat > src/app.module.ts <<'APP_MODULE_EOF'
import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { AppConfigModule } from './config/config.module'
import { LoggerModule } from './logger/logger.module'
import { InfraModule } from './infra/infra.module'
import { AuthModule } from './auth/auth.module'
import { BotModule } from './bot/bot.module'
import { HealthModule } from './health/health.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { RateLimitModule } from './common/rate-limit/rate-limit.module'

/**
 * Корневой модуль приложения: REST API /v1/* + MAX-бот.
 *
 * Exception-фильтр регистрируется через APP_FILTER, а не в main.ts,
 * чтобы единый формат ошибок применялся в любом окружении (вкл. e2e-тесты).
 */
@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    InfraModule,
    RateLimitModule,
    AuthModule,
    BotModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
APP_MODULE_EOF

  cat > src/bot/bot.module.ts <<'BOT_MODULE_EOF'
import { Module, type FactoryProvider } from '@nestjs/common'
import { BotMetrics } from './bot-metrics'
import { BotService } from './bot.service'
import { BOT_HANDLER_CLASSES } from './handlers'
import { BOT_HANDLERS, type Handler } from './handlers/types'

const handlersProvider: FactoryProvider = {
  provide: BOT_HANDLERS,
  useFactory: (...handlers: Handler[]) => handlers,
  inject: BOT_HANDLER_CLASSES,
}

/**
 * Модуль бота MAX: хендлеры и жизненный цикл Bot.
 */
@Module({
  providers: [BotMetrics, ...BOT_HANDLER_CLASSES, handlersProvider, BotService],
  exports: [BotService],
})
export class BotModule {}
BOT_MODULE_EOF

  cat > src/bot/handlers/index.ts <<'HANDLERS_INDEX_EOF'
import { StartHandler } from './start.handler'
import { HelpHandler } from './help.handler'
import { PingHandler } from './ping.handler'

/**
 * Порядок регистрации важен: обработчики, перехватывающие обычные сообщения
 * (FSM), должны идти до командных.
 */
export const BOT_HANDLER_CLASSES = [StartHandler, HelpHandler, PingHandler]
HANDLERS_INDEX_EOF

  cat > src/bot/handlers/start.handler.ts <<'START_HANDLER_EOF'
import { Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import type { Handler } from './types'

const START_MESSAGE = [
  '👋 Привет! Я MAX-бот этого сервиса.',
  '',
  'Команды:',
  '• /help — справка',
  '• /ping — проверка связи',
].join('\n')

/** Приветствие при старте бота пользователем (/start и кнопка «Начать»). */
@Injectable()
export class StartHandler implements Handler {
  private readonly logger = new Logger(StartHandler.name)

  register(bot: Bot): void {
    bot.command('start', async (ctx) => {
      await ctx.reply(START_MESSAGE)
    })

    bot.on('bot_started', async (ctx) => {
      await ctx.reply(START_MESSAGE)
    })

    this.logger.log('StartHandler зарегистрирован')
  }
}
START_HANDLER_EOF

  cat > src/bot/handlers/help.handler.ts <<'HELP_HANDLER_EOF'
import { Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import type { Handler } from './types'

const HELP_MESSAGE = [
  '🤖 Справка',
  '',
  'Команды:',
  '• /ping — проверка связи',
  '• /help — эта справка',
  '',
  'Добавьте свои команды в src/bot/handlers и зарегистрируйте их',
  'в BOT_HANDLER_CLASSES и BOT_COMMANDS.',
].join('\n')

/** Справка (/help). */
@Injectable()
export class HelpHandler implements Handler {
  private readonly logger = new Logger(HelpHandler.name)

  register(bot: Bot): void {
    bot.command('help', async (ctx) => {
      await ctx.reply(HELP_MESSAGE)
    })

    this.logger.log('HelpHandler зарегистрирован')
  }
}
HELP_HANDLER_EOF

  # Меню команд бота: убираем команды примера (perl -ni не портит файл,
  # если строк для удаления не осталось).
  if [ -f src/bot/bot.service.ts ]; then
    perl -ni -e "print unless /name: 'list', description:|name: 'add', description:/" src/bot/bot.service.ts
  fi

  cat > test/app.e2e-spec.ts <<'E2E_SPEC_EOF'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { BotService } from '../src/bot/bot.service'

/**
 * E2E-смоук приложения.
 *
 * Требует поднятой dev-инфраструктуры (make dev_env_up) и применённых миграций:
 * /healthz пингует Postgres и Redis. BotService подменён стабом,
 * чтобы тест не ходил в Bot API (setMyCommands / polling).
 */
describe('App (e2e)', () => {
  let app: INestApplication

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(BotService)
      .useValue({
        // main.ts вешает этот middleware — в тестах просто пропускаем запрос дальше
        webhookMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
      })
      .compile()

    app = moduleRef.createNestApplication()
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  it('GET /healthz → 200, Postgres и Redis живы', async () => {
    const response = await request(app.getHttpServer()).get('/healthz').expect(200)

    expect(response.body).toMatchObject({
      status: 'ok',
      info: expect.objectContaining({
        database: expect.anything(),
        redis: expect.anything(),
      }),
    })
  })

  it('GET /metrics → 200, Prometheus-формат', async () => {
    const response = await request(app.getHttpServer()).get('/metrics').expect(200)

    expect(response.text).toContain('process_')
  })

  it('GET /v1/auth/me без токена → 401 c единым форматом ошибки', async () => {
    const response = await request(app.getHttpServer()).get('/v1/auth/me').expect(401)

    expect(response.body).toEqual({
      error: expect.objectContaining({
        code: expect.any(String),
        message: expect.any(String),
        path: '/v1/auth/me',
        timestamp: expect.any(String),
      }),
    })
  })
})
E2E_SPEC_EOF

  echo "Пример удалён."
fi

# Разделы, нужные только репозиторию шаблона (template:start/template:end),
# и — при --strip-example — блоки example:start/example:end.
for doc in README.md AGENTS.md guidelines/*.md docs/*.md; do
  [ -f "$doc" ] || continue
  perl -0pi -e 's/^<!-- template:start -->\n.*?^<!-- template:end -->\n//gms' "$doc"
  if [ "$STRIP_EXAMPLE" -eq 1 ]; then
    perl -0pi -e 's/^<!-- example:start -->\n.*?^<!-- example:end -->\n//gms' "$doc"
  fi
  # После удаления блоков не должно оставаться трёх и более пустых строк.
  perl -0pi -e 's/\n{3,}/\n\n/g' "$doc"
done

# Генератор нужен только репозиторию шаблона.
rm -f create.sh

echo
echo "Переименование '$TEMPLATE_NAME' → '$SERVICE_NAME', 'maxbot' → '$COMPACT_NAME'..."

find . -type f \
  -not -path './node_modules/*' \
  -not -path './.git/*' \
  -not -path './dist/*' \
  -not -path './coverage/*' \
  -not -path './src/generated/*' \
  -not -path './create.sh' \
  -size -2M -print0 |
while IFS= read -r -d '' file; do
  if grep -Iq . "$file" 2>/dev/null && grep -qE 'max-bot-nestjs-template|maxbot' "$file" 2>/dev/null; then
    perl -pi -e "s/\\Q${TEMPLATE_NAME}\\E/${SERVICE_NAME}/g; s/\\Qmaxbot\\E/${COMPACT_NAME}/g" "$file"
  fi
done

# Файлы, нужные только репозиторию шаблона.
rm -f .github/CODEOWNERS

# Ссылки на репозиторий шаблона в package.json указывали бы на чужой проект.
if command -v node >/dev/null 2>&1; then
  node -e '
const fs = require("fs")
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"))
for (const key of ["repository", "homepage", "bugs"]) delete pkg[key]
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n")
'
fi

if [ -f .env.example ] && [ ! -f .env ]; then
  echo
  echo "Файл .env не создан: скопируйте .env.example и заполните секреты."
fi

echo
cat <<HINTS
Готово. Проект создан в: $DEST_DIR

Дальше (git-команды намеренно не выполняются):
  cd "$DEST_DIR"
  git init
  git add .
  git commit -m "Initial commit"

  cp .env.example .env    # заполните BOT_TOKEN, JWT_SECRET, WEBHOOK_SECRET
  npm ci
  make generate           # prisma generate: клиент не коммитится, без него не собрать
  make dev_env_up
  make migrate-up
  make start-dev          # http://localhost:8080

Проверки перед первым коммитом:
  make lint && make type-check && make test

Документация: README.md, AGENTS.md, guidelines/README.md, docs/api.md
Если сервис будет публичным, добавьте в package.json repository/homepage/bugs.
HINTS

if [ "$STRIP_EXAMPLE" -eq 1 ]; then
  cat <<STRIPPED

Пример todo удалён. Остались: auth (/v1/auth/*), health (/healthz),
metrics (/metrics), каркас бота (/start, /help, /ping) и инфраструктура.
Модель Todo и миграция сохранены: замените их своей схемой
(make migrate-new name=init_domain после правки prisma/schema.prisma).
STRIPPED
fi
