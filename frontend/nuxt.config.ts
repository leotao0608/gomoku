// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  app: {
    head: {
      title: 'DeepFive Gomoku',
      htmlAttrs: { lang: 'en' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      // the icon in the browser tab (files in public/, made from one 256x256 PNG):
      // favicon.ico has 16/32/48 px inside; favicon.png is for sharp screens; apple-touch-icon is the
      // iPhone home-screen icon (no transparency there, iOS would fill it black)
      link: [
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico', sizes: '48x48' },
        { rel: 'icon', type: 'image/png', href: '/favicon.png', sizes: '256x256' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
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
