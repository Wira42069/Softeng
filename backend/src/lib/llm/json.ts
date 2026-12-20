import { z } from 'zod'
import { ProviderError } from './types.js'

/** JSON Schema as providers expect it: no $schema key. */
export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema) as Record<string, unknown>
  delete out.$schema
  return out
}

/** Accepts a reply wrapped in prose or a code fence, as pasted and CLI replies often are. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = (fenced?.[1] ?? text).trim()
  const start = body.search(/[[{]/)
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'))
  if (start === -1 || end < start) throw new ProviderError('The reply contains no JSON.', null, 422)
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    throw new ProviderError('The reply’s JSON could not be read. It may have been cut off.', null, 422)
  }
}

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new ProviderError(
    `The reply does not have the expected shape${issue ? ` (${issue.path.join('.') || 'top level'}: ${issue.message})` : ''}.`,
    null,
    422,
  )
}

/** Spells the shape out in the system prompt, for providers without a native JSON mode. */
export function jsonInstruction(schema: z.ZodType): string {
  return `\n\nAnswer with one JSON value only, no prose and no code fence. It must match this JSON Schema:\n${JSON.stringify(jsonSchema(schema))}`
}
