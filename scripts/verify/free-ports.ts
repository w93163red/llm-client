import { reserveFreePorts } from './ports.ts'

console.log((await reserveFreePorts(Number(process.argv[2] ?? '1'))).join(' '))
