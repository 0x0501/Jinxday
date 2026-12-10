/** Shared by the Vite plugin and `bun run i18n` so both emit the same runtime. */
export const paraglideOptions = {
  project: './project.inlang',
  outdir: './src/paraglide',
  emitTsDeclarations: true,
  cookieName: 'JINX_LOCALE',
  // explicit choice (cookie) → browser language → English
  strategy: ['cookie', 'preferredLanguage', 'baseLocale'],
} as const
