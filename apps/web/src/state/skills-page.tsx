import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { settingsHash } from './route.ts'

const SkillsPageContext = createContext<string | null>(null)

export function SkillsPageProvider({ page, children }: { page: string | null; children: ReactNode }) {
  return <SkillsPageContext value={page}>{children}</SkillsPageContext>
}

export function SkillLink({ skill, className }: { skill: string; className: string | undefined }) {
  const page = useContext(SkillsPageContext)
  if (page === null) return <span className={className}>{skill}</span>
  return <a className={className} href={settingsHash(page, skill)}>{skill}</a>
}
