import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { accountRequest, readSession, type NotesSession } from './authClient'
import { AuthContext } from './authContext'
import { AUTH_ENABLED } from './authMode'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<NotesSession | null>(null)
  const pending = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    if (!AUTH_ENABLED) return null
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    try {
      const next = await readSession(controller.signal)
      controller.signal.throwIfAborted()
      setSession(next)
      return next
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [])

  useEffect(() => {
    if (!AUTH_ENABLED) return
    const sync = () => { void refresh().catch(() => {}) }
    sync()
    window.addEventListener('focus', sync)
    return () => { pending.current?.abort(); window.removeEventListener('focus', sync) }
  }, [refresh])

  async function signOut() {
    await accountRequest('/api/auth/sign-out', {}, { userId: session?.user.id })
    pending.current?.abort()
    setSession(null)
  }

  return <AuthContext.Provider value={{ session, refresh, signOut }}>{children}</AuthContext.Provider>
}
