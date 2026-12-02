import { ZodError } from 'zod'

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source])
    if (!result.success) {
      const details = result.error.issues.map(issue => issue.message)
      return res.status(400).json({ error: details[0] || 'Invalid request.', details })
    }
    req[source] = result.data
    return next()
  }
}

export function errorHandler(error, _req, res, _next) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: error.issues[0]?.message || 'Invalid request.' })
  }
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The uploaded file exceeds its size limit.' })
  if (error.code === 'LIMIT_TOTAL_SIZE') return res.status(413).json({ error: 'The combined upload must be 100 MB or smaller.' })
  if (error.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: 'Too many files were uploaded.' })
  if (error.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Unexpected file field.' })
  if (error.status && error.status < 500) return res.status(error.status).json({ error: error.message })
  console.error('[api]', error)
  return res.status(500).json({ error: 'The server could not complete this request.' })
}
