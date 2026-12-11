/**
 * Production HTTP server: serves the built client assets from dist/client and hands every other
 * request to the TanStack Start handler. Run `bun run build` first.
 */
import { join, normalize } from 'node:path'
// @ts-expect-error built output, no types
import app from './dist/server/server.js'

const root = join(import.meta.dir, 'dist/client')
const port = Number(process.env.PORT ?? 3000)

Bun.serve({
  port,
  hostname: '0.0.0.0',
  async fetch(req) {
    const { pathname } = new URL(req.url)
    if (pathname !== '/') {
      const path = normalize(join(root, decodeURIComponent(pathname)))
      const file = Bun.file(path)
      if (path.startsWith(root + '/') && (await file.exists()))
        return new Response(file, {
          // hashed build assets never change; everything else is revalidated
          headers: pathname.startsWith('/assets/')
            ? { 'cache-control': 'public, max-age=31536000, immutable' }
            : { 'cache-control': 'no-cache' },
        })
    }
    return (app as { fetch: (r: Request) => Promise<Response> }).fetch(req)
  },
})
console.log(`[web] listening on :${port}`)
