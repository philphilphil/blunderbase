/** Addresses that only answer inside a home or company network, whatever their scheme. */
const PRIVATE_NAME = /\.(local|lan|home|internal|home\.arpa)$/i

/**
 * Whether Claude's own servers could reach this address. A custom connector is dialled from
 * there and not from the person's computer, only over HTTPS and only on port 443, so an http
 * address, another port, a bare number or a private name can never work.
 *
 * A `true` is a guess: a public-looking name may still resolve to a home network. That is why
 * the connector's side of the page keeps the extension as its way out.
 */
export function reachableFromInternet(origin: string): boolean {
  const { protocol, port, hostname } = new URL(origin)
  return (
    protocol === 'https:' &&
    port === '' &&
    hostname.includes('.') &&
    !/^[\d.]+$/.test(hostname) &&
    !PRIVATE_NAME.test(hostname)
  )
}
