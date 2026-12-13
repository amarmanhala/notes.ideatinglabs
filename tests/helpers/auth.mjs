import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export const origin = 'https://notes.test'
export const authBindings = {
  NOTES_AUTH_ENABLED: 'true',
  NOTES_AUTH_ORIGIN: origin,
  NOTES_AUTH_FROM: 'Notes <test@notes.test>',
  BETTER_AUTH_SECRET: 'test-notes-auth-secret-long-enough-and-disposable',
  RESEND_API_KEY: 'test-email-key',
}

export async function migrate(db, names) {
  for (const name of names) {
    const sql = await readFile(new URL(`../../worker/migrations/${name}.sql`, import.meta.url), 'utf8')
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(value => value.trim()).filter(Boolean)) {
      await db.prepare(statement).run()
    }
  }
}

export function captureEmails(emails) {
  return async (input, options) => {
    const request = typeof input === 'string' || input instanceof URL ? new Request(input, options) : input
    assert.equal(request.url, 'https://api.resend.com/emails')
    assert.equal(request.headers.get('authorization'), 'Bearer test-email-key')
    const { to, text, from } = await request.json()
    assert.equal(from, authBindings.NOTES_AUTH_FROM)
    const code = text.match(/\b\d{6}\b/)?.[0]
    assert.ok(code)
    emails.set(to[0], code)
    return Response.json({ id: 'delivery-test' })
  }
}

export function post(body = {}, headers = {}) {
  return { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
}

export async function signIn(request, emails, email) {
  const sent = await request('/api/auth/email-otp/send-verification-otp', post({ email }))
  assert.equal(sent.status, 200, await sent.text())
  const response = await request('/api/auth/sign-in/email-otp', post({ email, otp: emails.get(email) }))
  assert.equal(response.status, 200, await response.clone().text())
  assert.deepEqual(await response.json(), { ok: true })
  const cookies = response.headers.getSetCookie()
  const session = cookies.find(value => value.includes('notes-auth.session_token='))
  assert.match(session, /HttpOnly/i)
  assert.match(session, /Secure/i)
  const cookie = session.split(';')[0]
  const account = await request('/api/account', { headers: { Cookie: cookie } })
  assert.equal(account.status, 200)
  const { account: user } = await account.json()
  return { user, headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Notes-Account': user.id } }
}
