import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';
import { GameModule } from './game/game.module';
import { rateLimitModule } from './rate-limit';

@Module({
  imports: [DatabaseModule, AuthModule, GameModule, rateLimitModule],
  controllers: [AppController],
  // APP_GUARD: the guard runs before EVERY route handler; it answers 429 when an IP is over its limit
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
