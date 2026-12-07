// API list prices in USD per million tokens, to show what the use would cost at pay-as-you-go
// rates. Subscriptions don't bill this way, so it reads as "API value", not money spent.
// Claude: Anthropic's price list (cache writes are 1.25x input for 5 minutes, 2x for an hour).
// OpenAI: its standard tier, short context; a cache write is billed as input.
// Gemini: third-party trackers (Google's page didn't list it); thinking bills as output.

export interface Price { input: number; write5m: number; write1h: number; read: number; output: number }

const claude = (input: number, output: number, read = input / 10): Price => ({ input, write5m: input * 1.25, write1h: input * 2, read, output })
const openai = (input: number, read: number, output: number): Price => ({ input, write5m: input, write1h: input, read, output })
const gemini = openai

/** first match wins, so more specific names come first */
const TABLE: [RegExp, Price][] = [
  [/fable-5-2|mythos-5-2/, claude(8, 40, 0.2)],
  [/fable|mythos/, claude(10, 50)],
  [/opus-5-5/, claude(4, 20, 0.2)],
  [/opus/, claude(5, 25)],
  [/sonnet-5-5/, claude(2, 10, 0.1)],
  [/sonnet-5/, claude(2, 10)],
  [/sonnet/, claude(3, 15)],
  [/haiku-5-5/, claude(0.1, 0.5, 0.01)],
  [/haiku/, claude(1, 5)],
  [/gpt-6\.2-astra/, openai(8, 0.4, 40)],
  [/gpt-6\.[12]-sol/, openai(2, 0.1, 10)],
  [/gpt-6-astra/, openai(10, 1, 50)],
  [/gpt-6\.1-terra/, openai(1, 0.05, 5)],
  [/gpt-6-luna/, openai(0.1, 0.01, 0.5)],
  [/gpt-6-sol/, openai(2, 0.2, 10)],
  [/gpt-5\.6-sol/, openai(5, 0.5, 30)],
  [/gpt-5\.6-terra/, openai(2, 0.2, 12)],
  [/gpt-5\.6-luna/, openai(0.2, 0.02, 1.2)],
  [/gemini-4-neon/, gemini(3, 0.15, 15)],
]

export function priceOf(model: string): Price | null {
  const m = model.toLowerCase()
  return TABLE.find(([re]) => re.test(m))?.[1] ?? null
}

/** cost in USD of [uncached input, cache write 5m, cache write 1h, cache read, output] tokens;
 *  null when the model has no known price */
export function costOf(model: string, t: number[]): number | null {
  const p = priceOf(model)
  if (!p) return null
  return (t[0] * p.input + t[1] * p.write5m + t[2] * p.write1h + t[3] * p.read + t[4] * p.output) / 1e6
}

/** what cache reads saved against paying full input price for the same tokens */
export function cacheSavings(model: string, read: number): number {
  const p = priceOf(model)
  return p ? (read * (p.input - p.read)) / 1e6 : 0
}

/** short display names: claude-opus-5-5 → Opus 5.5, gpt-6.2-astra → GPT-6.2 Astra */
export function modelLabel(model: string): string {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d))?/.exec(model)
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ''}`
  const g = /^gpt-([\d.]+)(?:-([a-z]+))?/.exec(model)
  if (g) return `GPT-${g[1]}${g[2] ? ` ${g[2][0].toUpperCase()}${g[2].slice(1)}` : ''}`
  if (model === 'codex-auto-review') return 'Codex auto-review'
  const m = /^gemini-([\d.]+)-([a-z]+)/.exec(model)
  if (m) return `Gemini ${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1)}`
  if (model === 'antigravity') return 'Antigravity'
  return model
}
