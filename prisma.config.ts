import { defineConfig } from 'prisma/config'

// Prisma 7 не читает .env автоматически: локально подхватываем файл сами,
// в контейнере переменные приходят из окружения (файла может не быть).
try {
  process.loadEnvFile('.env')
} catch {
  // .env отсутствует — работаем с тем, что есть в process.env
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // url нужен только migrate/introspect: `prisma generate` работает и без него
    // (например, в CI-джобе typecheck, где DATABASE_URL не задан).
    url: process.env.DATABASE_URL,
  },
})
