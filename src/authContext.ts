import { createContext, useContext } from 'react'
import type { NotesSession } from './authClient'
export type AuthState = { session: NotesSession | null; refresh: () => Promise<NotesSession | null>; signOut: () => Promise<void> }
export const AuthContext = createContext<AuthState | null>(null)
export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('AuthProvider is missing')
  return auth
}
