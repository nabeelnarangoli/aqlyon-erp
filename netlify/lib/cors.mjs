// Lets the iPhone app (Capacitor, page origin capacitor://localhost) call the /api/* functions.
// The website calls them from its own address, so it needs none of this.
// Every function still checks the caller's Supabase token or approval-link token itself.
const APP_ORIGINS = ['capacitor://localhost']

export const withAppCors = (handler) => async (req, context) => {
  const origin = req.headers.get('origin') || ''
  const allowed = APP_ORIGINS.includes(origin)
  const cors = allowed
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
    : {}
  if (req.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors })
  const res = await handler(req, context)
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
  return res
}
