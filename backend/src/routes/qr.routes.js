import { randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { publicStorageUrl, supabaseAdmin } from '../lib/supabase.js'
import { requireAuth } from '../middleware/auth.js'

export const qrRouter = Router()
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false })
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter(_req, file, done) {
  done(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
} })
const trackedInput = z.object({
  label: z.string().trim().min(1).max(80),
  kind: z.enum(['link', 'image']),
  destination_url: z.string().url().max(2048),
  image_path: z.string().max(260).optional().default(''),
})

function safeWebUrl(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}

function publicVisitUrl(req, token) {
  const configured = process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`
  const apiOrigin = configured.replace(/\/$/, '').replace(/\/api$/, '')
  return `${apiOrigin}/api/qr/visit/${encodeURIComponent(token)}`
}

qrRouter.post('/images', limiter, requireAuth, imageUpload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG, or WebP image up to 5 MB.' })
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[req.file.mimetype]
    const path = `qr-images/${req.user.id}/${randomUUID()}.${extension}`
    const { error } = await supabaseAdmin.storage.from('blog-media').upload(path, req.file.buffer, {
      contentType: req.file.mimetype, cacheControl: '3600', upsert: false,
    })
    if (error) throw error
    return res.status(201).json({ image_url: publicStorageUrl('blog-media', path), image_path: path })
  } catch (error) { return next(error) }
})

qrRouter.post('/tracked', limiter, requireAuth, async (req, res, next) => {
  try {
    const parsed = trackedInput.safeParse(req.body)
    if (!parsed.success || !safeWebUrl(parsed.data?.destination_url)) return res.status(400).json({ error: 'Enter a valid HTTP or HTTPS destination.' })
    const input = parsed.data
    if (input.kind === 'image' && !input.destination_url.match(/^https?:\/\//i)) return res.status(400).json({ error: 'Enter a public image URL.' })
    if (input.image_path && !input.image_path.startsWith(`qr-images/${req.user.id}/`)) return res.status(400).json({ error: 'This image does not belong to your account.' })
    const token = randomBytes(10).toString('base64url')
    const { data, error } = await supabaseAdmin.from('qr_codes').insert({
      user_id: req.user.id, token, label: input.label, kind: input.kind,
      destination_url: input.destination_url, image_path: input.image_path || null,
    }).select('id,token,label,kind,destination_url,view_count,created_at,image_path').single()
    if (error) throw error
    return res.status(201).json({ code: { ...data, visit_url: publicVisitUrl(req, token) } })
  } catch (error) { return next(error) }
})

qrRouter.get('/mine', limiter, requireAuth, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('qr_codes')
      .select('id,token,label,kind,destination_url,view_count,created_at,image_path')
      .eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const codes = (data || []).map(code => ({ ...code, visit_url: publicVisitUrl(req, code.token) }))
    res.set('Cache-Control', 'private, no-store')
    return res.json({ codes })
  } catch (error) { return next(error) }
})

qrRouter.get('/visit/:token', limiter, async (req, res, next) => {
  try {
    const token = z.string().min(12).max(32).regex(/^[A-Za-z0-9_-]+$/).safeParse(req.params.token)
    if (!token.success) return res.status(404).send('QR code not found.')
    const { data, error } = await supabaseAdmin.from('qr_codes')
      .select('id,destination_url').eq('token', token.data).maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).send('QR code not found.')
    const { error: countError } = await supabaseAdmin.rpc('record_qr_code_view', { qr_code_uuid: data.id })
    if (countError) throw countError
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    return res.redirect(302, data.destination_url)
  } catch (error) { return next(error) }
})

qrRouter.delete('/images', limiter, requireAuth, async (req, res, next) => {
  try {
    const path = z.string().min(1).max(260).safeParse(req.body?.image_path)
    if (!path.success || !path.data.startsWith(`qr-images/${req.user.id}/`)) return res.status(400).json({ error: 'This image does not belong to your account.' })
    const { data: linked, error: lookupError } = await supabaseAdmin.from('qr_codes')
      .select('id').eq('user_id', req.user.id).eq('image_path', path.data).limit(1)
    if (lookupError) throw lookupError
    if (linked?.length) return res.status(409).json({ error: 'This image is used by a tracked QR code.' })
    const { error } = await supabaseAdmin.storage.from('blog-media').remove([path.data])
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})

qrRouter.delete('/:id', limiter, requireAuth, async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id)
    if (!id.success) return res.status(404).json({ error: 'QR code not found.' })
    const { data, error } = await supabaseAdmin.from('qr_codes').delete()
      .eq('id', id.data).eq('user_id', req.user.id).select('image_path').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'QR code not found.' })
    if (data.image_path) {
      const { data: linked, error: lookupError } = await supabaseAdmin.from('qr_codes')
        .select('id').eq('user_id', req.user.id).eq('image_path', data.image_path).limit(1)
      if (lookupError) throw lookupError
      if (!linked?.length) await supabaseAdmin.storage.from('blog-media').remove([data.image_path])
    }
    return res.status(204).end()
  } catch (error) { return next(error) }
})
