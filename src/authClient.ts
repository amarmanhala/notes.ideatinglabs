export type NotesSession = {
  user: { id: string; email: string; profile: Record<string, unknown> }
  hostedAi: boolean
}

export async function accountRequest<T>(path: string, body?: unknown, options?: { userId?: string; signal?: AbortSignal }): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options?.userId ? { 'X-Notes-Account': options.userId } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw new AccountRequestError(response.status, typeof result?.error === 'string' ? result.error : 'Unable to reach Notes. Try again.')
  return result as T
}

export class AccountRequestError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function readSession(signal: AbortSignal): Promise<NotesSession | null> {
  try {
    const { account, hostedAi } = await accountRequest<{ account: NotesSession['user']; hostedAi?: boolean }>('/api/account', undefined, { signal })
    if (!account || typeof account.id !== 'string' || typeof account.email !== 'string') throw new Error('Invalid account response')
    return { user: account, hostedAi: hostedAi === true }
  } catch (error) {
    if (error instanceof AccountRequestError && error.status === 401) return null
    throw error
  }
}

export function requestCode(email: string, signal: AbortSignal) {
  return accountRequest('/api/auth/email-otp/send-verification-otp', { email }, { signal })
}

export function verifyCode(email: string, otp: string, signal: AbortSignal) {
  return accountRequest('/api/auth/sign-in/email-otp', { email, otp }, { signal })
}

export function updateWelcome(userId: string, data: { full_name?: string }) {
  return accountRequest('/api/account/welcome', data, { userId })
}
