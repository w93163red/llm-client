import { isMac, modifierEnterLabel, setSendKey, useSendKey } from '../../composer/sendKey.ts'
import type { SendKeyMode } from '../../composer/sendKey.ts'
import { Row, Segmented } from './Controls.tsx'
import styles from './Settings.module.css'

export function GeneralSettings() {
  const mode = useSendKey()
  const mac = isMac()
  const choices: readonly { readonly value: SendKeyMode; readonly label: string }[] = [
    { value: 'enter', label: 'Enter to send' },
    { value: 'modifier', label: `${modifierEnterLabel(mac)} to send` },
  ]
  return (
    <section aria-label="General" data-testid="general-settings">
      <h2 className={styles['pageTitle']}>General</h2>
      <p className={styles['lead']}>Preferences kept on this device.</p>
      <div className={styles['blk']}>
        <div className={styles['head']}>
          <span className={styles['blkTitle']}>Message box</span>
        </div>
        <Row
          title="Send key"
          hint={<>{mode === 'enter' ? <><code>Shift+Enter</code> makes a new line. <code>{modifierEnterLabel(mac)}</code> sends too.</> : <><code>Enter</code> makes a new line.</>} The key that confirms an input-method candidate never sends.</>}
        >
          <Segmented label="Send key" value={mode} choices={choices} onChange={setSendKey} />
        </Row>
      </div>
    </section>
  )
}
