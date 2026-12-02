import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'

export const toolLikesRouter = Router()

const supportedSlugs = [
  'merge-pdf', 'split-pdf', 'rotate-pdf', 'jpg-to-pdf', 'compress-pdf', 'pdf-to-jpg',
  'pdf-to-png', 'word-to-pdf', 'pdf-to-word', 'watermark-pdf', 'page-numbers',
  'protect-pdf', 'unlock-pdf', 'extract-pdf-pages', 'delete-pdf-pages', 'organize-pdf',
  'pdf-to-text', 'images-to-pdf',
]
const supportedSlugSet = new Set(supportedSlugs)
const visitorId = z.string().uuid()
const publicLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false })

async function readLikes(slugs, visitor) {
  const { data, error } = await supabaseAdmin.rpc('get_tool_like_summary', {
    requested_slugs: slugs,
    visitor_id: visitor,
  })
  if (error) throw error
  return Object.fromEntries((data || []).map(row => [row.slug, {
    count: Number(row.likes) || 0,
    liked: Boolean(row.liked),
  }]))
}

toolLikesRouter.get('/', publicLimiter, async (req, res, next) => {
  try {
    const parsed = z.object({
      slugs: z.string().min(1).max(500),
      visitor_id: visitorId,
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: 'Could not load tool likes.' })
    const slugs = [...new Set(parsed.data.slugs.split(',').map(slug => slug.trim()).filter(Boolean))]
    if (!slugs.length || slugs.length > supportedSlugs.length || slugs.some(slug => !supportedSlugSet.has(slug))) {
      return res.status(400).json({ error: 'The requested tool list is invalid.' })
    }
    const likes = await readLikes(slugs, parsed.data.visitor_id)
    res.set('Cache-Control', 'private, no-store')
    return res.json({ likes })
  } catch (error) { return next(error) }
})

toolLikesRouter.put('/:slug', publicLimiter, async (req, res, next) => {
  try {
    const slug = req.params.slug
    if (!supportedSlugSet.has(slug)) return res.status(404).json({ error: 'Tool not found.' })
    const parsed = z.object({ visitor_id: visitorId, liked: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Could not update this tool like.' })
    if (parsed.data.liked) {
      const { error } = await supabaseAdmin.from('tool_likes').upsert({
        tool_slug: slug,
        visitor_id: parsed.data.visitor_id,
      }, { onConflict: 'tool_slug,visitor_id', ignoreDuplicates: true })
      if (error) throw error
    } else {
      const { error } = await supabaseAdmin.from('tool_likes').delete()
        .eq('tool_slug', slug).eq('visitor_id', parsed.data.visitor_id)
      if (error) throw error
    }
    const likes = await readLikes([slug], parsed.data.visitor_id)
    return res.json({ slug, ...likes[slug] })
  } catch (error) { return next(error) }
})
