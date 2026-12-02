export function getAllowedOrigins() {
  const configuredOrigins = process.env.CLIENT_ORIGIN
  if (!configuredOrigins?.trim()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('CLIENT_ORIGIN must contain the allowed frontend origin(s) in production.')
    }
    return ['http://localhost:5173']
  }

  const origins = configuredOrigins.split(',').map(origin => origin.trim()).filter(Boolean)
  if (!origins.length) throw new Error('CLIENT_ORIGIN must contain at least one valid origin.')

  for (const origin of origins) {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      throw new Error('CLIENT_ORIGIN entries must be exact http(s) origins without paths or wildcards.')
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new Error('CLIENT_ORIGIN entries must be exact http(s) origins without paths or wildcards.')
    }
  }

  return origins
}
