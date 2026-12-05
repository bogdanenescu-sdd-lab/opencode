// A small, strict XML reader for test reports and the files the bundled gates read (Maven POMs, BPMN, JaCoCo). It
// builds the element tree Python's xml.etree builds and refuses what it refuses, so a file one engine cannot read is
// unreadable for the other too: mismatched or unclosed tags, unquoted or repeated attributes, unknown entities, an
// unbound namespace prefix, text outside the root element, a second root, an empty file.
//
// As in xml.etree: a namespaced name is written `{uri}local`; an element's `text` is what comes between its start tag
// and its first child (comments are left out, so text around one joins up); attributes are decoded.

export interface Element {
  readonly tag: string
  readonly attributes: Record<string, string>
  readonly children: Element[]
  readonly text: string
}

export class XmlError extends Error {}

const NAME = /^[A-Za-z_][-A-Za-z0-9_.]*(?::[A-Za-z_][-A-Za-z0-9_.]*)?/
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
const XML_NS = "http://www.w3.org/XML/1998/namespace"

interface Open {
  readonly name: string
  readonly rawAttributes: [string, string][]
  readonly scope: Map<string, string>
  readonly children: Element[]
  text: string
  sawChild: boolean
}

export function parseXml(source: string): Element {
  const stack: Open[] = []
  let root: Element | undefined
  let index = 0
  const fail = (why: string): never => {
    throw new XmlError(`${why} (at ${index})`)
  }
  const addText = (content: string) => {
    const open = stack.at(-1)
    if (open && !open.sawChild) open.text += content
  }
  const finish = (open: Open) => {
    const element = build(open, fail)
    const parent = stack.at(-1)
    if (parent) {
      parent.children.push(element)
      parent.sawChild = true
    } else root = element
  }
  while (index < source.length) {
    if (source.startsWith("<?", index)) index = after(source, "?>", index) ?? fail("unclosed processing instruction")
    else if (source.startsWith("<!--", index)) index = after(source, "-->", index) ?? fail("unclosed comment")
    else if (source.startsWith("<![CDATA[", index)) {
      if (stack.length === 0) fail("text outside the root element")
      const end = source.indexOf("]]>", index)
      if (end === -1) fail("unclosed CDATA section")
      addText(source.slice(index + 9, end))
      index = end + 3
    } else if (source.startsWith("<!DOCTYPE", index)) index = after(source, ">", index) ?? fail("unclosed DOCTYPE")
    else if (source.startsWith("</", index)) {
      const name = NAME.exec(source.slice(index + 2))?.[0] ?? fail("not well-formed")
      const open = stack.pop() ?? fail("closing tag without an opening one")
      if (open.name !== name) fail("mismatched tag")
      index += 2 + name.length
      while (/\s/.test(source.charAt(index))) index++
      if (source.charAt(index) !== ">") fail("not well-formed")
      index++
      finish(open)
    } else if (source.charAt(index) === "<") {
      if (root && stack.length === 0) fail("junk after document element")
      const name = NAME.exec(source.slice(index + 1))?.[0] ?? fail("not well-formed")
      index += 1 + name.length
      const rawAttributes: [string, string][] = []
      for (;;) {
        const space = /^\s*/.exec(source.slice(index))?.[0].length ?? 0
        index += space
        if (source.startsWith("/>", index) || source.charAt(index) === ">") break
        if (space === 0) fail("not well-formed")
        const attribute = NAME.exec(source.slice(index))?.[0] ?? fail("not well-formed")
        index += attribute.length
        const equals = /^\s*=\s*/.exec(source.slice(index))?.[0] ?? fail("not well-formed")
        index += equals.length
        const quote = source.charAt(index)
        if (quote !== '"' && quote !== "'") fail("not well-formed")
        const end = source.indexOf(quote, index + 1)
        if (end === -1) fail("unclosed attribute")
        if (rawAttributes.some(([existing]) => existing === attribute)) fail("duplicate attribute")
        const raw = source.slice(index + 1, end)
        if (raw.includes("<")) fail("not well-formed")
        rawAttributes.push([attribute, decode(raw, fail).replace(/[\t\n\r]/g, " ")])
        index = end + 1
      }
      const scope = new Map(stack.at(-1)?.scope ?? [["xml", XML_NS]])
      for (const [attribute, value] of rawAttributes) {
        if (attribute === "xmlns") scope.set("", value)
        else if (attribute.startsWith("xmlns:")) scope.set(attribute.slice(6), value)
      }
      const open: Open = { name, rawAttributes, scope, children: [], text: "", sawChild: false }
      if (source.startsWith("/>", index)) {
        index += 2
        finish(open)
      } else {
        index += 1
        stack.push(open)
      }
    } else {
      const next = source.indexOf("<", index)
      const content = source.slice(index, next === -1 ? source.length : next)
      if (stack.length === 0 && content.trim()) fail(root ? "junk after document element" : "syntax error")
      addText(decode(content, fail))
      index = next === -1 ? source.length : next
    }
  }
  if (stack.length > 0) fail("unclosed token")
  return root ?? fail("no element found")
}

/** The element and every element below it, in document order (xml.etree's iter); every element without a tag. */
export function* iter(element: Element, tag?: string): Generator<Element> {
  if (tag === undefined || element.tag === tag) yield element
  for (const child of element.children) yield* iter(child, tag)
}

/** The first direct child with this tag (xml.etree's find with a plain name). */
export function find(element: Element, tag: string) {
  return element.children.find((child) => child.tag === tag)
}

export function findAll(element: Element, tag: string) {
  return element.children.filter((child) => child.tag === tag)
}

/** The local part of a `{uri}local` name. */
export function local(tag: string) {
  const close = tag.indexOf("}")
  return tag.startsWith("{") && close !== -1 ? tag.slice(close + 1) : tag
}

function build(open: Open, fail: (why: string) => never): Element {
  const resolve = (name: string, element: boolean) => {
    const colon = name.indexOf(":")
    if (colon === -1) {
      const namespace = element ? open.scope.get("") : undefined
      return namespace ? `{${namespace}}${name}` : name
    }
    const namespace = open.scope.get(name.slice(0, colon))
    if (namespace === undefined) fail("unbound prefix")
    return `{${namespace}}${name.slice(colon + 1)}`
  }
  const attributes: Record<string, string> = {}
  for (const [name, value] of open.rawAttributes) {
    if (name === "xmlns" || name.startsWith("xmlns:")) continue
    const resolved = resolve(name, false)
    if (resolved in attributes) fail("duplicate attribute")
    attributes[resolved] = value
  }
  return { tag: resolve(open.name, true), attributes, children: open.children, text: open.text }
}

function after(source: string, marker: string, from: number) {
  const end = source.indexOf(marker, from)
  return end === -1 ? undefined : end + marker.length
}

function decode(raw: string, fail: (why: string) => never) {
  return raw.replace(/&([^;\s&<]*);?/g, (whole, name: string) => {
    if (!whole.endsWith(";")) fail("not well-formed")
    if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10))
    const value = ENTITIES[name]
    return value ?? fail("undefined entity")
  })
}
