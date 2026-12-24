import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

/** Import this module to use DatabaseService (there is one, with one pool, for the whole backend). */
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
