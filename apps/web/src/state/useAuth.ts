import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'

export interface AuthView {
  readonly required: boolean
  readonly signOut: () => void
}

export function useAuth(api: Api): AuthView {
  const [required, setRequired] = useState(false)
  useEffect(() => {
    let live = true
    api.auth.status().then(
      (status) => { if (live) setRequired(status.required) },
      () => undefined,
    )
    return () => { live = false }
  }, [api])
  const signOut = useCallback(() => {
    api.auth.logout().then(
      () => { window.location.assign('/login') },
      () => { window.location.assign('/login') },
    )
  }, [api])
  return { required, signOut }
}
