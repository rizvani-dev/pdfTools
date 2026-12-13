import { Router } from 'express'
import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { optimizeBlogImage } from '../lib/blog-images.js'
import { cleanBlogHtml } from '../lib/blog-content.js'
import { normalizePublicMediaUrl, publicStorageUrl, supabaseAdmin } from '../lib/supabase.js'
import { requireAdmin, requireAuth } from '../middleware/auth.js'
import { deleteDriveFile, revokeDriveConnection } from '../services/google-drive.js'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, done) => {
    if (imageTypes.has(file.mimetype)) return done(null, true)
    const error = new Error('Choose a JPG, PNG, or WebP image up to 8 MB.')
    error.status = 400
    return done(error)
  } })

export const adminRouter = Router()
adminRouter.use(requireAuth, requireAdmin)

adminRouter.get('/', async (_req, res, next) => {
  try {
    const [users, posts, comments, ads] = await Promise.all([
      supabaseAdmin.from('profiles').select('id,email,role,display_name,avatar_url,bio,created_at').order('created_at', { ascending: false }).limit(1000),
      supabaseAdmin.from('blog_posts').select('id,title,slug,excerpt,content,status,published_at,created_at,thumbnail_url,tags').order('created_at', { ascending: false }).limit(500),
      supabaseAdmin.from('blog_comments').select('id,post_id,user_id,body,approved,created_at').order('created_at', { ascending: false }).limit(1000),
      supabaseAdmin.from('homepage_ads').select('*').order('starts_at', { ascending: false }).limit(200),
    ])
    for (const result of [users, posts, comments, ads]) if (result.error) throw result.error
    const commentUserIds = [...new Set((comments.data || []).map(comment => comment.user_id))]
    let commentProfiles = []
    if (commentUserIds.length) {
      const { data, error } = await supabaseAdmin.from('profiles').select('id,display_name,avatar_url,email').in('id', commentUserIds)
      if (error) throw error
      commentProfiles = data || []
    }
    const commentAuthors = new Map(commentProfiles.map(profile => [profile.id, profile]))
    return res.json({
      users: (users.data || []).map(user => ({ ...user, avatar_url: normalizePublicMediaUrl(user.avatar_url) })),
      posts: (posts.data || []).map(post => ({ ...post, content: cleanBlogHtml(post.content), thumbnail_url: normalizePublicMediaUrl(post.thumbnail_url) })),
      comments: (comments.data || []).map(comment => {
        const author = commentAuthors.get(comment.user_id)
        return { ...comment, author_name: author?.display_name || author?.email || 'Reader', avatar_url: normalizePublicMediaUrl(author?.avatar_url) }
      }),
      ads: (ads.data || []).map(ad => ({ ...ad, image_url: normalizePublicMediaUrl(ad.image_url) })),
    })
  } catch (error) { return next(error) }
})

const postSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  excerpt: z.string().trim().max(300).default(''),
  content: z.string().min(1).max(30000),
  status: z.enum(['draft', 'published']),
  thumbnail_url: z.string().max(1200).refine(value => !value || /^https?:\/\//i.test(value), 'Thumbnail URL must use HTTPS or HTTP.').nullable().optional().default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
})

adminRouter.post('/posts', async (req, res, next) => {
  try {
    const parsed = postSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the post fields.' })
    const value = parsed.data
    const now = new Date().toISOString()
    const { data, error } = await supabaseAdmin.from('blog_posts').insert({
      ...value,
      content: cleanBlogHtml(value.content),
      thumbnail_url: value.thumbnail_url || null,
      author_id: req.user.id,
      published_at: value.status === 'published' ? now : null,
    }).select('*').single()
    if (error) throw error
    return res.status(201).json({ post: { ...data, content: cleanBlogHtml(data.content) } })
  } catch (error) { return next(error) }
})

