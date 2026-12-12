/**
 * Forwards every request to Jinx Day through a Workers VPC service. The service's own host and
 * port decide where the request goes; the URL here only sets the Host header, so the app still
 * sees the public hostname it builds links and checks origins against.
 */
interface Env {
  ORIGIN: Fetcher
}

export default {
  async fetch(request, env) {
    const headers = new Headers(request.headers)
    const ip = request.headers.get('cf-connecting-ip')
    if (ip) headers.set('x-forwarded-for', ip)
    headers.set('x-forwarded-proto', 'https')
    try {
      // the service exposes the app's plain HTTP port; Workers VPC picks the port by URL scheme
      const url = new URL(request.url)
      url.protocol = 'http:'
      return await env.ORIGIN.fetch(
        new Request(url, new Request(request, { headers, redirect: 'manual' })),
      )
    } catch (error) {
      console.error('origin unreachable', error)
      return new Response('Jinx Day is unreachable right now. Try again in a minute.', {
        status: 502,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30' },
      })
    }
  },
} satisfies ExportedHandler<Env>
