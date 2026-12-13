// https://nuxt.com/docs/api/configuration/nuxt-config

// Where the NestJS backend is. The browser never talks to it directly: it calls /api/... on this site,
// and the Nuxt server forwards those requests (a proxy), so there's only one address and no CORS.
// The site runs on 3000 (what players open), the backend on 3001.
const BACKEND_URL = process.env.BACKEND_URL ?? 'http://localhost:3001';

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  app: {
    head: {
      title: 'Gomoku vs AI',
      htmlAttrs: { lang: 'en' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
  nitro: {
    routeRules: {
      '/api/**': {
        proxy: `${BACKEND_URL}/api/**`,
        cache: false,
      },
    },
    prerender: {
      crawlLinks: false,
    },
  },
  ssr: true,
});
