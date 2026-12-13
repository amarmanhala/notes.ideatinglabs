import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { loadEnv } from 'vite'
import { migrate } from '../tests/helpers/auth.mjs'

const host = '127.0.0.1'
const port = 4174
const origin = `http://${host}:${port}`
const mockKey = 'local-preview-only'
const localOpenAiKey = loadEnv('development', process.cwd(), '').OPENAI_API_KEY?.trim()
const maxDemoRequests = 20
let demoRequests = 0
const bundle = await build({
  stdin: { contents: `
    import worker from './worker/index.ts'
    import { refineParagraphBatch, RefineError } from './worker/refine.ts'

    export default {
      async fetch(request, env) {
        const url = new URL(request.url)
        if (url.pathname !== '/api/refine' || request.headers.has('X-Notes-Account')) return worker.fetch(request, env)
        const reply = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
        if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405)
        if (url.origin !== env.NOTES_AUTH_ORIGIN || request.headers.get('origin') !== env.NOTES_AUTH_ORIGIN) {
          return reply({ error: 'Open the demo using the localhost address shown in the terminal.' }, 403)
        }
        if (!env.OPENAI_API_KEY) return reply({ error: 'Set OPENAI_API_KEY in .env.local and restart the demo.' }, 503)
        const reader = request.body?.getReader()
        if (!reader) return reply({ error: 'Missing paragraph.' }, 400)
        let text = ''
        let bytes = 0
        const decoder = new TextDecoder()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > 8192) {
            await reader.cancel()
            return reply({ error: 'Use a shorter paragraph for the demo.' }, 413)
          }
          text += decoder.decode(value, { stream: true })
        }
        let body
        try { body = JSON.parse(text + decoder.decode()) } catch { return reply({ error: 'Invalid request.' }, 400) }
        if (!Array.isArray(body?.paragraphs) || body.paragraphs.length !== 1 || typeof body.paragraphs[0]?.text !== 'string' || body.paragraphs[0].text.length > 1000) {
          return reply({ error: 'Refine one paragraph of up to 1,000 characters.' }, 400)
        }
        try { return reply(await refineParagraphBatch(body.paragraphs, env.OPENAI_API_KEY, fetch, request.signal)) }
        catch (error) {
          return reply({ error: error instanceof RefineError ? error.message : 'Unable to refine. Your writing is unchanged.' }, error instanceof RefineError ? error.status : 500)
        }
      },
    }
  `, resolveDir: process.cwd(), loader: 'js' }, bundle: true, format: 'esm', platform: 'browser',
  external: ['node:*', 'cloudflare:*'], write: false,
})
const limit = namespace_id => ({ namespace_id, simple: { limit: 5, period: 60 } })
const config = convertV4MiniflareOptions({
  host, port, modules: true, script: bundle.outputFiles[0].text,
  compatibilityDate: '2026-10-14', compatibilityFlags: ['nodejs_compat'],
  assets: {
    directory: 'dist', routerConfig: { has_user_worker: true },
    assetConfig: { not_found_handling: 'single-page-application' }, run_worker_first: ['/api/*'],
  },
  d1Databases: { DB: 'notes-local-preview' },
  ratelimits: { AUTH_LIMITER: limit('1005'), REFINE_LIMITER: limit('1001'), FEEDBACK_LIMITER: limit('1004') },
  bindings: {
    NOTES_AUTH_ENABLED: 'true', NOTES_AUTH_ORIGIN: origin, ALLOWED_ORIGINS: origin,
    BETTER_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    NOTES_AUTH_FROM: 'Notes Preview <preview@notes.test>', RESEND_API_KEY: mockKey,
    ...(localOpenAiKey ? { OPENAI_API_KEY: localOpenAiKey } : {}),
  },
})
config.workers[0].dev = {
  ...config.workers[0].dev,
  outboundService: {
    type: 'fetcher',
    handler: async request => {
      if (localOpenAiKey && request.url === 'https://api.openai.com/v1/responses' && request.method === 'POST' &&
        request.headers.get('authorization') === `Bearer ${localOpenAiKey}`) {
        if (demoRequests >= maxDemoRequests) return new Response(null, { status: 429 })
        demoRequests += 1
        return fetch(request.url, {
          method: 'POST', headers: request.headers, body: await request.text(),
          redirect: 'error', signal: AbortSignal.timeout(30_000),
        })
      }
      if (request.url !== 'https://api.resend.com/emails' || request.headers.get('authorization') !== `Bearer ${mockKey}`) {
        return new Response('External calls are disabled in this preview.', { status: 403 })
      }
      const { to, text } = await request.json()
      const code = text.match(/\b\d{6}\b/)?.[0]
      if (!code) return new Response(null, { status: 400 })
      console.log(`Local sign-in code for ${to[0]}: ${code}`)
      return Response.json({ id: 'local-preview' })
    },
  },
}

const runtime = new Miniflare(config)
try {
  await migrate(await runtime.getD1Database('DB'), ['0001_notes', '0002_feedback', '0003_refinement_usage', '0004_better_auth'])
  console.log(`Notes sign-in preview: ${origin}`)
  console.log('Sign-in codes appear here. This preview uses a temporary database and sends no email.')
  console.log(localOpenAiKey ? `AI refinement enabled (up to ${maxDemoRequests} OpenAI calls for this run).` : 'Set OPENAI_API_KEY in .env.local to enable AI refinement.')
} catch (error) {
  await runtime.dispose()
  throw error
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  void runtime.dispose().finally(() => process.exit(0))
})
