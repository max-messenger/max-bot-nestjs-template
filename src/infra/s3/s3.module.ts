import { Module } from '@nestjs/common'
import { S3Metrics } from './s3.metrics'
import { S3Service } from './s3.service'

/**
 * Объектное хранилище S3 (RustFS/MinIO в dev, внешний S3 в проде).
 *
 * Единственный владелец `S3Client` — S3Service; модуль глобальный через
 * InfraModule, поэтому доменные модули не создают своих подключений.
 */
@Module({
  providers: [S3Metrics, S3Service],
  exports: [S3Metrics, S3Service],
})
export class S3Module {}
