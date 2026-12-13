import { INestApplication, ValidationPipe } from '@nestjs/common';

/**
 * Settings shared by the real server (main.ts) and the HTTP tests (test/*.e2e-spec.ts), so the tests
 * check the same app that runs.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.enableCors();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // drop fields the DTO doesn't declare...
      forbidNonWhitelisted: true, // ...or rather refuse them (400), so typos like "x" instead of "row" show up
      transform: true, // the body becomes a real MoveDto / CreateGameDto object
    }),
  );
  return app;
}
