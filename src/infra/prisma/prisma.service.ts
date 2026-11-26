import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../generated/prisma/client'
import type { TypedConfigService } from '../../config/app.settings'

/**
 * Prisma-клиент как Nest-провайдер.
 * Prisma 7 требует драйвер-адаптер: соединение с Postgres идёт через `pg`,
 * строка подключения берётся из типизированной конфигурации (app.database.url).
 * Подключение открывается на старте и закрывается при graceful shutdown.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(ConfigService) config: TypedConfigService) {
    const { url } = config.get('app.database', { infer: true })

    super({ adapter: new PrismaPg({ connectionString: url }) })
  }

  async onModuleInit(): Promise<void> {
    await this.$connect()
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect()
  }
}
