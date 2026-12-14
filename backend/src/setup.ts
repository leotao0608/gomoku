import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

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
  // Who is the client? (the rate limit counts per IP: src/rate-limit.ts)
  // On the server a request goes  browser -> Caddy -> Nuxt (frontend) -> here,  so the connection we
  // see always comes from the Nuxt container. Caddy writes the browser's real IP into the
  // X-Forwarded-For header (and throws away any X-Forwarded-For the browser sent, so it can't lie), and
  // Nuxt passes the header on. 'trust proxy' says: believe that header only when the connection comes
  // from this machine (loopback) or a private network address (uniquelocal: 10.x, 172.16-31.x,
  // 192.168.x, where Docker's networks are). Then req.ip is the browser's IP.
  // (the server is Express under Nest: NestExpressApplication can reach its settings)
  (app as NestExpressApplication).set('trust proxy', 'loopback, uniquelocal');
  return app;
}