adminRouter.put('/posts/:id', async (req, res, next) => {
  try {
    const parsed = postSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the post fields.' })
    const { data: existing, error: readError } = await supabaseAdmin.from('blog_posts').select('published_at')
      .eq('id', req.params.id).maybeSingle()
    if (readError) throw readError
    if (!existing) return res.status(404).json({ error: 'Post not found.' })
    const value = parsed.data
    const { data, error } = await supabaseAdmin.from('blog_posts').update({
      ...value,
      content: cleanBlogHtml(value.content),
      thumbnail_url: value.thumbnail_url || null,
      updated_at: new Date().toISOString(),
      published_at: value.status === 'published' ? (existing.published_at || new Date().toISOString()) : null,
    }).eq('id', req.params.id).select('*').single()
    if (error) throw error
    return res.json({ post: { ...data, content: cleanBlogHtml(data.content) } })
  } catch (error) { return next(error) }
})

adminRouter.delete('/posts/:id', async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin.from('blog_posts').delete().eq('id', req.params.id)
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})

adminRouter.post('/media', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose an image up to 8 MB.' })
    let image
    try { image = await optimizeBlogImage(req.file.buffer) }
    catch { return res.status(400).json({ error: 'This image could not be decoded. Choose a valid JPG, PNG, or WebP image.' }) }
    const path = `blog/${req.user.id}/${randomUUID()}.webp`
    const { error } = await supabaseAdmin.storage.from('blog-media').upload(path, image.bytes, {
      contentType: 'image/webp', upsert: false,
    })
    if (error) throw error
    return res.status(201).json({ url: publicStorageUrl('blog-media', path), width: image.width, height: image.height, format: 'webp' })
  } catch (error) { return next(error) }
})

const adSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(500),
  image_url: z.string().url().max(1200).refine(value => /^https?:\/\//i.test(value), 'Choose a valid ad image.'),
  image_path: z.string().regex(/^ads\/[0-9a-f-]{36}\/[a-z0-9-]+\.webp$/i, 'Upload the advertisement image again.'),
  affiliate_url: z.string().url().max(1200).refine(value => /^https:\/\//i.test(value), 'Affiliate links must use HTTPS.'),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }),
}).superRefine((value, context) => {
  if (Date.parse(value.ends_at) <= Date.parse(value.starts_at)) {
    context.addIssue({ code: 'custom', path: ['ends_at'], message: 'The end date must be after the start date.' })
  }
})

async function removeAdImage(path) {
  if (!path || !path.startsWith('ads/')) return
  const { error } = await supabaseAdmin.storage.from('blog-media').remove([path])
  if (error) console.warn('[admin] could not remove old ad image', error.message)
}

adminRouter.post('/ads/media', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose an image up to 8 MB.' })
    let image
    try { image = await optimizeBlogImage(req.file.buffer, 900, 76) }
    catch { return res.status(400).json({ error: 'This image could not be decoded. Choose a valid JPG, PNG, or WebP image.' }) }
    const path = `ads/${req.user.id}/${randomUUID()}.webp`
    const { error } = await supabaseAdmin.storage.from('blog-media').upload(path, image.bytes, { contentType: 'image/webp', upsert: false })
    if (error) throw error
    return res.status(201).json({ image_url: publicStorageUrl('blog-media', path), image_path: path, width: image.width, height: image.height })
  } catch (error) { return next(error) }
})

adminRouter.post('/ads', async (req, res, next) => {
  try {
    const parsed = adSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the advertisement details.' })
    const { data, error } = await supabaseAdmin.from('homepage_ads').insert({ ...parsed.data, created_by: req.user.id })
      .select('*').single()
    if (error) throw error
    return res.status(201).json({ ad: { ...data, image_url: normalizePublicMediaUrl(data.image_url) } })
  } catch (error) { return next(error) }
})

