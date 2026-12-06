// Gate `bpmn`: changed BPMN process definitions are executable and well formed before an engine ever loads them, and
// (with `require_delegate_expression`, the default) the only code a definition may run is an injected bean. Ported
// from gen-harness catalog/bpmn_check.py, which describes every check.
//
// catalog.bpmn: {extensions: [bpmn, bpmn20.xml], engine_namespace: "http://flowable.org/bpmn",
//                require_delegate_expression: true, allow_task_types: [], allow_scripts: false}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { type Element, find, findAll, iter, local, parseXml, XmlError } from "../xml.js"
import { isFile, readText, settings, strings } from "./common.js"

const BPMN = "http://www.omg.org/spec/BPMN/20100524/MODEL"
const TASKS = new Set(["task", "serviceTask", "userTask", "scriptTask", "businessRuleTask", "sendTask", "receiveTask", "manualTask", "callActivity", "subProcess", "transaction"])
const GATEWAYS = new Set(["exclusiveGateway", "inclusiveGateway", "parallelGateway", "eventBasedGateway", "complexGateway"])
const EVENTS = new Set(["startEvent", "endEvent", "intermediateCatchEvent", "intermediateThrowEvent", "boundaryEvent"])
const BEAN = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/
const REFLECTION = /getClass|forName|Runtime|ProcessBuilder|ScriptEngine|ClassLoader|\bexec\s*\(|newInstance|java\.lang/
const LISTENERS = new Set(["executionListener", "taskListener", "eventListener"])

/** What a definition would run besides injected beans (strict mode). */
function codeProblems(scope: Element, rel: string, ns: string, cfg: Record<string, unknown>) {
  const out: string[] = []
  const allowed = strings(cfg.allow_task_types)
  for (const element of iter(scope)) {
    const kind = local(element.tag)
    const id = element.attributes.id || "?"
    const engine = (name: string) => element.attributes[`{${ns}}${name}`]
    if (kind === "scriptTask" && !cfg.allow_scripts) out.push(`${rel}: script task '${id}' runs code that no gate sees; call an injected bean from a service task`)
    if (["serviceTask", "sendTask", "businessRuleTask"].includes(kind) && element.tag.startsWith(`{${BPMN}}`)) {
      const type = engine("type")
      if (type && !allowed.includes(type))
        out.push(`${rel}: task '${id}' uses the built-in type '${type}'; use a delegate expression (an injected bean), or allow the type in catalog.bpmn.allow_task_types`)
      if (engine("expression")) out.push(`${rel}: task '${id}' runs a free expression; use a delegate expression (an injected bean)`)
      const delegate = engine("delegateExpression")
      if (delegate && !BEAN.test(delegate.trim())) out.push(`${rel}: task '${id}': a delegate expression names one bean, \`\${beanName}\``)
    }
    if (LISTENERS.has(kind) && element.tag.startsWith(`{${ns}}`)) {
      const expression = (engine("delegateExpression") || element.attributes.delegateExpression || "").trim()
      if (!BEAN.test(expression))
        out.push(`${rel}: a ${kind} must call an injected bean (\`delegateExpression="\${beanName}"\`), not a class, an expression or a script`)
    }
    for (const value of [...Object.values(element.attributes), element.text])
      if (value.includes("${") && REFLECTION.test(value)) {
        out.push(`${rel}: an expression on '${id}' reaches for reflection or the runtime`)
        break
      }
  }
  return out
}

/** One process or embedded sub-process: its nodes and the flows between them. */
function checkScope(scope: Element, rel: string, ns: string, strict: boolean, problems: string[]) {
  const nodes = new Map<string, Element>()
  for (const child of scope.children) {
    const kind = local(child.tag)
    const id = child.attributes.id
    if ((TASKS.has(kind) || GATEWAYS.has(kind) || EVENTS.has(kind)) && id) nodes.set(id, child)
  }
  const flows = scope.children.filter((child) => local(child.tag) === "sequenceFlow")
  const name = scope.attributes.id || "?"
  const kinds = [...nodes.values()].map((node) => local(node.tag))
  if (!kinds.includes("startEvent") && scope.attributes.triggeredByEvent !== "true") problems.push(`${rel}: ${name} has no start event`)
  if (!kinds.includes("endEvent")) problems.push(`${rel}: ${name} has no end event`)
  const incoming = new Map<string, Element[]>()
  const outgoing = new Map<string, Element[]>()
  for (const flow of flows) {
    const source = flow.attributes.sourceRef
    const target = flow.attributes.targetRef
    for (const ref of [source, target])
      if (ref === undefined || !nodes.has(ref)) problems.push(`${rel}: flow ${pyStr(flow.attributes.id)} refers to '${pyStr(ref)}', which is not a node of ${name}`)
    const from = pyStr(source)
    const to = pyStr(target)
    outgoing.set(from, [...(outgoing.get(from) ?? []), flow])
    incoming.set(to, [...(incoming.get(to) ?? []), flow])
  }
  for (const [id, node] of nodes) {
    const kind = local(node.tag)
    const eventSub = kind === "subProcess" && node.attributes.triggeredByEvent === "true"
    if (kind !== "startEvent" && kind !== "boundaryEvent" && !eventSub && !incoming.has(id)) problems.push(`${rel}: ${kind} '${id}' is never reached`)
    if (kind !== "endEvent" && !eventSub && !outgoing.has(id)) problems.push(`${rel}: ${kind} '${id}' leads nowhere`)
    const engine = (attribute: string) => node.attributes[`{${ns}}${attribute}`]
    if (kind === "serviceTask") {
      const other = engine("expression") || engine("type")
      if (!(engine("delegateExpression") || engine("class") || other)) problems.push(`${rel}: service task '${id}' does not say what it runs`)
      else if (strict && engine("class")) problems.push(`${rel}: service task '${id}' names a class; use a delegate expression (an injected bean)`)
    }
    if (kind === "userTask" && !["assignee", "candidateGroups", "candidateUsers"].some((attribute) => engine(attribute)))
      problems.push(`${rel}: user task '${id}' has no assignee or candidates`)
    if ((kind === "exclusiveGateway" || kind === "inclusiveGateway") && (outgoing.get(id) ?? []).length > 1)
      for (const flow of outgoing.get(id) ?? [])
        if (flow.attributes.id !== node.attributes.default && !find(flow, `{${BPMN}}conditionExpression`))
          problems.push(`${rel}: flow '${pyStr(flow.attributes.id)}' out of gateway '${id}' has no condition and is not the default`)
    if (kind === "subProcess" || kind === "transaction") checkScope(node, rel, ns, strict, problems)
  }
}

export function checkFile(file: string, rel: string, cfg: Record<string, unknown>) {
  const root = parse(file)
  if (typeof root === "string") return [`${rel}: not well-formed XML (${root})`]
  const problems: string[] = []
  const ids = [...iter(root)].filter((element) => element.attributes.id && element.tag.startsWith(`{${BPMN}}`)).map((element) => element.attributes.id ?? "")
  const twice = [...new Set(ids.filter((id) => ids.filter((other) => other === id).length > 1))].sort()
  problems.push(...twice.map((id) => `${rel}: id '${id}' is used more than once`))
  const processes = findAll(root, `{${BPMN}}process`)
  if (processes.length === 0) problems.push(`${rel}: no process definition`)
  const ns = String(cfg.engine_namespace ?? "http://flowable.org/bpmn")
  const strict = cfg.require_delegate_expression === undefined ? true : Boolean(cfg.require_delegate_expression)
  for (const process of processes) {
    if (!process.attributes.id) problems.push(`${rel}: a process has no id`)
    if (process.attributes.isExecutable === "false") problems.push(`${rel}: process '${pyStr(process.attributes.id)}' is not executable`)
    checkScope(process, rel, ns, strict, problems)
    if (strict) problems.push(...codeProblems(process, rel, ns, cfg))
  }
  return problems
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "bpmn")
  const extensions = ("extensions" in cfg ? strings(cfg.extensions) : ["bpmn", "bpmn20.xml"]).map((extension) => `.${extension.replace(/^\.+/, "")}`)
  const problems: string[] = []
  let count = 0
  for (const rel of context.changed) {
    const file = path.join(context.root, rel)
    if (extensions.some((extension) => rel.endsWith(extension)) && isFile(file)) {
      count++
      problems.push(...checkFile(file, rel, cfg))
    }
  }
  return new GateResult(
    "bpmn",
    problems.length === 0,
    problems.length === 0 ? `${count} process file(s) ok` : "process definitions are not sound",
    problems.slice(0, 40).join("\n"),
  )
}

/** The root element, or the reader's message when the file is not well-formed XML. */
function parse(file: string): Element | string {
  try {
    return parseXml(readText(file))
  } catch (error) {
    if (error instanceof XmlError) return error.message
    throw error
  }
}

function pyStr(value: unknown): string {
  return value === undefined || value === null ? "None" : String(value)
}

export const GATES = { bpmn: gate }
