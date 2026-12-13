import { useEffect, useRef, useState } from 'react'
import { Button } from '@openai/apps-sdk-ui/components/Button'
import { Input } from '@openai/apps-sdk-ui/components/Input'
import { CloseBold } from '@openai/apps-sdk-ui/components/Icon'
import { requestCode, verifyCode } from './authClient'
import { useAuth } from './authContext'

export function AuthDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const { refresh } = useAuth()

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
    return () => pending.current?.abort()
  }, [])

  async function submit(send: boolean) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setMessage('')
    try {
      if (send) {
        await requestCode(email, controller.signal)
        setSent(true)
        setCode('')
        setMessage('Check your email for a six-digit code.')
      } else {
        await verifyCode(email, code, controller.signal)
        if (!await refresh()) throw new Error('Unable to load your account. Try again.')
        onClose()
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Unable to sign in. Try again.')
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="auth-title" onClose={onClose} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[460px] overflow-y-auto rounded-2xl border-0 bg-surface p-6 text-primary shadow-2xl backdrop:bg-black/40 sm:p-9">
      <div className="absolute right-3 top-3"><Button color="secondary" variant="ghost" size="sm" pill={false} uniform aria-label="Close sign-in" onClick={() => dialog.current?.close()}><CloseBold /></Button></div>
      <h1 id="auth-title" className="mt-2 text-center text-3xl font-semibold">Sign in to Notes</h1>
      <p className="mt-4 text-center text-sm text-secondary">{sent ? `Enter the code sent to ${email}.` : 'We’ll email you a one-time code.'}</p>
      <form className="mt-7 flex flex-col gap-3" onSubmit={event => { event.preventDefault(); void submit(!sent) }}>
        {sent
          ? <Input key="code" type="text" inputMode="numeric" autoComplete="one-time-code" aria-label="Sign-in code" placeholder="Six-digit code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required minLength={6} maxLength={6} size="3xl" pill={false} disabled={busy} autoFocus />
          : <Input key="email" type="email" autoComplete="email" aria-label="Email address" placeholder="Email address" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required size="3xl" pill={false} disabled={busy} autoFocus />}
        <Button type="submit" color="primary" size="3xl" pill={false} block loading={busy} disabled={busy}>{sent ? 'Sign in' : 'Send code'}</Button>
      </form>
      {sent && <div className="mt-3 flex justify-center gap-1">
        <Button color="secondary" variant="ghost" size="sm" pill={false} disabled={busy} onClick={() => { setSent(false); setCode(''); setMessage('') }}>Change email</Button>
        <Button color="secondary" variant="ghost" size="sm" pill={false} disabled={busy} onClick={() => { void submit(true) }}>Resend code</Button>
      </div>}
      <p role="status" className="mt-3 text-center text-sm text-secondary">{message}</p>
    </dialog>
  )
}
