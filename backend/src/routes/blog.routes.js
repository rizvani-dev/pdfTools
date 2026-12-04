import { Router } from 'express'
import { z } from 'zod'
import { cleanBlogHtml } from '../lib/blog-content.js'
import { normalizePublicMediaUrl, supabaseAdmin } from '../lib/supabase.js'
import { optionalAuth, requireAuth } from '../middleware/auth.js'

export const blogRouter = Router()
const publicPostFields = 'id,title,slug,excerpt,content,published_at,created_at,thumbnail_url,tags,view_count'

blogRouter.get('/', async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('blog_posts')
      .select('id,title,slug,excerpt,published_at,created_at,thumbnail_url,tags,view_count')
      .eq('status', 'published').order('published_at', { ascending: false }).limit(100)
    if (error) throw error
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    return res.json({ posts: (data || []).map(post => ({ ...post, thumbnail_url: normalizePublicMediaUrl(post.thumbnail_url) })) })
  } catch (error) { return next(error) }
})

blogRouter.get('/:slug', optionalAuth, async (req, res, next) => {
  try {
    const { data: post, error } = await supabaseAdmin.from('blog_posts').select(publicPostFields)
      .eq('status', 'published').eq('slug', req.params.slug).maybeSingle()
    if (error) throw error
    if (!post) return res.status(404).json({ error: 'Article not found.' })
    post.content = cleanBlogHtml(post.content)
    post.thumbnail_url = normalizePublicMediaUrl(post.thumbnail_url)
    const [{ count, error: likesError }, { data: comments, error: commentsError }] = await Promise.all([
      supabaseAdmin.from('blog_likes').select('*', { count: 'exact', head: true }).eq('post_id', post.id),
      supabaseAdmin.from('blog_comments').select('id,user_id,body,created_at').eq('post_id', post.id)
        .eq('approved', true).order('created_at', { ascending: true }).limit(200),
    ])
    if (likesError) throw likesError
    if (commentsError) throw commentsError
    const userIds = [...new Set((comments || []).map(comment => comment.user_id))]
    let profiles = []
    if (userIds.length) {
      const { data, error: profileError } = await supabaseAdmin.from('profiles').select('id,email,display_name,avatar_url').in('id', userIds)
      if (profileError) throw profileError
      profiles = data || []
    }
    const authors = new Map(profiles.map(profile => [profile.id, profile]))
    const liked = req.user ? await supabaseAdmin.from('blog_likes').select('post_id').eq('post_id', post.id)
      .eq('user_id', req.user.id).maybeSingle() : { data: null, error: null }
    if (liked.error) throw liked.error
    res.set('Cache-Control', 'private, no-store')
    return res.json({
      post,
      likes: count || 0,
      views: Number(post.view_count || 0),
      liked: Boolean(liked.data),
      comments: (comments || []).map(({ id, user_id, body, created_at }) => {
        const author = authors.get(user_id)
        return { id, body, created_at, author_name: author?.display_name || author?.email?.split('@')[0] || 'Reader', avatar_url: normalizePublicMediaUrl(author?.avatar_url) }
      }),
    })
  } catch (error) { return next(error) }
})

blogRouter.post('/:postId/view', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.rpc('increment_blog_post_views', { post_uuid: req.params.postId })
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Article not found.' })
    return res.json({ views: Number(data) })
  } catch (error) { return next(error) }
})

blogRouter.put('/:postId/like', requireAuth, async (req, res, next) => {
  try {
    const parsed = z.object({ liked: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Choose whether to like this article.' })
    const { data: post, error: postError } = await supabaseAdmin.from('blog_posts').select('id')
      .eq('id', req.params.postId).eq('status', 'published').maybeSingle()
    if (postError) throw postError
    if (!post) return res.status(404).json({ error: 'Article not found.' })
    if (parsed.data.liked) {
      const { error } = await supabaseAdmin.from('blog_likes').upsert(
        { post_id: post.id, user_id: req.user.id }, { onConflict: 'post_id,user_id', ignoreDuplicates: true },
      )
      if (error) throw error
    } else {
      const { error } = await supabaseAdmin.from('blog_likes').delete().eq('post_id', post.id).eq('user_id', req.user.id)
      if (error) throw error
    }
    const { count, error } = await supabaseAdmin.from('blog_likes').select('*', { count: 'exact', head: true }).eq('post_id', post.id)
    if (error) throw error
    return res.json({ liked: parsed.data.liked, likes: count || 0 })
  } catch (error) { return next(error) }
})

blogRouter.post('/:postId/comments', requireAuth, async (req, res, next) => {
  try {
    const parsed = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Write a comment of up to 2,000 characters.' })
    const { data: post, error: postError } = await supabaseAdmin.from('blog_posts').select('id')
      .eq('id', req.params.postId).eq('status', 'published').maybeSingle()
    if (postError) throw postError
    if (!post) return res.status(404).json({ error: 'Article not found.' })
    const { error } = await supabaseAdmin.from('blog_comments').insert({
      post_id: post.id, user_id: req.user.id, body: parsed.data.body, approved: false,
    })
    if (error) throw error
    return res.status(201).json({ message: 'Comment submitted for moderation.' })
  } catch (error) { return next(error) }
})
