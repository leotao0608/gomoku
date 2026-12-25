import { Module } from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { WeakOpponent } from '../opponents/weak.opponent';
import { AnalysisService } from './analysis.service';
import { GameController } from './game.controller';
import { GameRepository } from './game.repository';
import { GameService } from './game.service';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [GameController],
  providers: [
    GameService,
    AnalysisService,
    GameRepository,
    AiClient,
    WeakOpponent,
  ],
})
export class GameModule {}
