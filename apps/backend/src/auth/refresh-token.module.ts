import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { RefreshToken } from './entities/refresh-token.entity';
import { RefreshTokenService } from './refresh-token.service';

/**
 * Deliberately its own module rather than living inside AuthModule.
 *
 * UsersService has to revoke sessions when an account is disabled or its role
 * changes, and AuthModule already imports UsersModule — so putting this in
 * AuthModule would force a circular import. Both sides import this instead.
 */
@Module({
  imports: [TypeOrmModule.forFeature([RefreshToken]), ConfigModule],
  providers: [RefreshTokenService],
  exports: [RefreshTokenService],
})
export class RefreshTokenModule {}
