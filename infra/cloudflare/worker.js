import { DurableObject } from 'cloudflare:workers'

const apiPort = 8080
const runtimeVariables = [
  'FINRUNTIME_PUBLIC_URL',
  'FINRUNTIME_DATABASE_URL',
  'FINRUNTIME_ISSUER',
  'FINRUNTIME_JWKS_URL',
  'FINRUNTIME_WEB_AUDIENCE',
  'FINRUNTIME_WEB_CLIENT_ID',
  'FINRUNTIME_OIDC_AUTHORIZATION_URL',
  'FINRUNTIME_OIDC_TOKEN_URL',
  'FINRUNTIME_OIDC_CLIENT_SECRET',
  'FINRUNTIME_CONNECTOR_CLIENT_IDS',
  'FINRUNTIME_ENABLE_MCP',
  'FINRUNTIME_ENABLE_SIGNUP',
]

export class FinRuntimeApi extends DurableObject {
  starting

  async fetch(request) {
    const origin = new URL(this.env.FINRUNTIME_PUBLIC_URL)
    const container = this.ctx.container
    if (!container.running || this.starting) {
      this.starting ??= this.start(origin).finally(() => { this.starting = undefined })
      await this.starting
    }

    // The port fetch sends plaintext HTTP over the internal channel. Use the
    // configured public host so FastAPI and MCP keep enforcing their host checks.
    const url = new URL(request.url)
    url.protocol = 'http:'
    url.host = origin.host
    const forwarded = new Request(url, request)
    forwarded.headers.delete('host')
    forwarded.headers.delete('forwarded')
    forwarded.headers.delete('x-forwarded-host')
    forwarded.headers.delete('x-forwarded-for')
    forwarded.headers.set('x-forwarded-proto', origin.protocol.slice(0, -1))
    const client = request.headers.get('CF-Connecting-IP')
    if (client) forwarded.headers.set('x-forwarded-for', client)
    return container.getTcpPort(apiPort).fetch(forwarded)
  }

  async start(origin) {
    const container = this.ctx.container
    if (!container.running) {
      const env = Object.fromEntries(runtimeVariables.map((name) => [name, this.env[name]]))
      if (Object.values(env).some((value) => !value)) throw new Error('Missing runtime configuration')
      container.start({ image: container.images.api, instance: 'basic', env, enableInternet: true })
    }
    await container.setInactivityTimeout(300_000)

    const port = container.getTcpPort(apiPort)
    const health = `http://${origin.host}/healthz`
    const deadline = Date.now() + 25_000
    do {
      try {
        const response = await port.fetch(health, { signal: AbortSignal.timeout(1_000) })
        await response.body?.cancel()
        if (response.ok) return
      } catch {
        // The container can be running before Uvicorn starts accepting HTTP.
      }
      await scheduler.wait(250)
    } while (Date.now() < deadline)
    throw new Error('API container did not become ready')
  }
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url)
    if (!/^(?:\/api(?:\/|$)|\/mcp(?:\/|$)|\/healthz$|\/readyz$|\/\.well-known\/oauth-protected-resource(?:\/|$))/.test(pathname)) {
      return env.ASSETS.fetch(request)
    }
    if (origin !== env.FINRUNTIME_PUBLIC_URL) return new Response('Unknown origin', { status: 421 })
    try {
      return await env.API.getByName('primary').fetch(request)
    } catch {
      return Response.json({ code: 'api_unavailable', message: 'The workspace API is unavailable.' }, {
        status: 503, headers: { 'Cache-Control': 'no-store' },
      })
    }
  },
}
