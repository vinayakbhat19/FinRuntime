export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (/^\/(?:api|mcp|\.well-known\/oauth-protected-resource)(?:\/|$)/.test(pathname)) {
      return Response.json({ message: 'This demo runs in the browser.' }, {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
    return env.ASSETS.fetch(request)
  },
}
