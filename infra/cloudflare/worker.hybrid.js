export default {
  async fetch(request, env) {
    const incomingUrl = new URL(request.url)
    const isApiOrMcp =
      /^(?:\/api(?:\/|$)|\/mcp(?:\/|$)|\/healthz$|\/readyz$|\/\.well-known\/oauth-protected-resource(?:\/|$))/.test(
        incomingUrl.pathname,
      )

    if (!isApiOrMcp) {
      return env.ASSETS.fetch(request)
    }

    if (!env.API_ORIGIN) {
      return Response.json(
        { code: 'missing_api_origin', message: 'API_ORIGIN is not configured on the Worker.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    const upstream = new URL(env.API_ORIGIN)
    const targetUrl = new URL(incomingUrl.pathname + incomingUrl.search, upstream)

    const headers = new Headers(request.headers)
    headers.set('x-forwarded-host', incomingUrl.host)
    headers.set('x-forwarded-proto', incomingUrl.protocol.slice(0, -1))
    const clientIp = request.headers.get('CF-Connecting-IP')
    if (clientIp) headers.set('x-forwarded-for', clientIp)
    headers.delete('host')

    const proxyReq = new Request(targetUrl, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    })

    try {
      return await fetch(proxyReq)
    } catch {
      return Response.json(
        { code: 'api_unavailable', message: 'The upstream API service is unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  },
}
