import { Option, Schema } from "effect"

export interface DiscoveredModel {
  /** The ID the server expects in requests. */
  readonly id: string
  readonly name: string
  /** Tokens the server holds for one request, prompt and reply together. Absent when the server does not say. */
  readonly context?: number
  /** Present only when the server describes this model's inputs. */
  readonly vision?: boolean
}

const Count = Schema.NullOr(Schema.Number)

// Servers add their own fields to OpenAI's model list. These are the ones known to carry a context size:
// Unsloth Studio and LM Studio (context_length, loaded_context_length, max_context_length), vLLM (max_model_len),
// llama.cpp (meta.n_ctx_train) and some gateways (context_window).
const RemoteModel = Schema.Struct({
  id: Schema.String,
  display_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  quant: Schema.optionalKey(Schema.NullOr(Schema.String)),
  loaded: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  status: Schema.optionalKey(Schema.NullOr(Schema.Struct({ value: Schema.optionalKey(Schema.String) }))),
  context_length: Schema.optionalKey(Count),
  loaded_context_length: Schema.optionalKey(Count),
  max_model_len: Schema.optionalKey(Count),
  context_window: Schema.optionalKey(Count),
  max_context_length: Schema.optionalKey(Count),
  meta: Schema.optionalKey(Schema.NullOr(Schema.Struct({ n_ctx_train: Schema.optionalKey(Count) }))),
})
type RemoteModel = typeof RemoteModel.Type

const ModelList = Schema.Struct({ data: Schema.Array(Schema.Unknown) })

// llama.cpp's `/props`, which Unsloth Studio also serves: the context each request slot holds, for the model it runs.
const Props = Schema.Struct({
  model_alias: Schema.optionalKey(Schema.NullOr(Schema.String)),
  default_generation_settings: Schema.optionalKey(Schema.NullOr(Schema.Struct({ n_ctx: Schema.optionalKey(Count) }))),
  modalities: Schema.optionalKey(Schema.NullOr(Schema.Struct({ vision: Schema.optionalKey(Schema.Boolean) }))),
})

/**
 * Reads a server's model list, and its `/props` when it has one, into the models to offer. Entries the server
 * describes in a shape this does not know are skipped one by one, so one odd entry does not hide the others.
 */
export function readInventory(input: {
  readonly models: unknown
  readonly props?: unknown
  readonly includeUnloaded: boolean
}): readonly DiscoveredModel[] {
  const list = Schema.decodeUnknownOption(ModelList)(input.models)
  if (Option.isNone(list)) return []
  const remote = list.value.data
    .flatMap((entry) => Option.toArray(Schema.decodeUnknownOption(RemoteModel)(entry)))
    .filter((model) => model.id.length > 0 && (input.includeUnloaded || isLoaded(model)))
  const props = Option.getOrUndefined(Schema.decodeUnknownOption(Props)(input.props))
  // `/props` describes the one model the server runs: the one it names, or the only one listed.
  const described = props?.model_alias ?? (remote.length === 1 ? remote[0]?.id : undefined)
  return remote
    .map((model) => {
      const own = model.id === described ? props : undefined
      const context = firstCount([
        own?.default_generation_settings?.n_ctx,
        model.context_length,
        model.loaded_context_length,
        model.max_model_len,
        model.context_window,
        model.max_context_length,
        model.meta?.n_ctx_train,
      ])
      const vision = own?.modalities?.vision
      return {
        id: model.id,
        name: displayName(model),
        ...(context === undefined ? {} : { context }),
        ...(vision === undefined ? {} : { vision }),
      }
    })
    .toSorted((a, b) => a.id.localeCompare(b.id))
}

// A server that says nothing about loading runs whatever it lists.
function isLoaded(model: RemoteModel) {
  if (model.loaded === false) return false
  const status = model.status?.value
  return status === undefined || status === "loaded"
}

function displayName(model: RemoteModel) {
  const base = model.display_name?.trim() || model.id
  const quant = model.quant?.trim()
  return quant && !base.includes(quant) ? `${base} (${quant})` : base
}

function firstCount(values: ReadonlyArray<number | null | undefined>) {
  return values.find((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0)
}
