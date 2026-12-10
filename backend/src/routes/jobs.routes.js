import { Router } from 'express'
import multer from 'multer'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { toolifyFilename } from '../lib/filenames.js'
import { requireAuth } from '../middleware/auth.js'
import { deleteDriveFile, getDriveConnection, renameDriveFile, uploadDriveFile } from '../services/google-drive.js'
import { downloadSavedFile } from '../services/saved-files.js'

// Keep the request limit aligned with the private storage bucket limit so an
// oversized upload is rejected before it is buffered into server memory.
const MAX_SAVED_FILE_BYTES = 50 * 1024 * 1024
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SAVED_FILE_BYTES, files: 1 } })
const savedTypes = new Set(['application/pdf', 'application/zip', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
const allowedTools = new Set(['merge-pdf', 'split-pdf', 'rotate-pdf', 'jpg-to-pdf', 'images-to-pdf', 'compress-pdf', 'watermark-pdf', 'page-numbers', 'extract-pdf-pages', 'delete-pdf-pages', 'organize-pdf', 'pdf-to-text', 'pdf-to-jpg', 'pdf-to-png', 'pdf-to-word', 'word-to-pdf', 'protect-pdf', 'unlock-pdf'])

export const jobsRouter = Router()
jobsRouter.use(requireAuth)

jobsRouter.get('/', async (req, res, next) => {
  let stage = 'read jobs'
  try {
    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1))
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50))
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80).replace(/[(),]/g, ' ') : ''
    const provider = ['local', 'google_drive'].includes(req.query.provider) ? req.query.provider : ''
    const sort = req.query.sort === 'name' ? 'output_name' : req.query.sort === 'size' ? 'output_bytes' : 'created_at'
    let query = supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at,storage_provider', { count: 'exact' }).eq('user_id', req.user.id)
    if (provider) query = query.eq('storage_provider', provider)
    if (search) query = query.ilike('output_name', `%${search}%`)
    query = query.order(sort, { ascending: req.query.direction === 'asc' }).range((page - 1) * limit, page * limit - 1)
    const [jobsResult, analyticsResult, connectionResult] = await Promise.allSettled([
      query,
      supabaseAdmin.rpc('get_storage_analytics', { request_user_id: req.user.id }),
      getDriveConnection(req.user.id),
    ])
    if (jobsResult.status === 'rejected') throw jobsResult.reason
    const { data, error, count } = jobsResult.value
    if (error) throw error
    const { data: analytics, error: analyticsError } = analyticsResult.status === 'fulfilled'
      ? analyticsResult.value
      : { data: null, error: analyticsResult.reason }
    if (analyticsError && !/get_storage_analytics|function.*not found|schema cache/i.test(analyticsError.message || '')) throw analyticsError
    if (connectionResult.status === 'rejected') console.warn('[jobs] Drive connection status unavailable', connectionResult.reason?.code)
    const connection = connectionResult.status === 'fulfilled' ? connectionResult.value : null
    const totals = analytics || { local_used_bytes: 0, local_file_count: 0, google_drive_used_bytes: 0, google_drive_file_count: 0, combined_managed_bytes: 0, combined_file_count: 0 }
    const ids = (data || []).map(job => job.id)
    stage = 'read share links'
    let shares = []
    if (ids.length) {
      let shareResult = await supabaseAdmin.from('file_shares').select('token,job_id,click_count,created_at').eq('user_id', req.user.id).in('job_id', ids).order('created_at', { ascending: true })
      // Older production databases may not yet have the optional analytics column.
      // Keep saved files visible while returning zero clicks until the migration is applied.
      if (shareResult.error && /click_count|column/i.test(shareResult.error.message || '')) {
        console.warn('[jobs] file_shares.click_count is missing; apply the share analytics migration')
        shareResult = await supabaseAdmin.from('file_shares').select('token,job_id,created_at').eq('user_id', req.user.id).in('job_id', ids).order('created_at', { ascending: true })
        if (!shareResult.error) shareResult.data = (shareResult.data || []).map(share => ({ ...share, click_count: 0 }))
      }
      if (shareResult.error && /file_shares|schema cache|relation .* does not exist/i.test(shareResult.error.message || '')) {
        console.error('[jobs] share metadata is unavailable; apply the social schema migration', shareResult.error.code)
      } else if (shareResult.error) throw shareResult.error
      shares = shareResult.data || []
    }
    const shareByJob = new Map((shares || []).map(share => [share.job_id, share]))
    return res.json({ jobs: (data || []).map(job => ({ ...job, storage_provider: job.storage_provider || 'local', share: shareByJob.get(job.id) || null })),
      pagination: { page, limit, total: count || 0, pages: Math.ceil((count || 0) / limit) },
      storage: { ...totals, local_remaining_bytes: Math.max(0, 100 * 1024 * 1024 - Number(totals.local_used_bytes || 0)), local_limit_bytes: 100 * 1024 * 1024 },
      storage_used_bytes: Number(totals.local_used_bytes || 0), storage_limit_bytes: 100 * 1024 * 1024, drive_connection: connection })
  } catch (error) {
    console.error(`[jobs] ${stage} failed`, { code: error.code, message: error.message })
    return next(error)
  }
})

