import { isIP } from "net"

/**
 * Why a provider's endpoint is not an approved address, or undefined when it is. Used for OpenAI-compatible servers
 * an organisation runs or rents: local servers, self-hosted gateways and sovereign clouds.
 *
 * - `hosts`: names (`llm.example.eu`), names under a domain (`*.example.eu`), IP addresses and IPv4 ranges
 *   (`10.20.0.0/16`).
 * - `private`: also accept `localhost` and addresses that only reach the organisation's own network: loopback, private
 *   ranges, the shared range VPNs such as Tailscale use, and unique-local IPv6. A name is never resolved, since what it
 *   resolves to can change; list names in `hosts`.
 */
export function hostProblem(rule: { readonly hosts?: readonly string[]; readonly private?: boolean }, url: unknown) {
  if (typeof url !== "string" || !URL.canParse(url)) return "it has no endpoint address to check"
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (rule.private && isPrivate(host)) return undefined
  if ((rule.hosts ?? []).some((pattern) => matches(host, pattern.toLowerCase()))) return undefined
  return `its endpoint ${host} is not an approved address`
}

function matches(host: string, pattern: string) {
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1
  if (pattern.includes("/")) return isIP(host) === 4 && inRange(host, pattern)
  return host === pattern
}

function isPrivate(host: string) {
  if (host === "localhost" || host.endsWith(".localhost")) return true
  if (isIP(host) === 6) return host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host)
  return (
    isIP(host) === 4 &&
    ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"].some((range) =>
      inRange(host, range),
    )
  )
}

function inRange(address: string, range: string) {
  const [base, bits] = range.split("/")
  const size = Number(bits)
  if (isIP(base) !== 4 || !Number.isInteger(size) || size < 0 || size > 32) return false
  const mask = size === 0 ? 0 : (0xffffffff << (32 - size)) >>> 0
  return (toNumber(address) & mask) >>> 0 === (toNumber(base) & mask) >>> 0
}

function toNumber(address: string) {
  return address.split(".").reduce((total, part) => total * 256 + Number(part), 0)
}
