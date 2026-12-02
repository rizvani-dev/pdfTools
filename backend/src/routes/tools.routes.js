import { Router } from 'express'
import multer from 'multer'
import { rateLimit } from 'express-rate-limit'
import { toolifyFilename } from '../lib/filenames.js'
import { inspectPdf, processPdf } from '../services/pdf.service.js'

const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_TOTAL_BYTES = 100 * 1024 * 1024
const MAX_FILES = 20
const boundedMemoryStorage = {
  _handleFile(req, file, callback) {
    const chunks = []
    let fileBytes = 0
    let failed = false
    file.stream.on('data', chunk => {
      fileBytes += chunk.length
      req.uploadBytes = (req.uploadBytes || 0) + chunk.length
      if (!failed && req.uploadBytes > MAX_TOTAL_BYTES) {
        failed = true
        const error = new Error('The combined upload must be 100 MB or smaller.')
        error.code = 'LIMIT_TOTAL_SIZE'
        callback(error)
      } else if (!failed) chunks.push(chunk)
    })
    file.stream.once('error', error => { if (!failed) callback(error) })
    file.stream.once('end', () => {
      if (!failed) callback(null, { buffer: Buffer.concat(chunks), size: fileBytes })
    })
  },
  _removeFile(_req, file, callback) { delete file.buffer; callback(null) },
}
const upload = multer({ storage: boundedMemoryStorage, limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } })
const toolLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false })

let activeJobs = 0
let queuedJobs = 0
const MAX_ACTIVE_JOBS = 2
const MAX_QUEUED_JOBS = 5

function processingSlot(req, res, next) {
  const reserve = () => {
    activeJobs += 1
    let released = false
    req.releaseProcessingSlot = () => {
      if (released) return
      released = true
      activeJobs = Math.max(0, activeJobs - 1)
    }
    res.once('finish', req.releaseProcessingSlot)
    res.once('close', req.releaseProcessingSlot)
  }
  if (activeJobs < MAX_ACTIVE_JOBS) {
    reserve()
    return next()
  }
  if (queuedJobs >= MAX_QUEUED_JOBS) return res.status(503).json({ error: 'The PDF service is busy. Try again in a moment.' })
  queuedJobs += 1
  const started = Date.now()
  const wait = () => {
    if (res.destroyed) { queuedJobs -= 1; return }
    if (activeJobs < MAX_ACTIVE_JOBS) {
      queuedJobs -= 1
      reserve()
      return next()
    }
    if (Date.now() - started > 90_000) {
      queuedJobs -= 1
      return res.status(503).json({ error: 'The PDF service is busy. Try again in a moment.' })
    }
    setTimeout(wait, 150)
  }
  return wait()
}

export const toolsRouter = Router()

toolsRouter.post('/inspect', toolLimiter, processingSlot, upload.array('files', 1), async (req, res, next) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'Choose a PDF to inspect.' })
    return res.json(await inspectPdf(req.files[0]))
  } catch (error) { return next(error) }
})

toolsRouter.post('/:tool', toolLimiter, processingSlot, upload.array('files', MAX_FILES), async (req, res, next) => {
  try {
    const total = (req.files || []).reduce((sum, file) => sum + file.size, 0)
    if (total > MAX_TOTAL_BYTES) return res.status(413).json({ error: 'The combined upload must be 100 MB or smaller.' })
    const result = await processPdf(req.params.tool, req.files, req.body)
    const filename = toolifyFilename(result.filename, { unique: true })
    res.set({
      'Content-Type': result.contentType || 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Output-Filename': encodeURIComponent(filename),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    if (result.targetKb != null) res.set('X-Compression-Target-KB', String(result.targetKb))
    if (result.targetMet != null) res.set('X-Compression-Target-Met', String(result.targetMet))
    return res.send(result.bytes)
  } catch (error) { return next(error) }
})
