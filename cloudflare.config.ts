import { bindings, defineConfig } from 'cf/config'
import { NOTES_ORIGIN } from './src/liveDemo.ts'

const authEnabled = process.env.NOTES_AUTH_ENABLED === 'true'

export default defineConfig({
  accountId: '63ff85300a67b5fe6be015ba4e55d394',
  worker: {
    name: 'notes',
    domains: [new URL(NOTES_ORIGIN).hostname],
    workersDev: true,
    previewUrls: false,
    entrypoint: './worker/index.ts',
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
    compatibilityDate: '2026-10-14',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      DB: bindings.d1({ id: '06d0b496-2252-4a5a-b486-0924eff2f04a', name: 'notes-db' }),
      NOTES_AUTH_ENABLED: bindings.text(String(authEnabled)),
      NOTES_AUTH_ORIGIN: bindings.text(NOTES_ORIGIN),
      NOTES_AUTH_FROM: bindings.text(process.env.NOTES_AUTH_FROM ?? ''),
      ...(authEnabled && {
        BETTER_AUTH_SECRET: bindings.secret(),
        RESEND_API_KEY: bindings.secret(),
      }),
      AUTH_LIMITER: bindings.rateLimit({ namespace: '1005', simple: { limit: 5, period: 60 } }),
      OPENAI_API_KEY: bindings.secret(),
      SPEECH_LIMITER: bindings.rateLimit({ namespace: '1002', simple: { limit: 5, period: 60 } }),
      FEEDBACK_LIMITER: bindings.rateLimit({ namespace: '1004', simple: { limit: 5, period: 60 } }),
      REFINE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),
      ALLOWED_ORIGINS: bindings.text('http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:5175,http://localhost:5175,http://127.0.0.1:4173,http://localhost:4173'),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
})