adminRouter.put('/ads/:id', async (req, res, next) => {
  try {
    const parsed = adSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the advertisement details.' })
    const { data: previous, error: readError } = await supabaseAdmin.from('homepage_ads').select('image_path').eq('id', req.params.id).maybeSingle()
    if (readError) throw readError
    if (!previous) return res.status(404).json({ error: 'Advertisement not found.' })
    const { data, error } = await supabaseAdmin.from('homepage_ads').update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', req.params.id).select('*').single()
    if (error) throw error
    if (previous.image_path !== data.image_path) await removeAdImage(previous.image_path)
    return res.json({ ad: { ...data, image_url: normalizePublicMediaUrl(data.image_url) } })
  } catch (error) { return next(error) }
})

adminRouter.delete('/ads/:id', async (req, res, next) => {
  try {
    const { data: ad, error: readError } = await supabaseAdmin.from('homepage_ads').select('image_path').eq('id', req.params.id).maybeSingle()
    if (readError) throw readError
    if (!ad) return res.status(404).json({ error: 'Advertisement not found.' })
    const { error } = await supabaseAdmin.from('homepage_ads').delete().eq('id', req.params.id)
    if (error) throw error
    await removeAdImage(ad.image_path)
    return res.status(204).end()
  } catch (error) { return next(error) }
})

adminRouter.put('/users/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id)
    const parsed = z.object({ display_name: z.string().trim().max(80), bio: z.string().trim().max(500) }).safeParse(req.body)
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Check the account profile fields.' })
    const { data, error } = await supabaseAdmin.from('profiles').update(parsed.data).eq('id', id.data)
      .select('id,email,role,display_name,avatar_url,bio,created_at').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Account not found.' })
    return res.json({ user: { ...data, avatar_url: normalizePublicMediaUrl(data.avatar_url) } })
  } catch (error) { return next(error) }
})

adminRouter.delete('/users/:id', async (req, res, next) => {
  try {
    const parsedId = z.string().uuid().safeParse(req.params.id)
    if (!parsedId.success) return res.status(400).json({ error: 'Choose a valid account.' })
    const userId = parsedId.data
    if (userId === req.user.id) return res.status(400).json({ error: 'You cannot delete the account you are currently using.' })

    const { data: jobs, error: jobsError } = await supabaseAdmin.from('jobs').select('storage_path,storage_provider,google_drive_file_id').eq('user_id', userId)
    if (jobsError) throw jobsError
    const pdfPaths = [...new Set((jobs || []).map(job => job.storage_path).filter(Boolean))]
    for (const job of (jobs || []).filter(item => item.storage_provider === 'google_drive' && item.google_drive_file_id)) {
      await deleteDriveFile(userId, job.google_drive_file_id)
    }
    await revokeDriveConnection(userId)
    for (let offset = 0; offset < pdfPaths.length; offset += 100) {
      const { error } = await supabaseAdmin.storage.from('pdf-files').remove(pdfPaths.slice(offset, offset + 100))
      if (error) throw error
    }

    let offset = 0
    while (true) {
      const { data: files, error } = await supabaseAdmin.storage.from('blog-media').list(`profiles/${userId}`, { limit: 100, offset })
      if (error) throw error
      const paths = (files || []).filter(file => file.id).map(file => `profiles/${userId}/${file.name}`)
      if (paths.length) {
        const { error: removeError } = await supabaseAdmin.storage.from('blog-media').remove(paths)
        if (removeError) throw removeError
      }
      if (!files || files.length < 100) break
      offset += files.length
    }

    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId)
    if (deleteError) throw deleteError
    return res.status(204).end()
  } catch (error) { return next(error) }
})

adminRouter.put('/comments/:id', async (req, res, next) => {
  try {
    const parsed = z.object({ approved: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Choose a moderation status.' })
    const { data, error } = await supabaseAdmin.from('blog_comments').update({ approved: parsed.data.approved })
      .eq('id', req.params.id).select('id,approved').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Comment not found.' })
    return res.json({ comment: data })
  } catch (error) { return next(error) }
})

adminRouter.delete('/comments/:id', async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin.from('blog_comments').delete().eq('id', req.params.id)
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})
