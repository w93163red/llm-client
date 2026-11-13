import { useEffect, useRef } from 'react'
import styles from './SessionEnded.module.css'

export function loginUrl(location: Pick<Location, 'pathname' | 'search'>): string {
  const params = new URLSearchParams({ expired: '1', to: `${location.pathname}${location.search}` })
  return `/login?${params.toString()}`
}

export function SessionEnded() {
  const button = useRef<HTMLAnchorElement>(null)
  useEffect(() => { button.current?.focus() }, [])
  return (
    <div className={styles['mask']}>
      <div className={styles['dialog']} role="alertdialog" aria-modal="true" aria-labelledby="session-ended-title" aria-describedby="session-ended-body" data-testid="session-ended">
        <h2 id="session-ended-title" className={styles['title']}>Your session ended</h2>
        <p id="session-ended-body" className={styles['body']}>Mishu needs you to sign in again before it can show or change anything. Your agents keep running on the server.</p>
        <div className={styles['actions']}>
          <a ref={button} className={styles['signin']} href={loginUrl(window.location)} data-testid="session-ended-signin">Sign in</a>
        </div>
      </div>
    </div>
  )
}
