import { AppController } from './app.controller';

describe('AppController', () => {
  it('GET /api/health says the backend is alive', () => {
    const health = new AppController().health();
    expect(health.ok).toBe(true);
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});
