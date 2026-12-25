import { Module } from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { DatabaseModule } from '../database/database.module';
import { WeakOpponent } from '../opponents/weak.opponent';
import { GameController } from './game.controller';
import { GameRepository } from './game.repository';
import { GameService } from './game.service';

@Module({
  imports: [DatabaseModule],
  controllers: [GameController],
  providers: [GameService, GameRepository, AiClient, WeakOpponent],
})
export class GameModule {}
