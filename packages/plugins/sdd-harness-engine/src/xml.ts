// A small, strict XML reader for test reports (JUnit XML). It builds the element tree the junit-xml reporter walks and
// refuses what Python's xml.etree refuses, so a report one engine cannot read is unreadable for the other too:
// mismatched or unclosed tags, unquoted or repeated attributes, unknown entities, text outside the root element, a
// second root, an empty file.

export interface Element {
  readonly tag: string
  readonly attributes: Record<string, string>
  readonly children: Element[]
}

export class XmlError extends Error {}

const NAME = /^[A-Za-z_:][-A-Za-z0-9_:.]*/
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }

export function parseXml(text: string): Element {
  const stack: { tag: string; attributes: Record<string, string>; children: Element[] }[] = []
  let root: Element | undefined
  let index = 0
  const fail = (why: string): never => {
    throw new XmlError(`${why} (at ${index})`)
  }
  while (index < text.length) {
    if (text.startsWith("<?", index)) index = after(text, "?>", index) ?? fail("unclosed processing instruction")
    else if (text.startsWith("<!--", index)) index = after(text, "-->", index) ?? fail("unclosed comment")
    else if (text.startsWith("<![CDATA[", index)) {
      if (stack.length === 0) fail("text outside the root element")
      index = after(text, "]]>", index) ?? fail("unclosed CDATA section")
    } else if (text.startsWith("<!DOCTYPE", index)) index = after(text, ">", index) ?? fail("unclosed DOCTYPE")
    else if (text.startsWith("</", index)) {
      const match = NAME.exec(text.slice(index + 2))
      const name = match?.[0] ?? fail("not well-formed")
      const open = stack.pop() ?? fail("closing tag without an opening one")
      if (open.tag !== name) fail("mismatched tag")
      index += 2 + name.length
      while (/\s/.test(text.charAt(index))) index++
      if (text.charAt(index) !== ">") fail("not well-formed")
      index++
      const element = { tag: open.tag, attributes: open.attributes, children: open.children }
      const parent = stack.at(-1)
      if (parent) parent.children.push(element)
      else root = element
    } else if (text.charAt(index) === "<") {
      if (root && stack.length === 0) fail("junk after document element")
      const match = NAME.exec(text.slice(index + 1))
      const name = match?.[0] ?? fail("not well-formed")
      index += 1 + name.length
      const attributes: Record<string, string> = {}
      for (;;) {
        const space = /^\s*/.exec(text.slice(index))?.[0].length ?? 0
        index += space
        if (text.startsWith("/>", index) || text.charAt(index) === ">") break
        if (space === 0) fail("not well-formed")
        const attribute = NAME.exec(text.slice(index))?.[0] ?? fail("not well-formed")
        index += attribute.length
        const equals = /^\s*=\s*/.exec(text.slice(index))?.[0] ?? fail("not well-formed")
        index += equals.length
        const quote = text.charAt(index)
        if (quote !== '"' && quote !== "'") fail("not well-formed")
        const end = text.indexOf(quote, index + 1)
        if (end === -1) fail("unclosed attribute")
        if (attribute in attributes) fail("duplicate attribute")
        const raw = text.slice(index + 1, end)
        if (raw.includes("<")) fail("not well-formed")
        attributes[attribute] = decode(raw, fail).replace(/[\t\n\r]/g, " ")
        index = end + 1
      }
      const element = { tag: name, attributes, children: [] }
      if (text.startsWith("/>", index)) {
        index += 2
        const parent = stack.at(-1)
        if (parent) parent.children.push(element)
        else root = element
      } else {
        index += 1
        stack.push(element)
      }
    } else {
      const next = text.indexOf("<", index)
      const content = text.slice(index, next === -1 ? text.length : next)
      if (stack.length === 0 && content.trim()) fail(root ? "junk after document element" : "syntax error")
      decode(content, fail)
      index = next === -1 ? text.length : next
    }
  }
  if (stack.length > 0) fail("unclosed token")
  return root ?? fail("no element found")
}

/** The element and every element below it, in document order (ElementTree's iter). */
export function* iter(element: Element, tag: string): Generator<Element> {
  if (element.tag === tag) yield element
  for (const child of element.children) yield* iter(child, tag)
}

function after(text: string, marker: string, from: number) {
  const end = text.indexOf(marker, from)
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
