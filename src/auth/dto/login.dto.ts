import { ApiProperty } from '@nestjs/swagger'
import { IsString, MinLength } from 'class-validator'

export class LoginDto {
  /** Подписанный init_data мини-приложения MAX. */
  @ApiProperty({ type: String, description: 'Подписанный init_data мини-приложения MAX' })
  @IsString()
  @MinLength(1)
  init_data!: string
}
