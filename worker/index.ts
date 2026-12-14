import { accountAccess, createNotesAuth, normalizeEmail, ownerId, sendSignInCode, AuthError } from './auth'
import type { InferEnv } from 'cf/config'
import type config from '../cloudflare.config'
import { parseHistory, type Entry } from '../src/writingSessions'
import { createSpeechSession } from './speech'
import { refineNote, refineParagraphBatch, refinementParagraphCount, RefineError } from './refine'
import { DailyRefinementLimitError, withRefinementQuota } from './refinementQuota'
import { D1RefinementQuota } from './refinementQuotaD1'
import { LIVE_DEMO_END, LIVE_DEMO_REFINE_PATH } from '../src/liveDemo'

type Env = InferEnv<typeof config.worker>
const MAX_BODY_BYTES = 512 * 1024
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
}
async function readBody(request: Request, limit = MAX_BODY_BYTES): Promise<unknown> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Expected application/json')
  if (Number(request.headers.get('content-length')) > limit) throw new HttpError(413, 'Note is too large')
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, 'Missing request body')
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > limit) { await reader.cancel(); throw new HttpError(413, 'Note is too large') }
    chunks.push(value)
  }
  const data = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder().decode(data)) }
  catch { throw new HttpError(400, 'Invalid JSON') }
}

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day
}

type NoteRow = { day: string; entry: string; revision: number }

