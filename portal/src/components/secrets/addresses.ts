/** The systems a sealed secret may be used with, as typed: `host:port`, one per line. */

import type { EndpointAddress } from '../../types'

const LINE = /^(\[[0-9a-fA-F:.]+\]|[^\s:/]+):(\d{1,5})$/

export function addressText(addresses: EndpointAddress[]): string {
  return addresses.map(({ host, port }) => (host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`)).join('\n')
}

/** The addresses in `text`, or the first line that is not one. The server checks each host itself. */
export function parseAddresses(text: string): { addresses: EndpointAddress[]; wrong?: string } {
  const addresses: EndpointAddress[] = []
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (line === '') continue
    const match = LINE.exec(line)
    const port = Number(match?.[2])
    if (!match || port < 1 || port > 65535 || line.includes('*')) return { addresses: [], wrong: line }
    addresses.push({ host: match[1]!.replace(/^\[|\]$/g, ''), port })
  }
  return { addresses }
}
