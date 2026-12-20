import { getLanAddresses } from '../server/multiplayer.js'

const ips = getLanAddresses()
if (ips.length) process.stdout.write(ips[0])

