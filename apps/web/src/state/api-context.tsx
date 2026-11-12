import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import type { Api } from '../api/client.ts'

const ApiContext = createContext<Api | null>(null)

export function ApiProvider({ api, children }: { api: Api; children: ReactNode }) {
  return <ApiContext value={api}>{children}</ApiContext>
}

export function useApi(): Api {
  const api = useContext(ApiContext)
  if (api === null) throw new Error('useApi needs an ApiProvider above it')
  return api
}

export function useMaybeApi(): Api | null {
  return useContext(ApiContext)
}
