const ALLOWED_SYMBOL = /^[A-Z0-9.^_-]+$/

export default async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET')
    return response.status(405).json({ error: 'Method not allowed' })
  }

  const path = Array.isArray(request.query.path) ? request.query.path : []
  if (path.length !== 2 || path[0] !== 'chart' || !ALLOWED_SYMBOL.test(path[1])) {
    return response.status(400).json({ error: 'Invalid market data request' })
  }

  const range = typeof request.query.range === 'string' ? request.query.range : '1d'
  const interval = typeof request.query.interval === 'string' ? request.query.interval : '1m'
  const query = new URLSearchParams({ range, interval })
  const upstreamUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(path[1])}?${query}`

  try {
    const upstream = await fetch(upstreamUrl, { signal: AbortSignal.timeout(12000) })
    const body = await upstream.text()
    response.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    return response.status(upstream.status).send(body)
  } catch {
    return response.status(502).json({ error: 'Market data service is unavailable' })
  }
}
