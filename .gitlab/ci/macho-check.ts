// Checks that each macOS binary given is intact: its code signature is there, and every page the signature covers
// still has the hash the signature recorded. macOS kills an Apple Silicon program whose signature is missing or does
// not match, so a binary damaged after Bun signed it (sdd-v1.8.0's first build) must fail the release, not ship.
//
//   bun .gitlab/ci/macho-check.ts <binary>...

const LC_CODE_SIGNATURE = 0x1d
const SUPERBLOB = 0xfade0cc0
const CODE_DIRECTORY = 0xfade0c02
const SHA256 = 2

const problems = (
  await Promise.all(
    process.argv
      .slice(2)
      .map(async (file) => ({ file, problem: check(new Uint8Array(await Bun.file(file).arrayBuffer())) })),
  )
).filter((result) => result.problem)
for (const result of problems) console.error(`${result.file}: ${result.problem}`)
if (problems.length > 0) process.exit(1)
console.log(`${process.argv.length - 2} macOS binary(ies) intact`)

function check(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0xfeedfacf) return "not a 64-bit Mach-O file"
  const signature = findSignature(view)
  if (!signature) return "no code signature"
  if (view.getUint32(signature.offset) !== SUPERBLOB) return "the code signature is damaged (no signature header)"
  const directory = findDirectory(view, signature.offset)
  if (directory === undefined) return "the code signature has no code directory"
  if (view.getUint32(directory) !== CODE_DIRECTORY) return "the code directory is damaged"
  const hashOffset = view.getUint32(directory + 16)
  const codeSlots = view.getUint32(directory + 28)
  const codeLimit = view.getUint32(directory + 32)
  const hashSize = view.getUint8(directory + 36)
  const hashType = view.getUint8(directory + 37)
  const pageSize = 2 ** view.getUint8(directory + 39)
  if (hashType !== SHA256) return `unexpected hash type ${hashType}`
  const bad = Array.from({ length: codeSlots }, (_, page) => page).filter((page) => {
    const start = page * pageSize
    const actual = new Bun.CryptoHasher("sha256")
      .update(bytes.subarray(start, Math.min(start + pageSize, codeLimit)))
      .digest()
    const recorded = bytes.subarray(
      directory + hashOffset + page * hashSize,
      directory + hashOffset + (page + 1) * hashSize,
    )
    return !actual.equals(recorded)
  })
  if (bad.length > 0)
    return `${bad.length} of ${codeSlots} page(s) differ from their signed hash, first at byte ${bad[0]! * pageSize}`
  return ""
}

/** The LC_CODE_SIGNATURE load command's data offset, if there is one. */
function findSignature(view: DataView) {
  const commands = view.getUint32(16, true)
  const walk = (index: number, at: number): { offset: number } | undefined => {
    if (index >= commands) return undefined
    if (view.getUint32(at, true) === LC_CODE_SIGNATURE) return { offset: view.getUint32(at + 8, true) }
    return walk(index + 1, at + view.getUint32(at + 4, true))
  }
  // The load commands follow the 32-byte header.
  return walk(0, 32)
}

/** The start of the code directory in slot 0 of the signature's index (big-endian, unlike the Mach-O header). */
function findDirectory(view: DataView, superblob: number) {
  const count = view.getUint32(superblob + 8)
  const entry = Array.from({ length: count }, (_, index) => superblob + 12 + index * 8).find(
    (at) => view.getUint32(at) === 0,
  )
  return entry === undefined ? undefined : superblob + view.getUint32(entry + 4)
}
