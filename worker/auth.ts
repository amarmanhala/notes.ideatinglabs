import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins/email-otp'

export type AuthSettings = {
  DB: D1Database
  NOTES_AUTH_ENABLED: string
  NOTES_AUTH_ORIGIN: string
  BETTER_AUTH_SECRET?: string
  RESEND_API_KEY?: string
  NOTES_AUTH_FROM: string
}

export class AuthError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function normalizeEmail(value: unknown) {
  if (typeof value !== 'string') throw new AuthError(400, 'Enter a valid email address.')
  const email = value.trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError(400, 'Enter a valid email address.')
  return email
}

export async function sendSignInCode(env: AuthSettings, email: string, otp: string, requestFetch = fetch) {
  if (!env.RESEND_API_KEY || !env.NOTES_AUTH_FROM) throw new AuthError(503, 'Sign-in email is not configured.')
  try {
    const response = await requestFetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.NOTES_AUTH_FROM, to: [email], subject: 'Your Notes sign-in code',
        text: `Your Notes sign-in code is ${otp}. It expires in 5 minutes. If you did not request a code, you can ignore this email.`,
      }),
    })
    await response.body?.cancel().catch(() => {})
    if (!response.ok) throw new Error()
  } catch {
    throw new AuthError(502, 'Unable to send a code. Please try again later.')
  }
}

export function createNotesAuth(env: AuthSettings) {
  if (env.NOTES_AUTH_ENABLED !== 'true' || !env.NOTES_AUTH_ORIGIN || (env.BETTER_AUTH_SECRET?.length ?? 0) < 32) {
    throw new AuthError(503, 'Sign-in is not available yet.')
  }
  return betterAuth({
    database: env.DB,
    baseURL: env.NOTES_AUTH_ORIGIN,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    logger: { disabled: true },
    telemetry: { enabled: false },
    advanced: { cookiePrefix: 'notes-auth', database: { generateId: 'uuid' } },
    user: {
      modelName: 'notes_auth_user',
      additionalFields: { notesWelcomeSeen: { type: 'boolean', defaultValue: false, required: false, input: false } },
    },
    session: { modelName: 'notes_auth_session' },
    account: { modelName: 'notes_auth_account' },
    verification: { modelName: 'notes_auth_verification' },
    plugins: [emailOTP({
      otpLength: 6,
      expiresIn: 300,
      allowedAttempts: 5,
      storeOTP: 'hashed',
      resendStrategy: 'rotate',
      async sendVerificationOTP({ email, otp, type }) {
        if (type !== 'sign-in') throw new APIError('BAD_REQUEST', { message: 'Unsupported code request.' })
        await sendSignInCode(env, email, otp)
      },
    })],
  })
}

export async function accountAccess(request: Request, env: AuthSettings) {
  const auth = createNotesAuth(env)
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user.emailVerified) throw new AuthError(401, 'Sign in to use this feature.')
  const { id, email, name, notesWelcomeSeen } = session.user
  const expected = request.headers.get('X-Notes-Account')
  if (expected && expected !== id) throw new AuthError(409, 'Your Notes account changed. Please reload.')
  return { account: { id, email, profile: { full_name: name, notes_welcome_seen: notesWelcomeSeen === true } } }
}

export async function ownerId(id: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`notes-account:${id}`))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
