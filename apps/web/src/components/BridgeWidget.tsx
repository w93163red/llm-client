import { Network } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useApi } from '../state/api-context.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './BridgeWidget.module.css'

export function BridgeWidget() {
  const api = useApi()
  const [agentsAvailable, setAgentsAvailable] = useState(0)
  useEffect(() => {
    let current = true
    api.listAgents().then(
      (agents) => { if (current) setAgentsAvailable(agents.length) },
      () => undefined,
    )
    return () => { current = false }
  }, [api])
  return (
    <div className={styles['widget']} data-testid="bridge-widget">
      <span className={styles['icon']}>
        <Network />
      </span>
      <div className={styles['text']}>
        <div className={styles['t1']}>
          Agent bridge <StateDot kind="done" />
        </div>
        <div className={styles['t2']}>{agentsAvailable} agents available</div>
      </div>
    </div>
  )
}
