// https://nuxt.com/docs/api/configuration/nuxt-config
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
  // Settings read when the site starts; each can be replaced by an environment variable NUXT_<NAME>.
  // Only the server sees these (not the browser). Used by server/api/[...path].ts.
  runtimeConfig: {
    backendUrl: 'http://localhost:3001', // NUXT_BACKEND_URL
  },
  nitro: {
    prerender: {
      crawlLinks: false,
    },
  },
  ssr: true,
});
