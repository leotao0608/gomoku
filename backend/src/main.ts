import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './setup';

async function bootstrap() {
  const app = configureApp(await NestFactory.create(AppModule));
  // 3001: the website (frontend/, Nuxt) runs on 3000 and forwards /api/... here
  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap();
