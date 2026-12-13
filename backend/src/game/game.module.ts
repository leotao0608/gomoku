import { Module } from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { WeakOpponent } from '../opponents/weak.opponent';
import { GameController } from './game.controller';
import { GameService } from './game.service';

@Module({
  controllers: [GameController],
  providers: [GameService, AiClient, WeakOpponent],
})
export class GameModule {}