async function authRoute(request: Request, env: Env, path: string) {
  const sendCode = path === '/api/auth/email-otp/send-verification-otp'
  const verifyCode = path === '/api/auth/sign-in/email-otp'
  if (!sendCode && !verifyCode && path !== '/api/auth/sign-out') return json({ error: 'Not found' }, 404)
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (request.headers.get('origin') !== env.NOTES_AUTH_ORIGIN || new URL(request.url).origin !== env.NOTES_AUTH_ORIGIN) {
    return json({ error: 'Origin not allowed' }, 403)
  }
  const auth = createNotesAuth(env)
  if (path === '/api/auth/sign-out' && request.headers.has('X-Notes-Account')) await accountAccess(request, env)
  let authRequest = request
  if (sendCode || verifyCode) {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    const action = sendCode ? 'send' : 'verify'
    if (!(await env.AUTH_LIMITER.limit({ key: `${action}:ip:${ip}` })).success) return json({ error: 'Too many attempts. Try again in a minute.' }, 429)
    const body = await readBody(request) as { email?: unknown; otp?: unknown } | null
    const email = normalizeEmail(body?.email)
    if (!(await env.AUTH_LIMITER.limit({ key: `${action}:email:${await ownerId(email)}` })).success) return json({ error: 'Too many attempts. Try again in a minute.' }, 429)
    if (sendCode) {
      const otp = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
      await sendSignInCode(env, email, otp)
      return json({ ok: true })
    }
    if (typeof body?.otp !== 'string' || !/^\d{6}$/.test(body.otp)) return json({ error: 'Enter the six-digit code.' }, 400)
    const headers = new Headers(request.headers)
    headers.delete('Content-Length')
    authRequest = new Request(request.url, {
      method: 'POST', headers, signal: request.signal,
      body: JSON.stringify({ email, otp: body.otp }),
    })
  }
  const response = await auth.handler(authRequest)
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  headers.set('Content-Type', 'application/json')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.delete('Content-Length')
  // Keep the session token in the HttpOnly cookie and omit auth internals.
  await response.body?.cancel().catch(() => {})
  const result = response.ok ? { ok: true } : {
    error: response.status === 429 ? 'Too many attempts. Try again in a minute.' : verifyCode
      ? 'That code is incorrect or expired. Try again or request a new code.' : 'Unable to sign out.',
  }
  return new Response(JSON.stringify(result), { status: response.status, headers })
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname === LIVE_DEMO_REFINE_PATH) {
    if (env.NOTES_AUTH_ENABLED === 'true' || url.origin !== 'https://notes.ideatinglabs.com' || Date.now() >= LIVE_DEMO_END) return json({ error: 'The live refinement demo has ended.' }, 404)
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    if (request.headers.get('origin') !== url.origin) return json({ error: 'Origin not allowed' }, 403)
    if (!env.OPENAI_API_KEY) return json({ error: 'Demo refinement is unavailable.' }, 503)
    const body = await readBody(request, 8192) as { paragraphs?: { text?: unknown }[] } | null
    const paragraphs = body?.paragraphs
    if (!Array.isArray(paragraphs) || paragraphs.length !== 1 || typeof paragraphs[0]?.text !== 'string' || paragraphs[0].text.length > 1000) {
      return json({ error: 'Refine one paragraph of up to 1,000 characters.' }, 400)
    }
    refinementParagraphCount({ paragraphs })
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    if (!(await env.REFINE_LIMITER.limit({ key: `interview-demo:${ip}` })).success) return json({ error: 'Wait a minute before refining again.' }, 429)
    // Reserve and permanently count each attempted model call, including failures.
    const reserved = await env.DB.prepare(`
      INSERT INTO refinement_usage (id, owner_id, day, paragraphs, expires_at, completed)
      SELECT ?1, ?2, ?3, 1, 0, 1
      WHERE (SELECT COUNT(*) FROM refinement_usage WHERE owner_id = ?2 AND day = ?3) < 20
      RETURNING id
    `).bind(crypto.randomUUID(), 'public-interview-demo', '2026-12-14').first()
    if (!reserved) return json({ error: 'The live demo has reached its refinement limit.' }, 429)
    return json(await refineParagraphBatch(paragraphs, env.OPENAI_API_KEY, fetch, request.signal))
  }
  if (url.pathname === '/' || url.pathname === '/api/health') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    await env.DB.prepare('SELECT 1').first()
    return json({ ok: true, service: 'notes', storage: 'D1' })
  }
  if (url.pathname.startsWith('/api/auth/')) return authRoute(request, env, url.pathname)
  if (url.pathname === '/api/account') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    const { account } = await accountAccess(request, env)
    const hostedAi = !!await env.DB.prepare('SELECT 1 FROM notes_hosted_ai_access WHERE userId = ?').bind(account.id).first()
    return json({ account, hostedAi })
  }
  if (url.pathname === '/api/account/welcome') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const { account } = await accountAccess(request, env)
    const body = await readBody(request) as { full_name?: unknown } | null
    if (body?.full_name !== undefined && (typeof body.full_name !== 'string' || body.full_name.length > 60)) return json({ error: 'Enter a shorter name.' }, 400)
    await env.DB.prepare('UPDATE notes_auth_user SET notesWelcomeSeen = 1, name = COALESCE(?1, name), updatedAt = ?2 WHERE id = ?3')
      .bind(typeof body?.full_name === 'string' ? body.full_name.trim() : null, new Date().toISOString(), account.id).run()
    return json({ ok: true })
  }
  if (url.pathname !== '/api/feedback' && url.pathname !== '/api/speech/session' && url.pathname !== '/api/refine' && url.pathname !== '/api/notes' && !/^\/api\/notes\/[^/]+$/.test(url.pathname)) return json({ error: 'Not found' }, 404)
  const { account } = await accountAccess(request, env)
  const owner = await ownerId(account.id)
  if (url.pathname === '/api/speech/session' || url.pathname === '/api/refine') {
    const allowed = await env.DB.prepare('SELECT 1 FROM notes_hosted_ai_access WHERE userId = ?').bind(account.id).first()
    if (!allowed) return json({ error: 'Hosted AI is unavailable for this account.' }, 403)
  }
  if (url.pathname === '/api/feedback') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const body = await readBody(request)
    if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.id) || !('message' in body) || typeof body.message !== 'string' || !body.message.trim()) return json({ error: 'Write some feedback before submitting.' }, 400)
    const message = body.message.trim()
    if (message.length > 2000) return json({ error: 'Keep feedback under 2,000 characters.' }, 413)
    if (!(await env.FEEDBACK_LIMITER.limit({ key: owner })).success) return json({ error: 'Please wait a minute before sending more feedback.' }, 429)
    await env.DB.prepare('INSERT INTO feedback (owner_id, id, message, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(owner_id, id) DO NOTHING').bind(owner, body.id, message, new Date().toISOString()).run()
    const saved = await env.DB.prepare('SELECT message FROM feedback WHERE owner_id = ?1 AND id = ?2').bind(owner, body.id).first<{ message: string }>()
    if (!saved || saved.message !== message) return json({ error: 'This feedback was already submitted. Please try again with a new message.' }, 409)
    return json({ ok: true }, 201)
  }
  if (url.pathname === '/api/speech/session') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const key = request.headers.get('CF-Connecting-IP') ?? owner
    if (!(await env.SPEECH_LIMITER.limit({ key })).success) return json({ error: 'Please wait a minute before speaking again.' }, 429)
    return json(await createSpeechSession(env.OPENAI_API_KEY, owner, fetch, request.signal))
  }
  if (url.pathname === '/api/refine') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const body = await readBody(request)
    if (!body || typeof body !== 'object' || !('text' in body || 'paragraphs' in body)) return json({ error: 'Expected note text or paragraphs' }, 400)
    const count = refinementParagraphCount(body)
    const key = request.headers.get('CF-Connecting-IP') ?? owner
    if (!(await env.REFINE_LIMITER.limit({ key })).success) return json({ error: 'Please wait a minute before refining again.' }, 429)
    return json(await withRefinementQuota(new D1RefinementQuota(env.DB), owner, count, request.signal, async () =>
      'paragraphs' in body ? await refineParagraphBatch(body.paragraphs, env.OPENAI_API_KEY, fetch, request.signal) : await refineNote(body.text, env.OPENAI_API_KEY, fetch, request.signal)))
  }
  if (url.pathname === '/api/notes') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    const { results } = await env.DB.prepare('SELECT day, entry, revision FROM notes WHERE owner_id = ?1 ORDER BY day DESC').bind(owner).all<NoteRow>()
    const history: Record<string, Entry> = {}
    const revisions: Record<string, number> = {}
    for (const row of results) { history[row.day] = JSON.parse(row.entry); revisions[row.day] = row.revision }
    return json({ history, revisions })
  }
  const day = url.pathname.slice('/api/notes/'.length)
  try { if (!validDay(day)) throw new Error() } catch { return json({ error: 'Invalid note date' }, 400) }
  if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405)
  const body = await readBody(request)
  if (!body || typeof body !== 'object' || !('entry' in body) || !('baseRevision' in body) || !Number.isInteger(body.baseRevision) || (body.baseRevision as number) < 0) return json({ error: 'Invalid note payload' }, 400)
  let entry: Entry
  try { entry = parseHistory(JSON.stringify({ [day]: body.entry }))[day] }
  catch { return json({ error: 'Invalid note or session data' }, 400) }
  const serialized = JSON.stringify(entry)
  const revision = body.baseRevision as number
  const savedAt = new Date().toISOString()
  // Compare-and-swap is a single atomic SQL statement, including creation.
  const saved = await env.DB.prepare(`
    INSERT INTO notes (owner_id, day, entry, revision, saved_at)
    SELECT ?1, ?2, ?3, 1, ?4
    WHERE ?5 = 0 OR EXISTS (SELECT 1 FROM notes WHERE owner_id = ?1 AND day = ?2 AND revision = ?5)
    ON CONFLICT(owner_id, day) DO UPDATE SET
      entry = excluded.entry, revision = notes.revision + 1, saved_at = excluded.saved_at
    WHERE notes.revision = ?5
    RETURNING revision
  `).bind(owner, day, serialized, savedAt, revision).first<{ revision: number }>()
  if (!saved) {
    const current = await env.DB.prepare('SELECT entry, revision FROM notes WHERE owner_id = ?1 AND day = ?2').bind(owner, day).first<{ entry: string; revision: number }>()
    // A retry after a lost response is safe when the cloud already has this draft.
    if (current?.entry === serialized) return json({ revision: current.revision, savedAt })
    return json({ error: 'This note changed elsewhere. Your local draft has been kept.', currentRevision: current?.revision ?? 0 }, 409)
  }
  return json({ revision: saved.revision, savedAt })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('origin')
    const allowed = new Set(env.ALLOWED_ORIGINS.split(','))
    const sameOrigin = origin === new URL(request.url).origin
    const corsOrigin = origin && (allowed.has(origin) || sameOrigin) ? origin : null
    if (origin && !corsOrigin) return json({ error: 'Origin not allowed' }, 403)
    let response: Response
    try {
      response = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await route(request, env)
    } catch (error) {
      if (error instanceof DailyRefinementLimitError) response = json({ error: error.message, code: error.code, resetAt: error.resetAt }, error.status)
      else if (error instanceof HttpError || error instanceof RefineError || error instanceof AuthError) response = json({ error: error.message }, error.status)
      else {
        const requestId = crypto.randomUUID()
        console.error(JSON.stringify({ event: 'request_failed', requestId }))
        response = json({ error: 'Unable to access saved writing', requestId }, 500)
      }
    }
    response.headers.set('Vary', 'Origin')
    if (corsOrigin) {
      response.headers.set('Access-Control-Allow-Origin', corsOrigin)
      response.headers.set('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS')
      response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Notes-Account')
      response.headers.set('Access-Control-Max-Age', '86400')
    }
    return response
  },
} satisfies ExportedHandler<Env>
