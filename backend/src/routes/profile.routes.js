import { Router } from 'express'
import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizePublicMediaUrl, publicStorageUrl, supabaseAdmin } from '../lib/supabase.js'
import { optionalAuth, requireAuth } from '../middleware/auth.js'
import { notifyUser } from '../services/realtime.js'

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
export const publicProfileRouter = Router()
function html(value) { return String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]) }
function publicShareUrl(req, username) {
  const origin = (process.env.PUBLIC_SITE_URL || req.get('origin') || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
  return `${origin}/u/${encodeURIComponent(username)}`
}
publicProfileRouter.get('/share/:username', async (req, res, next) => {
  try {
    const { data: profile, error } = await supabaseAdmin.from('profiles')
      .select('id,username,display_name,avatar_url,bio,social_links,created_at').eq('username', String(req.params.username).toLowerCase()).maybeSingle()
    if (error) throw error
    if (!profile) return res.status(404).send('Profile not found.')
    const site = (process.env.PUBLIC_SITE_URL || '').replace(/\/$/, '')
    const pageUrl = `${site}/u/${encodeURIComponent(profile.username)}`
    const canonical = publicShareUrl(req, profile.username)
    const name = profile.display_name || profile.username
    const description = profile.bio || `View ${name}'s public profile on Toolify.`
    const image = normalizePublicMediaUrl(profile.avatar_url) || `${site}/toolify-icon-512.png`
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    return res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(name)} (@${html(profile.username)}) · Toolify</title><meta name="description" content="${html(description)}"><meta property="og:type" content="profile"><meta property="og:site_name" content="Toolify"><meta property="og:title" content="${html(name)} (@${html(profile.username)})"><meta property="og:description" content="${html(description)}"><meta property="og:image" content="${html(image)}"><meta property="og:url" content="${html(canonical)}"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="${html(name)} (@${html(profile.username)})"><meta name="twitter:description" content="${html(description)}"><meta name="twitter:image" content="${html(image)}"></head><body style="margin:0;background:#f3f7fc;color:#20364f;font:16px system-ui,sans-serif"><main style="max-width:520px;margin:12vh auto;padding:32px;border:1px solid #dce5ef;border-radius:20px;background:white"><h1>${html(name)}</h1><p>@${html(profile.username)}</p><p>${html(description)}</p><a href="${html(pageUrl)}">View profile on Toolify</a></main></body></html>`)
  } catch (error) { return next(error) }
})
publicProfileRouter.get('/search', async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim().replace(/^@/, '')
    if (query.length < 2) return res.json({ profiles: [] })
    const prefix = query.replace(/[\\%_]/g, char => `\\${char}`)
    const { data, error } = await supabaseAdmin.from('profiles')
      .select('id,username,display_name,avatar_url,bio,created_at').ilike('username', `${prefix}%`).limit(20)
    if (error) throw error
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
    return res.json({ profiles: (data || []).map(profile => ({ ...profile, avatar_url: normalizePublicMediaUrl(profile.avatar_url) })) })
  } catch (error) { return next(error) }
})
publicProfileRouter.get('/public/:username', optionalAuth, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('profiles')
      .select('id,username,display_name,avatar_url,bio,social_links,created_at').eq('username', String(req.params.username).toLowerCase()).maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Profile not found.' })
    const [{ count, error: likesError }, liked] = await Promise.all([
      supabaseAdmin.from('profile_likes').select('*', { count: 'exact', head: true }).eq('profile_id', data.id),
      req.user && req.user.id !== data.id
        ? supabaseAdmin.from('profile_likes').select('profile_id').eq('profile_id', data.id).eq('user_id', req.user.id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    if (likesError) throw likesError
    if (liked.error) throw liked.error
    res.set('Cache-Control', req.user ? 'private, no-store' : 'public, max-age=30, stale-while-revalidate=60')
    const { id, ...profile } = data
    return res.json({ profile: { ...profile, avatar_url: normalizePublicMediaUrl(data.avatar_url), share_url: publicShareUrl(req, data.username), likes: count || 0, liked: Boolean(liked.data), is_own_profile: req.user?.id === id } })
  } catch (error) { return next(error) }
})

publicProfileRouter.put('/public/:username/like', requireAuth, async (req, res, next) => {
  try {
    const parsed = z.object({ liked: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Choose whether to like this profile.' })
    const { data: profile, error: profileError } = await supabaseAdmin.from('profiles')
      .select('id').eq('username', String(req.params.username).toLowerCase()).maybeSingle()
    if (profileError) throw profileError
    if (!profile) return res.status(404).json({ error: 'Profile not found.' })
    if (profile.id === req.user.id) return res.status(400).json({ error: 'You cannot like your own profile.' })
    if (parsed.data.liked) {
      const { data: previous, error: previousError } = await supabaseAdmin.from('profile_likes').select('user_id').eq('profile_id', profile.id).eq('user_id', req.user.id).maybeSingle()
      if (previousError) throw previousError
      const { error } = await supabaseAdmin.from('profile_likes').upsert({ profile_id: profile.id, user_id: req.user.id }, { onConflict: 'profile_id,user_id', ignoreDuplicates: true })
      if (error) throw error
      if (!previous) {
        const { data: actor } = await supabaseAdmin.from('profiles').select('username,display_name').eq('id', req.user.id).maybeSingle()
        await notifyUser(supabaseAdmin, profile.id, { type: 'profile_like', title: 'New profile like', body: `${actor?.display_name || actor?.username || 'Someone'} liked your profile.`, href: '/profile' })
      }
    } else {
      const { error } = await supabaseAdmin.from('profile_likes').delete().eq('profile_id', profile.id).eq('user_id', req.user.id)
      if (error) throw error
    }
    const { count, error } = await supabaseAdmin.from('profile_likes').select('*', { count: 'exact', head: true }).eq('profile_id', profile.id)
    if (error) throw error
    return res.json({ liked: parsed.data.liked, likes: count || 0 })
  } catch (error) { return next(error) }
})
profileRouter.use(requireAuth)

profileRouter.get('/', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('profiles')
      .select('display_name,avatar_url,bio,username,social_links,created_at').eq('id', req.user.id).maybeSingle()
    if (error) throw error
    return res.json({ profile: { display_name: '', avatar_url: '', bio: '', ...data, avatar_url: normalizePublicMediaUrl(data?.avatar_url), share_url: publicShareUrl(req, data?.username) } })
  } catch (error) { return next(error) }
})

profileRouter.get('/likes', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('profile_likes')
      .select('user_id,created_at')
      .eq('profile_id', req.user.id).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const ids = (data || []).map(item => item.user_id)
    const { data: profiles, error: profileError } = ids.length
      ? await supabaseAdmin.from('profiles').select('id,username,display_name,avatar_url').in('id', ids)
      : { data: [], error: null }
    if (profileError) throw profileError
    const byId = new Map((profiles || []).map(profile => [profile.id, profile]))
    return res.json({ likes: (data || []).map(item => ({ ...byId.get(item.user_id), avatar_url: normalizePublicMediaUrl(byId.get(item.user_id)?.avatar_url), created_at: item.created_at })).filter(item => item.username) })
  } catch (error) { return next(error) }
})

profileRouter.patch('/', async (req, res, next) => {
  try {
    const parsed = z.object({
      display_name: z.string().trim().max(80),
      avatar_url: z.string().max(1000).optional().default(''),
      bio: z.string().trim().max(500),
      username: z.string().trim().toLowerCase().min(3).max(30).regex(/^[a-z0-9_]+$/),
      social_links: z.object({
        website: z.string().trim().max(300).default(''),
        instagram: z.string().trim().max(300).default(''),
        facebook: z.string().trim().max(300).default(''),
        x: z.string().trim().max(300).default(''),
        linkedin: z.string().trim().max(300).default(''),
        github: z.string().trim().max(300).default(''),
        youtube: z.string().trim().max(300).default(''),
      }).optional().default({}),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Check the profile fields and try again.' })
    for (const value of Object.values(parsed.data.social_links)) {
      if (!value) continue
      try { if (!['http:', 'https:'].includes(new URL(value).protocol)) throw new Error() }
      catch { return res.status(400).json({ error: 'Social links must be valid http or https URLs.' }) }
    }
    const { data, error } = await supabaseAdmin.from('profiles').update(parsed.data)
      .eq('id', req.user.id).select('display_name,avatar_url,bio,username,social_links,created_at').single()
    if (error?.code === '23505') return res.status(409).json({ error: 'That username is already in use. Choose another one.' })
    if (error) throw error
    return res.json({ profile: { ...data, avatar_url: normalizePublicMediaUrl(data.avatar_url), share_url: publicShareUrl(req, data.username) } })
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
      .eq('id', req.user.id).select('display_name,avatar_url,bio,username,social_links,created_at').single()
    if (error) {
      await supabaseAdmin.storage.from('blog-media').remove([path])
      throw error
    }
    return res.status(201).json({ profile: { ...data, share_url: publicShareUrl(req, data.username) } })
  } catch (error) { return next(error) }
})