jobsRouter.post('/', upload.single('output'), async (req, res, next) => {
  let storagePath
  let driveFileId
  let storageProvider = 'local'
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
        .select('id,tool,output_name,output_mime,output_bytes,created_at,storage_provider').eq('user_id', req.user.id)
        .eq('idempotency_key', metadata.data.idempotency_key).maybeSingle()
      if (existingError) throw existingError
      if (existing) return res.json({ job: existing })
    }

    const safeOutputName = toolifyFilename(metadata.data.output_name)
    const { data: driveConnection, error: driveConnectionError } = await supabaseAdmin.from('google_drive_connections').select('storage_preference').eq('user_id', req.user.id).maybeSingle()
    if (driveConnectionError) throw driveConnectionError
    const preference = driveConnection?.storage_preference || 'auto'
    let quotaExceeded = false
    if (preference !== 'google_drive') {
      const { data: reservation, error: reservationError } = await supabaseAdmin.rpc('reserve_saved_storage', { request_user_id: req.user.id, requested_bytes: req.file.size })
      if (reservationError) {
        if (reservationError.message?.includes('storage_quota_exceeded')) quotaExceeded = true
        else throw reservationError
      } else reservationId = reservation
    }
    if (preference === 'google_drive' || (quotaExceeded && preference === 'auto' && driveConnection)) {
      storageProvider = 'google_drive'
      const uploaded = await uploadDriveFile(req.user.id, req.file, safeOutputName)
      driveFileId = uploaded.id
    } else {
      if (quotaExceeded) return res.status(413).json({ error: 'Your local saved-file space is full. Connect Google Drive or delete a saved file to make room.' })
      const extension = safeOutputName.includes('.') ? safeOutputName.split('.').pop().toLowerCase() : 'bin'
      storagePath = `${req.user.id}/${randomUUID()}.${extension}`
      const { error: uploadError } = await supabaseAdmin.storage.from('pdf-files').upload(storagePath, req.file.buffer, { contentType: metadata.data.output_mime, upsert: false })
      if (uploadError) {
        const status = Number(uploadError.statusCode || uploadError.status)
        await supabaseAdmin.storage.from('pdf-files').remove([storagePath]).catch(() => {})
        if (reservationId) await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
        reservationId = null
        if (status === 413) return res.status(413).json({ error: 'Private storage rejected this file because it exceeds the configured size limit. Download it to your device instead.' })
        if (status === 408 || status === 429 || status >= 500) return res.status(503).json({ error: 'Private storage is temporarily unavailable. Your finished download is still ready; please try saving again shortly.' })
        throw uploadError
      }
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
      storage_path: storagePath || null,
      storage_provider: storageProvider,
      google_drive_file_id: driveFileId || null,
      ...(metadata.data.idempotency_key ? { idempotency_key: metadata.data.idempotency_key } : {}),
    }
    jobInsertAttempted = true
    const { data, error } = await supabaseAdmin.from('jobs').insert(row)
      .select('id,tool,output_name,output_mime,output_bytes,created_at,storage_provider').single()
    if (error) {
      // A previous request may have committed its metadata while its response
      // was interrupted. Reconcile before deleting the uploaded object.
      let lookup = supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at,storage_path,google_drive_file_id,storage_provider').eq('user_id', req.user.id)
      if (driveFileId) lookup = lookup.eq('google_drive_file_id', driveFileId)
      else lookup = lookup.eq('storage_path', storagePath)
      let { data: existing, error: lookupError } = await lookup.maybeSingle()
      if (!existing && !lookupError && metadata.data.idempotency_key) {
        const byKey = await supabaseAdmin.from('jobs').select('id,tool,output_name,output_mime,output_bytes,created_at,storage_path,google_drive_file_id,storage_provider').eq('user_id', req.user.id).eq('idempotency_key', metadata.data.idempotency_key).maybeSingle()
        existing = byKey.data
        lookupError = byKey.error
      }
      if (existing) {
        if (driveFileId && existing.google_drive_file_id !== driveFileId) await deleteDriveFile(req.user.id, driveFileId).catch(() => {})
        if (storagePath && existing.storage_path !== storagePath) await supabaseAdmin.storage.from('pdf-files').remove([storagePath]).catch(() => {})
        await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
        reservationId = null
        return res.status(200).json({ job: existing })
      }
      throw error
    }
    if (reservationId) await supabaseAdmin.rpc('release_saved_storage', { reservation_uuid: reservationId }).catch(() => {})
    reservationId = null
    return res.status(201).json({ job: data })
  } catch (error) {
    if (driveFileId) {
      let referenced = false
      if (jobInsertAttempted) {
        const { data: saved, error: lookupError } = await supabaseAdmin.from('jobs').select('id').eq('user_id', req.user.id).eq('google_drive_file_id', driveFileId).maybeSingle()
        referenced = Boolean(saved || lookupError)
      }
      if (!referenced) await deleteDriveFile(req.user.id, driveFileId).catch(() => {})
    }
    if (storagePath) {
      let referenced = false
      if (jobInsertAttempted) {
        const { data: saved, error: lookupError } = await supabaseAdmin.from('jobs').select('id').eq('user_id', req.user.id).eq('storage_path', storagePath).maybeSingle()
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
    const { data: job, error } = await supabaseAdmin.from('jobs').select('output_name,output_mime,storage_path,storage_provider,google_drive_file_id')
      .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (error) throw error
    if (!job || (job.storage_provider === 'google_drive' ? !job.google_drive_file_id : !job.storage_path)) return res.status(404).json({ error: 'Saved file not found.' })
    const bytes = await downloadSavedFile(req.user.id, job)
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
      .select('id,output_name,storage_path,storage_provider,google_drive_file_id').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (jobError) throw jobError
    if (!job || (job.storage_provider === 'google_drive' ? !job.google_drive_file_id : !job.storage_path)) return res.status(404).json({ error: 'Saved file not found.' })
    const { data: existing, error: existingError } = await supabaseAdmin.from('file_shares').select('token,click_count,created_at').eq('job_id', job.id).eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (existingError) throw existingError
    const siteOrigin = (process.env.PUBLIC_SITE_URL || req.get('origin') || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
    if (existing) return res.json({ share: { ...existing, url: `${siteOrigin}/share/${existing.token}` } })
    const token = randomBytes(24).toString('base64url')
    const { data: created, error } = await supabaseAdmin.from('file_shares').insert({ token, job_id: job.id, user_id: req.user.id }).select('token,click_count,created_at').single()
    if (error) throw error
    return res.status(201).json({ share: { ...created, url: `${siteOrigin}/share/${token}` } })
  } catch (error) { return next(error) }
})

jobsRouter.delete('/:id/share', async (req, res, next) => {
  try {
    const { data: job, error: jobError } = await supabaseAdmin.from('jobs').select('id')
      .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (jobError) throw jobError
    if (!job) return res.status(404).json({ error: 'Saved file not found.' })
    const { error } = await supabaseAdmin.from('file_shares').delete()
      .eq('job_id', job.id).eq('user_id', req.user.id)
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})

jobsRouter.delete('/:id', async (req, res, next) => {
  try {
    const { data: job, error: findError } = await supabaseAdmin.from('jobs').select('id,storage_path,storage_provider,google_drive_file_id')
      .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (findError) throw findError
    if (!job) return res.status(404).json({ error: 'Saved file not found.' })
    const { error } = await supabaseAdmin.from('jobs').delete().eq('id', job.id).eq('user_id', req.user.id)
    if (error) throw error
    // Deleting metadata cascades its share link before touching remote bytes.
    // A provider outage may leave an unlisted orphan, but never a live broken link.
    if (job.storage_provider === 'google_drive' && job.google_drive_file_id) await deleteDriveFile(req.user.id, job.google_drive_file_id).catch(error => console.error('[jobs] Drive file cleanup failed', error.message))
    if (job.storage_provider !== 'google_drive' && job.storage_path) {
      const { error: storageError } = await supabaseAdmin.storage.from('pdf-files').remove([job.storage_path])
      if (storageError) console.error('[jobs] saved file object cleanup failed', storageError)
    }
    return res.status(204).end()
  } catch (error) { return next(error) }
})

jobsRouter.patch('/:id', async (req, res, next) => {
  try {
    const parsed = z.object({ output_name: z.string().trim().min(1).max(180) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Enter a file name up to 180 characters.' })
    const { data: job, error: findError } = await supabaseAdmin.from('jobs').select('id,output_name,storage_provider,google_drive_file_id').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle()
    if (findError) throw findError
    if (!job) return res.status(404).json({ error: 'Saved file not found.' })
    const outputName = toolifyFilename(parsed.data.output_name)
    if (job.storage_provider === 'google_drive') await renameDriveFile(req.user.id, job.google_drive_file_id, outputName)
    const { data, error } = await supabaseAdmin.from('jobs').update({ output_name: outputName }).eq('id', job.id).eq('user_id', req.user.id).select('id,output_name').single()
    if (error) throw error
    return res.json({ job: data })
  } catch (error) { return next(error) }
})
