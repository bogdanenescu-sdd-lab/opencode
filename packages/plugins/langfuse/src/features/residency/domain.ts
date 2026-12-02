/**
 * Where Langfuse Cloud keeps a project's data, by the host it is reached at, as Langfuse's API reference lists its data regions. A
 * self-hosted Langfuse is wherever it was deployed, which only its operator knows.
 */
const cloudRegions: Readonly<Record<string, { readonly region: string; readonly eu: boolean }>> = {
  "cloud.langfuse.com": { region: "the Langfuse Cloud EU data region", eu: true },
  "us.cloud.langfuse.com": { region: "the Langfuse Cloud US data region", eu: false },
  "jp.cloud.langfuse.com": { region: "the Langfuse Cloud Japan data region", eu: false },
  "hipaa.cloud.langfuse.com": { region: "the Langfuse Cloud HIPAA data region", eu: false },
}

/**
 * A warning when traces go to a Langfuse Cloud region outside the EU, stronger when they carry prompts and answers.
 * Undefined for an EU region or a self-hosted Langfuse.
 */
export function residencyWarning(host: string, captureContent: boolean) {
  const known = cloudRegions[new URL(host).hostname.toLowerCase()]
  if (known === undefined || known.eu) return undefined
  const what = captureContent
    ? "Traces, including prompts, answers and tool output, are stored"
    : "Traces (models, tokens, costs and timings, without content) are stored"
  return `${what} in ${known.region}, outside the EU. For EU data residency use https://cloud.langfuse.com or a Langfuse hosted in the EU.`
}
