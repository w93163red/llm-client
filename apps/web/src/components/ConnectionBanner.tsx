import { useSyncExternalStore } from 'react'
import { getConnection, probeServer, subscribeConnection } from '../api/reach.ts'
import type { Connection } from '../api/reach.ts'
import styles from './ConnectionBanner.module.css'

const useConnection = (): Connection => useSyncExternalStore(subscribeConnection, getConnection, getConnection)

export function ConnectionBanner() {
  const connection = useConnection()
  if (connection.state === 'online') return null
  const failed = connection.state === 'failed'
  return (
    <div className={styles['banner']} role={failed ? 'alert' : 'status'} data-state={connection.state} data-testid="connection-banner">
      <span className={styles['message']}>{connection.message}</span>
      {failed && <button type="button" className={styles['retry']} onClick={() => { void probeServer() }}>Retry</button>}
    </div>
  )
}
