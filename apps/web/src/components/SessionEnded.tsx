import { useRef } from 'react'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog.tsx'
import { buttonVariants } from './ui/button.tsx'

export function loginUrl(location: Pick<Location, 'pathname' | 'search'>): string {
  const params = new URLSearchParams({ expired: '1', to: `${location.pathname}${location.search}` })
  return `/login?${params.toString()}`
}

export function SessionEnded() {
  const signIn = useRef<HTMLAnchorElement>(null)
  return (
    <AlertDialog open>
      <AlertDialogContent initialFocus={signIn} data-testid="session-ended">
        <AlertDialogHeader>
          <AlertDialogTitle>Your session ended</AlertDialogTitle>
          <AlertDialogDescription>Mishu needs you to sign in again before it can show or change anything. Your agents keep running on the server.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <a ref={signIn} className={buttonVariants()} href={loginUrl(window.location)} data-testid="session-ended-signin">Sign in</a>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
