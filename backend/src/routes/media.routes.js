import { Router } from 'express'
import { supabaseAdmin } from '../lib/supabase.js'
import { optimizeBlogImage } from '../lib/blog-images.js'

const contentTypes = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
}

export const mediaRouter = Router()

mediaRouter.get('/blog/:folder/:userId/:filename', async (req, res, next) => {
  const { folder, userId, filename } = req.params
  const extension = filename.split('.').pop()?.toLowerCase()
  if (!['blog', 'profiles', 'ads', 'qr-images'].includes(folder) || !/^[0-9a-f-]{36}$/i.test(userId) ||
      !/^[0-9a-f-]{36}\.(jpg|jpeg|png|webp|gif)$/i.test(filename)) {
    return res.status(404).end()
  }
  try {
    const { data, error } = await supabaseAdmin.storage.from('blog-media')
      .download(`${folder}/${userId}/${filename}`)
    if (error || !data) return res.status(404).end()
    let bytes = Buffer.from(await data.arrayBuffer())
    let contentType = contentTypes[extension]
    if (folder === 'blog' && ['jpg', 'jpeg', 'png'].includes(extension)) {
      const optimized = await optimizeBlogImage(bytes)
      bytes = optimized.bytes
      contentType = 'image/webp'
    }
    res.set({
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    return res.send(bytes)
  } catch (error) { return next(error) }
})
