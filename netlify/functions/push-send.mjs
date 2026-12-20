// Sends a phone push notification (Apple Push Notification service) for every new row in
// public.notifications — the same things the in-app bell shows: approvals, @mentions, to-dos,
// SLA alerts, task updates, queries…
//
// Called by a Supabase Database Webhook (Database → Webhooks) on INSERT into notifications,
// with the header  x-webhook-secret: <PUSH_WEBHOOK_SECRET>.  See IOS.md for the setup.
//
// Netlify environment variables:
//   PUSH_WEBHOOK_SECRET  long random text, the same as in the Supabase webhook header
//   APNS_KEY_ID          10-character Key ID of the .p8 key (Apple Developer → Keys)
//   APNS_TEAM_ID         10-character Team ID (Apple Developer → Membership)
//   APNS_KEY             the whole .p8 file contents (BEGIN/END lines included)
//   APNS_BUNDLE_ID       com.aqlyon.erp (the app's bundle identifier)
//   PUSH_KINDS           optional, e.g. "approval,mention,todo,sla" — leave empty to send every kind
import http2 from 'node:http2'
import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }

// Apple's provider token (ES256 JWT), reused for up to 50 minutes
let jwtCache = { token: null, at: 0 }
function providerToken() {
  const now = Math.floor(Date.now() / 1000)
  if (jwtCache.token && now - jwtCache.at < 50 * 60) return jwtCache.token
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned = `${b64({ alg: 'ES256', kid: process.env.APNS_KEY_ID })}.${b64({ iss: process.env.APNS_TEAM_ID, iat: now })}`
  const key = (process.env.APNS_KEY || '').replace(/\\n/g, '\n')
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  jwtCache = { token: `${unsigned}.${sig}`, at: now }
  return jwtCache.token
}

function sendOne(session, deviceToken, payload) {
  return new Promise((resolve) => {
    const req = session.request({
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${providerToken()}`,
      'apns-topic': process.env.APNS_BUNDLE_ID || 'com.aqlyon.erp',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json'
    })
    let status = 0, body = ''
    req.on('response', (h) => { status = h[':status'] })
    req.setEncoding('utf8')
    req.on('data', (c) => { body += c })
    req.on('end', () => { let reason = ''; try { reason = JSON.parse(body || '{}').reason || '' } catch { /* empty */ } resolve({ status, reason }) })
    req.on('error', (e) => resolve({ status: 0, reason: e.message }))
    req.setTimeout(10000, () => { req.close(); resolve({ status: 0, reason: 'timeout' }) })
    req.end(JSON.stringify(payload))
  })
}

const sessions = {}
const session = (env) => {
  if (!sessions[env] || sessions[env].closed || sessions[env].destroyed) {
    sessions[env] = http2.connect(HOSTS[env])
    sessions[env].on('error', () => { sessions[env] = null })
  }
  return sessions[env]
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const secret = process.env.PUSH_WEBHOOK_SECRET
  const given = req.headers.get('x-webhook-secret') || ''
  if (!secret || given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return json(401, { error: 'Not allowed' })
  if (!process.env.APNS_KEY || !process.env.APNS_KEY_ID || !process.env.APNS_TEAM_ID) return json(200, { skipped: 'APNs keys are not set up yet' })

  let body
  try { body = await req.json() } catch { return json(400, { error: 'Bad request' }) }
  const n = body?.record
  if (body?.type !== 'INSERT' || body?.table !== 'notifications' || !n?.user_id) return json(200, { skipped: 'not a new notification' })
  const kinds = (process.env.PUSH_KINDS || '').split(',').map((k) => k.trim()).filter(Boolean)
  if (kinds.length && !kinds.includes(n.kind || 'info')) return json(200, { skipped: `kind ${n.kind}` })

  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/(rest|auth)\/v1\/?$/, '').replace(/\/+$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return json(500, { error: 'Server not configured' })
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  const { data: devices } = await db.from('push_devices').select('token, apns_env').eq('user_id', n.user_id).eq('platform', 'ios')
  if (!devices?.length) return json(200, { sent: 0 })

  const payload = {
    aps: { alert: { title: n.title, body: n.body || '' }, sound: 'default', 'thread-id': n.kind || 'info' },
    link: n.link || '/',
    id: n.id
  }

  let sent = 0
  for (const d of devices) {
    // Xcode builds use Apple's sandbox, TestFlight / App Store builds use production. Unknown → try both.
    const order = d.apns_env === 'sandbox' ? ['sandbox'] : d.apns_env === 'production' ? ['production'] : ['production', 'sandbox']
    for (const env of order) {
      const r = await sendOne(session(env), d.token, payload)
      if (r.status === 200) {
        sent++
        if (d.apns_env !== env) await db.from('push_devices').update({ apns_env: env }).eq('token', d.token)
        break
      }
      if (r.status === 410 || r.reason === 'Unregistered') { await db.from('push_devices').delete().eq('token', d.token); break }
      if (r.reason === 'BadDeviceToken' && order.length > 1) continue   // wrong environment: try the other one
      if (r.reason === 'BadDeviceToken') { await db.from('push_devices').delete().eq('token', d.token); break }
      console.warn('APNs', env, r.status, r.reason)
      break
    }
  }
  for (const env of Object.keys(sessions)) { try { sessions[env]?.close() } catch { /* ignore */ } sessions[env] = null }
  return json(200, { sent })
}
