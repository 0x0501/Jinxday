import { defineConfig, loadEnv, type Plugin } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { paraglideOptions } from './paraglide.options'

/**
 * Dev only: Cloudflare rewrites Vite's `Cache-Control: no-cache` to `max-age=14400` for .js files,
 * so a browser behind the tunnel (e.g. the Feishu webview) keeps running stale modules for hours
 * after a change. `no-store` is left alone, so every reload fetches the current code.
 */
const noStoreInDev = (): Plugin => ({
  name: 'jinx:no-store-in-dev',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((_req, res, next) => {
      const set = res.setHeader.bind(res)
      res.setHeader = (name, value) =>
        name.toLowerCase() === 'cache-control' ? set(name, 'no-store') : set(name, value)
      set('Cache-Control', 'no-store')
      next()
    })
  },
})

/** Dev only: the public host from APP_URL (e.g. a Cloudflare tunnel), plus quick tunnels. */
function tunnelHosts(mode: string) {
  const url = loadEnv(mode, process.cwd(), '').APP_URL
  const host = url ? new URL(url).hostname : null
  return ['.trycloudflare.com', ...(host && host !== 'localhost' ? [host] : [])]
}

export default defineConfig(({ mode }) => ({
  resolve: { tsconfigPaths: true },
  server: { allowedHosts: tunnelHosts(mode) },
  plugins: [
    noStoreInDev(),
    paraglideVitePlugin({ ...paraglideOptions, strategy: [...paraglideOptions.strategy] }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    // React Compiler (auto-memoization)
    babel({ presets: [reactCompilerPreset()] }),
  ],
}))
