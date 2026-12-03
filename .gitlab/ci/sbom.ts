// Writes a CycloneDX SBOM of the JavaScript packages in bun.lock, which Trivy and Syft do not read, for a release.
// Usage: bun .gitlab/ci/sbom.ts <version> > sbom-bun.cdx.json

type Entry = [string, string?, unknown?, string?]
const lock: { packages: Record<string, Entry> } = Bun.JSONC.parse(await Bun.file("bun.lock").text())
const version = process.argv[2] ?? "unknown"

// Each entry starts with "name@version"; a scoped name has a leading "@" of its own. Workspace and linked packages carry
// no registry version and are this repository's own code.
const components = Object.values(lock.packages)
  .map((entry) => {
    const at = entry[0].lastIndexOf("@")
    return { name: entry[0].slice(0, at), version: entry[0].slice(at + 1), integrity: entry[3] }
  })
  .filter((item) => item.name !== "" && /^\d/.test(item.version))
  .filter(
    (item, index, all) =>
      all.findIndex((other) => other.name === item.name && other.version === item.version) === index,
  )
  .map((item) => ({
    type: "library",
    "bom-ref": `pkg:npm/${item.name.replace("@", "%40")}@${item.version}`,
    name: item.name,
    version: item.version,
    purl: `pkg:npm/${item.name.replace("@", "%40")}@${item.version}`,
    ...(typeof item.integrity === "string" && item.integrity.startsWith("sha512-")
      ? { hashes: [{ alg: "SHA-512", content: Buffer.from(item.integrity.slice(7), "base64").toString("hex") }] }
      : {}),
  }))

console.log(
  JSON.stringify(
    {
      $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
      bomFormat: "CycloneDX",
      specVersion: "1.5",
      serialNumber: `urn:uuid:${crypto.randomUUID()}`,
      version: 1,
      metadata: {
        timestamp: new Date().toISOString(),
        component: { type: "application", "bom-ref": "opencode", name: "opencode", version },
        properties: [{ name: "source", value: "bun.lock: every package of the workspace, development tools included" }],
      },
      components,
      // Scanners such as Trivy read the packages through the root component's dependencies.
      dependencies: [{ ref: "opencode", dependsOn: components.map((item) => item["bom-ref"]) }],
    },
    null,
    2,
  ),
)
