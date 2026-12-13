import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { migrate } from '../tests/helpers/auth.mjs'

const host = '127.0.0.1'
const port = 4174
const origin = `http://${host}:${port}`
const mockKey = 'local-preview-only'
const bundle = await build({
  entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'browser',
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
  },
})
config.workers[0].dev = {
  ...config.workers[0].dev,
  outboundService: {
    type: 'fetcher',
    handler: async request => {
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
} catch (error) {
  await runtime.dispose()
  throw error
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  void runtime.dispose().finally(() => process.exit(0))
})
