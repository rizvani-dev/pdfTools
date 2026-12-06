import { Router } from 'express'
import multer from 'multer'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { toolifyFilename } from '../lib/filenames.js'
import { requireAuth } from '../middleware/auth.js'

// Keep the request limit aligned with the private storage bucket limit so an
// oversized upload is rejected before it is buffered into server memory.
const MAX_SAVED_FILE_BYTES = 50 * 1024 * 1024
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SAVED_FILE_BYTES, files: 1 } })
const savedTypes = new Set(['application/pdf', 'application/zip', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
const allowedTools = new Set(['merge-pdf', 'split-pdf', 'rotate-pdf', 'jpg-to-pdf', 'images-to-pdf', 'compress-pdf', 'watermark-pdf', 'page-numbers', 'extract-pdf-pages', 'delete-pdf-pages', 'organize-pdf', 'pdf-to-text', 'pdf-to-jpg', 'pdf-to-png', 'pdf-to-word', 'word-to-pdf', 'protect-pdf', 'unlock-pdf'])

export const jobsRouter = Router()
jobsRouter.use(requireAuth)

jobsRouter.get('/', async (req, res, next) => {
  try {
    const [{ data, error }, { data: allSizes, error: sizeError }] = await Promise.all([
      supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at')
        .eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(50),
      supabaseAdmin.from('jobs').select('output_bytes').eq('user_id', req.user.id),
    ])
    if (error) throw error
    if (sizeError) throw sizeError
    // Jobs is the source of truth. Avoid turning a healthy file listing into a
    // 500 when an optional quota RPC is missing from an older production DB.
    return res.json({ jobs: data || [], storage_used_bytes: (allSizes || []).reduce((sum, job) => sum + Number(job.output_bytes || 0), 0), storage_limit_bytes: 100 * 1024 * 1024 })
  } catch (error) { return next(error) }
})

jobsRouter.post('/', upload.single('output'), async (req, res, next) => {
  let storagePath
  let reservationId
  let jobInsertAttempted = false
  try {
    const metadata = z.object({
      tool: z.string().refine(value => allowedTools.has(value)),
      output_name: z.string().min(1).max(180),
      output_mime: z.string().refine(value => savedTypes.has(value)),
      input_names: z.preprocess(value => {
        if (typeof value !== 'string') return null
        try { return JSON.parse(value) } catch { return null }
      }, z.array(z.string().max(255)).max(20)),
      input_bytes: z.coerce.number().int().min(0).max(100 * 1024 * 1024),
      idempotency_key: z.uuid().optional(),
    }).safeParse(req.body)
    if (!metadata.success) return res.status(400).json({ error: 'Saved file details are invalid.' })
    const validSignature = req.file && (metadata.data.output_mime === 'application/pdf'
      ? req.file.buffer.subarray(0, 5).toString() === '%PDF-'
      : metadata.data.output_mime === 'text/plain' || req.file.buffer.subarray(0, 2).toString() === 'PK')
    if (!req.file || req.file.mimetype !== metadata.data.output_mime || !validSignature) {
      return res.status(400).json({ error: 'Choose a valid finished file to save.' })
    }
    if (req.file.size > MAX_SAVED_FILE_BYTES) return res.status(413).json({ error: 'This output exceeds the 50 MB per-file limit. Download it to your device instead.' })

    if (metadata.data.idempotency_key) {
      const { data: existing, error: existingError } = await supabaseAdmin.from('jobs')
        .select('id,tool,output_name,output_mime,output_bytes,created_at').eq('user_id', req.user.id)
        .eq('idempotency_key', metadata.data.idempotency_key).maybeSingle()
      if (existingError) throw existingError
      if (existing) return res.json({ job: existing })
    }

    const { data: reservation, error: reservationError } = await supabaseAdmin.rpc('reserve_saved_storage', {
      request_user_id: req.user.id,
      requested_bytes: req.file.size,
    })
    if (reservationError) {
      if (reservationError.message?.includes('storage_quota_exceeded')) {
        return res.status(413).json({ error: 'Your account has reached its 100 MB saved-file limit. Delete a saved file to make room.' })
      }
      throw reservationError
    }
    reservationId = reservation

    const safeOutputName = toolifyFilename(metadata.data.output_name)
    const extension = safeOutputName.includes('.') ? safeOutputName.split('.').pop().toLowerCase() : 'bin'
    storagePath = `${req.user.id}/${randomUUID()}.${extension}`
    const { error: uploadError } = await supabaseAdmin.storage.from('pdf-files').upload(storagePath, req.file.buffer, {
      contentType: metadata.data.output_mime, upsert: false,
    })
    if (uploadError) {
      const status = Number(uploadError.statusCode || uploadError.status)
      await supabaseAdmin.storage.from('pdf-files').remove([storagePath]).catch(() => {})
      await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
      reservationId = null
      if (status === 413) return res.status(413).json({ error: 'Private storage rejected this file because it exceeds the configured size limit. Download it to your device instead.' })
      if (status === 408 || status === 429 || status >= 500) {
        return res.status(503).json({ error: 'Private storage is temporarily unavailable. Your finished download is still ready; please try saving again shortly.' })
      }
      throw uploadError
    }

    const row = {
      user_id: req.user.id,
      tool: metadata.data.tool,
      status: 'completed',
      input_names: metadata.data.input_names,
      input_bytes: metadata.data.input_bytes,
      output_name: safeOutputName,
      output_mime: metadata.data.output_mime,
      output_bytes: req.file.size,
      storage_path: storagePath,
      ...(metadata.data.idempotency_key ? { idempotency_key: metadata.data.idempotency_key } : {}),
    }
    jobInsertAttempted = true
    const { data, error } = await supabaseAdmin.from('jobs').insert(row)
      .select('id,tool,output_name,output_mime,output_bytes,created_at').single()
    if (error) {
      // A previous request may have committed its metadata while its response
      // was interrupted. Reconcile before deleting the uploaded object.
      let lookup = supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at,storage_path').eq('user_id', req.user.id).eq('storage_path', storagePath)
      let { data: existing, error: lookupError } = await lookup.maybeSingle()
      if (!existing && !lookupError && metadata.data.idempotency_key) {
        const byKey = await supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at,storage_path').eq('user_id', req.user.id).eq('idempotency_key', metadata.data.idempotency_key).maybeSingle()
        existing = byKey.data
        lookupError = byKey.error
      }
      if (existing) {
        if (existing.storage_path !== storagePath) await supabaseAdmin.storage.from('pdf-files').remove([storagePath]).catch(() => {})
        await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
        reservationId = null
        return res.status(200).json({ job: existing })
      }
      throw error
    }
    await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
    reservationId = null
    return res.status(201).json({ job: data })
  } catch (error) {
    if (storagePath) {
      let referenced = false
      if (jobInsertAttempted) {
        const { data: saved, error: lookupError } = await supabaseAdmin.from('jobs').select('id').eq('storage_path', storagePath).maybeSingle()
        referenced = Boolean(saved || lookupError)
      }
      if (!referenced) await supabaseAdmin.storage.from('pdf-files').remove([storagePath]).catch(() => {})
    }
    if (reservationId) await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
    return next(error)
  }
})

jobsRouter.get('/:id/download', async (req, res, next) => {
  try {
    const { data: job, error } = await supabaseAdmin.from('jobs').select('output_name,output_mime,storage_path')
      .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (error) throw error
    if (!job?.storage_path) return res.status(404).json({ error: 'Saved file not found.' })
    const { data, error: downloadError } = await supabaseAdmin.storage.from('pdf-files').download(job.storage_path)
    if (downloadError) throw downloadError
    const bytes = Buffer.from(await data.arrayBuffer())
    const outputName = toolifyFilename(job.output_name)
    res.set({
      'Content-Type': job.output_mime || 'application/pdf',
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename="${outputName}"`,
      'X-Output-Filename': encodeURIComponent(outputName),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    return res.send(bytes)
  } catch (error) { return next(error) }
})

jobsRouter.post('/:id/share', async (req, res, next) => {
  try {
    const { data: job, error: jobError } = await supabaseAdmin.from('jobs')
      .select('id,output_name,storage_path').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (jobError) throw jobError
    if (!job?.storage_path) return res.status(404).json({ error: 'Saved file not found.' })
    const token = randomBytes(24).toString('base64url')
    const { error } = await supabaseAdmin.from('file_shares').insert({ token, job_id: job.id, user_id: req.user.id })
    if (error) throw error
    const siteOrigin = (process.env.PUBLIC_SITE_URL || req.get('origin') || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
    return res.status(201).json({ share: { url: `${siteOrigin}/share/${token}` } })
  } catch (error) { return next(error) }
})

jobsRouter.delete('/:id', async (req, res, next) => {
  try {
    const { data: job, error: findError } = await supabaseAdmin.from('jobs').select('id,storage_path')
      .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (findError) throw findError
    if (!job) return res.status(404).json({ error: 'Saved file not found.' })
    const { error } = await supabaseAdmin.from('jobs').delete().eq('id', job.id).eq('user_id', req.user.id)
    if (error) throw error
    // Remove the share row (via FK cascade) before the object, so a live share
    // can never point at a file that this delete has already removed.
    if (job.storage_path) {
      const { error: storageError } = await supabaseAdmin.storage.from('pdf-files').remove([job.storage_path])
      if (storageError) console.error('[jobs] saved file object cleanup failed', storageError)
    }
    return res.status(204).end()
  } catch (error) { return next(error) }
})
