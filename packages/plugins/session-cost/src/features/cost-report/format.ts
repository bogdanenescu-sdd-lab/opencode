/** `842`, `48.2k`, `1.2m`: short enough to line up in columns. */
export function tokenCount(value: number) {
  if (value < 1_000) return String(Math.round(value))
  // Rounding would turn 999.6k into "1000k".
  if (value < 999_500) return `${trim(value / 1_000)}k`
  return `${trim(value / 1_000_000)}m`
}

/** `$0.02`; amounts under a cent keep enough digits to not read as nothing. */
export function money(value: number) {
  if (value === 0) return "$0.00"
  if (value < 0.01) return `$${value.toPrecision(2)}`
  return `$${value.toFixed(2)}`
}

/** `4.2s`, `19m 42s`, `1h 07m 12s`. */
export function duration(ms: number) {
  const seconds = Math.max(0, ms) / 1_000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const whole = Math.round(seconds)
  const hours = Math.floor(whole / 3_600)
  const minutes = Math.floor((whole % 3_600) / 60)
  const rest = whole % 60
  if (hours === 0) return `${minutes}m ${pad(rest)}s`
  return `${hours}h ${pad(minutes)}m ${pad(rest)}s`
}

export function percent(share: number) {
  return `${Math.round(share * 100)}%`
}

function trim(value: number) {
  return (value >= 100 ? value.toFixed(0) : value.toFixed(1)).replace(/\.0$/, "")
}

function pad(value: number) {
  return String(value).padStart(2, "0")
}
