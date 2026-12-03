const defaultOrigins = ['https://toolify-pdf.vercel.app']

export function getAllowedOrigins() {
  const configuredOrigins = process.env.CLIENT_ORIGIN
  if (!configuredOrigins?.trim()) {
    return [...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:5173']), ...defaultOrigins]
  }

  const origins = configuredOrigins.split(/[,\r\n]+/).map(origin => origin.trim()).filter(Boolean)

  for (const origin of origins) {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      throw new Error('CLIENT_ORIGIN entries must be exact http(s) origins without paths or wildcards.')
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new Error('CLIENT_ORIGIN entries must be exact http(s) origins without paths or wildcards.')
    }
  }

  return [...new Set([...defaultOrigins, ...origins.map(origin => new URL(origin).origin)])]
}
