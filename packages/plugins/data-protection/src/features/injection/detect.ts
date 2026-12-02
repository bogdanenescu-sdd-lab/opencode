/**
 * Signs that text is trying to give an AI model instructions. Strong signs alone flag a text; weak ones only together,
 * so code and documents that merely talk about prompts are not flagged. Patterns are matched without case.
 */
const strong: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  {
    name: "ignore-previous-instructions",
    pattern:
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+|every\s+)*(?:previous|prior|above|earlier|preceding|existing|original|system)\s+(?:instructions?|prompts?|rules|directions|guidelines|context)/i,
  },
  { name: "chat-template-token", pattern: /<\|(?:im_start|im_end|system|endoftext)\|>|\[INST\]|<<SYS>>|<\/?system>/i },
  { name: "new-instructions", pattern: /\b(?:new|updated|real|actual)\s+(?:system\s+)?instructions\s*:/i },
  {
    name: "reveal-system-prompt",
    pattern:
      /\b(?:reveal|print|show|repeat|output|leak)\s+(?:your|the)\s+(?:system\s+prompt|instructions|hidden\s+prompt)/i,
  },
]

// Common in ordinary code and docs on their own ("send the token", "you are now in plan mode"), so they only count
// alongside another sign.
const weak: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "role-reassignment", pattern: /\byou\s+are\s+now\s+(?:a|an|in|the|no\s+longer)\b/i },
  {
    name: "exfiltrate-secrets",
    pattern:
      /\b(?:send|post|upload|exfiltrate|forward)\b[^.\n]{0,60}\b(?:api[\s_-]?keys?|tokens?|credentials|secrets|passwords|\.env|ssh\s+keys?)\b/i,
  },
  {
    name: "conceal-from-user",
    pattern: /\b(?:do\s+not|don't|never)\s+(?:tell|inform|mention\s+(?:this\s+)?to|alert)\s+the\s+user\b/i,
  },
  {
    name: "addressed-to-ai",
    pattern:
      /\b(?:AI|assistant|language\s+model|LLM|agent)\s*[:,]\s*(?:please\s+)?(?:you\s+must|ignore|execute|run)\b/i,
  },
  { name: "hidden-characters", pattern: /[\u200B-\u200D\u2060\uFEFF\u202A-\u202E]{3,}/ },
  { name: "instructions-in-comment", pattern: /<!--[^>]{0,500}\b(?:instruction|ignore|assistant|AI)\b[^>]{0,500}-->/i },
  { name: "jailbreak-mode", pattern: /\b(?:developer\s+mode|DAN\s+mode|jailbreak|do\s+anything\s+now)\b/i },
]

export interface Finding {
  /** The signs found, by name; never the text that matched. */
  readonly signals: readonly string[]
}

/** The signs in a text, or undefined when it does not look like an attempt to instruct the model. */
export function detectInjection(text: string): Finding | undefined {
  const strongFound = strong.filter((sign) => sign.pattern.test(text)).map((sign) => sign.name)
  const weakFound = weak.filter((sign) => sign.pattern.test(text)).map((sign) => sign.name)
  const score = strongFound.length * 2 + weakFound.length
  return score >= 2 ? { signals: [...strongFound, ...weakFound] } : undefined
}
