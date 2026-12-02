import { Router } from 'express'
import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizePublicMediaUrl, publicStorageUrl, supabaseAdmin } from '../lib/supabase.js'
import { requireAuth } from '../middleware/auth.js'

const imageTypes = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
])
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, done) => {
    if (imageTypes.has(file.mimetype)) return done(null, true)
    const error = new Error('Choose a JPG, PNG, or WebP image.')
    error.status = 400
    return done(error)
  } })

export const profileRouter = Router()
profileRouter.use(requireAuth)

profileRouter.get('/', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('profiles')
      .select('display_name,avatar_url,bio').eq('id', req.user.id).maybeSingle()
    if (error) throw error
    return res.json({ profile: { display_name: '', avatar_url: '', bio: '', ...data, avatar_url: normalizePublicMediaUrl(data?.avatar_url) } })
  } catch (error) { return next(error) }
})

profileRouter.patch('/', async (req, res, next) => {
  try {
    const parsed = z.object({
      display_name: z.string().trim().max(80),
      avatar_url: z.string().max(1000).optional().default(''),
      bio: z.string().trim().max(500),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Check the profile fields and try again.' })
    const { data, error } = await supabaseAdmin.from('profiles').update(parsed.data)
      .eq('id', req.user.id).select('display_name,avatar_url,bio').single()
    if (error) throw error
    return res.json({ profile: { ...data, avatar_url: normalizePublicMediaUrl(data.avatar_url) } })
  } catch (error) { return next(error) }
})

profileRouter.post('/avatar', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose an image up to 5 MB.' })
    const extension = imageTypes.get(req.file.mimetype)
    const path = `profiles/${req.user.id}/${randomUUID()}.${extension}`
    const { error: uploadError } = await supabaseAdmin.storage.from('blog-media').upload(path, req.file.buffer, {
      contentType: req.file.mimetype, upsert: false,
    })
    if (uploadError) throw uploadError
    const avatar_url = publicStorageUrl('blog-media', path)
    const { data, error } = await supabaseAdmin.from('profiles').update({ avatar_url })
      .eq('id', req.user.id).select('display_name,avatar_url,bio').single()
    if (error) {
      await supabaseAdmin.storage.from('blog-media').remove([path])
      throw error
    }
    return res.status(201).json({ profile: data })
  } catch (error) { return next(error) }
})
