import type { RecordLine } from "../record/chain.js"

type Value =
  | { readonly stringValue: string }
  | { readonly boolValue: boolean }
  | { readonly intValue: string }
  | { readonly doubleValue: number }

interface LogRecord {
  readonly timeUnixNano: string
  readonly observedTimeUnixNano: string
  readonly severityNumber: 9
  readonly severityText: "INFO"
  readonly body: { readonly stringValue: string }
  readonly attributes: readonly { readonly key: string; readonly value: Value }[]
}

/**
 * An OTLP/HTTP JSON logs request for a batch of record lines. Each line becomes one log record: its event is the
 * body, and every field, the hash included, an `audit.*` attribute, so the copy can be checked against the chain.
 */
export function logsRequest(
  lines: readonly RecordLine[],
  resource: { readonly run: string; readonly version: string },
) {
  return {
    resourceLogs: [
      {
        resource: {
          attributes: attributes({
            "service.name": "opencode",
            "service.version": resource.version,
            "opencode.audit.run": resource.run,
          }),
        },
        scopeLogs: [{ scope: { name: "opencode.audit-trail" }, logRecords: lines.map(logRecord) }],
      },
    ],
  }
}

function logRecord(line: RecordLine): LogRecord {
  const nanos = `${BigInt(Date.parse(line.time)) * 1_000_000n}`
  return {
    timeUnixNano: nanos,
    observedTimeUnixNano: nanos,
    severityNumber: 9,
    severityText: "INFO",
    body: { stringValue: line.event },
    attributes: attributes(Object.fromEntries(Object.entries(line).map(([key, value]) => [`audit.${key}`, value]))),
  }
}

function attributes(values: Readonly<Record<string, unknown>>): { readonly key: string; readonly value: Value }[] {
  return Object.entries(values).flatMap(([key, value]): { key: string; value: Value }[] => {
    if (typeof value === "string") return [{ key, value: { stringValue: value } }]
    if (typeof value === "boolean") return [{ key, value: { boolValue: value } }]
    if (typeof value === "number")
      return [{ key, value: Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value } }]
    return []
  })
}

/**
 * Header values with `{env:NAME}` replaced from the environment, so a token never has to be written in the settings
 * file. A reference to a variable that is not set is reported rather than sent empty.
 */
export function resolveHeaders(
  headers: Readonly<Record<string, string>>,
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const missing: string[] = []
  const resolved = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, variable: string) => {
        const found = env[variable]
        if (found === undefined || found === "") missing.push(variable)
        return found ?? ""
      }),
    ]),
  )
  if (missing.length > 0) return { ok: false, error: `the export headers name unset variables: ${missing.join(", ")}` }
  return { ok: true, headers: resolved }
}

/** The collector's logs address: an `https` endpoint, or `http` only to this machine. */
export function logsURL(endpoint: string) {
  if (!URL.canParse(endpoint)) return undefined
  const url = new URL(endpoint)
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}/v1/logs`
}
