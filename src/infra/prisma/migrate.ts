import { spawn } from 'node:child_process'

/**
 * Применение миграций Prisma при старте приложения:
 * `prisma migrate deploy` идемпотентен,
 * ведёт учёт в таблице `_prisma_migrations` и берёт advisory-lock,
 * поэтому безопасен при конкурирующем старте нескольких реплик.
 *
 * Вызывается в main.ts ДО app.listen: ошибка миграций = отказ старта
 */

// Прямой путь к CLI вместо node_modules/.bin — шиммеры могут отсутствовать
// в runtime-образе (alpine, npm ci --omit=dev + частичный COPY из builder).
const PRISMA_CLI = './node_modules/prisma/build/index.js'

export function applyMigrations(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [PRISMA_CLI, 'migrate', 'deploy'], {
      stdio: 'inherit', // вывод CLI (список применённых миграций) — сразу в логи пода
      env: process.env, // DATABASE_URL берётся из окружения, как и у приложения
    })

    child.on('error', (error) => {
      reject(new Error(`Не удалось запустить prisma migrate deploy: ${error.message}`))
    })

    child.on('exit', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`prisma migrate deploy завершился с кодом ${code ?? 'null'}`))
      }
    })
  })
}
