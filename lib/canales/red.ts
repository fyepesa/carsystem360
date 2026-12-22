// Protección contra SSRF: la dirección de la tienda la escribe cada empresa, así que el servidor no debe terminar
// consultando equipos internos por medio de ella.
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, bits, 'ipv6')

/** ¿La dirección IP es privada, local o reservada? */
export function isPrivateIp(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  const addr = mapped ?? ip
  const v = isIP(addr)
  return v === 0 || blocked.check(addr, v === 6 ? 'ipv6' : 'ipv4')
}

/** ¿El dominio apunta a una red interna? Si el DNS no responde devuelve false: la consulta fallará por sí sola. */
export async function resolvesToPrivate(hostname: string): Promise<boolean> {
  try {
    const list = await lookup(hostname, { all: true })
    return list.some((a) => isPrivateIp(a.address))
  } catch {
    return false
  }
}
