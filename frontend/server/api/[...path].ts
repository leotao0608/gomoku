/**
 * Forwards every /api/... request from the browser to the NestJS backend (a "proxy"), so the browser
 * only ever talks to this one site: one address, no CORS.
 *
 * Where the backend is comes from runtimeConfig.backendUrl (nuxt.config.ts), which Nuxt reads when the
 * site STARTS, from the environment variable NUXT_BACKEND_URL:
 *   npm run dev on the laptop       -> default http://localhost:3001
 *   docker compose (compose.yaml)   -> NUXT_BACKEND_URL=http://backend:3001
 * so one Docker image works everywhere. (The old routeRules proxy fixed the address at build time.)
 */
export default defineEventHandler((event) => {
  const { backendUrl } = useRuntimeConfig(event);
  // event.path is the whole path + query, e.g. /api/game/move
  return proxyRequest(event, `${backendUrl}${event.path}`);
});
