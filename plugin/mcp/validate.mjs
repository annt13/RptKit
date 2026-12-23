// The part of JSON Schema the tool definitions use, with messages a model can act on.
export function validate(value, schema, at = 'arguments') {
  if (schema.anyOf) {
    const byOp = schema.anyOf.find((s) => s.properties?.op && s.properties.op.const === value?.op)
    if (!byOp) return `${at}.op: unknown op ${JSON.stringify(value?.op)}. Valid: ${schema.anyOf.map((s) => s.properties.op.const).join(', ')}`
    return validate(value, byOp, at)
  }
  if (schema.const !== undefined) return value === schema.const ? null : `${at} must be ${JSON.stringify(schema.const)}`
  const type = schema.type
  const ok = type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
    : type === 'array' ? Array.isArray(value)
    : type === 'integer' ? Number.isInteger(value)
    : type === undefined || typeof value === type
  if (!ok) return `${at} must be ${type === 'object' ? 'an object' : type === 'array' ? 'an array' : type === 'integer' ? 'an integer' : `a ${type}`}`
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(', ')}`
  if (type === 'array') {
    if (schema.maxItems && value.length > schema.maxItems) return `${at} takes at most ${schema.maxItems} items`
    for (let i = 0; i < value.length && schema.items; i++) {
      const bad = validate(value[i], schema.items, `${at}[${i}]`)
      if (bad) return bad
    }
  }
  if (type === 'object' && schema.properties) {
    for (const key of schema.required ?? []) if (value[key] === undefined) return `${at}.${key} is required`
    for (const [key, v] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) {
        if (schema.additionalProperties === false) return `${at}.${key} is not a known property`
        continue
      }
      const bad = validate(v, schema.properties[key], `${at}.${key}`)
      if (bad) return bad
    }
  }
  return null
}
