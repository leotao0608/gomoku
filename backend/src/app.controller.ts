import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

/**
 * GET /api/health: "is the backend alive?" Docker asks this every 30 s (HEALTHCHECK in the Dockerfile),
 * and docker compose waits for it before starting the website. It says nothing about the AI service,
 * which has its own /health. Not rate limited (src/rate-limit.ts).
 */
@SkipThrottle()
@Controller()
export class AppController {
  @Get('health')
  health(): { ok: true; uptimeSeconds: number } {
    return { ok: true, uptimeSeconds: Math.round(process.uptime()) };
  }
}
