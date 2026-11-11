import { acquireDataDirLock } from '../../../../apps/server/src/data-dir-lock.ts'

const dataDir = process.argv[2]
if (!dataDir) throw new Error('usage: hold-data-dir.ts <data dir>')

const lock = await acquireDataDirLock(dataDir)
console.log('held')

const keepAlive = setInterval(() => undefined, 1 << 30)
const release = () => {
  clearInterval(keepAlive)
  lock.release()
}
process.on('SIGTERM', release)
process.on('SIGINT', release)
