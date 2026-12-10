import { Router } from 'express'
import { supabaseAdmin } from '../lib/supabase.js'

export const adsRouter = Router()

adsRouter.get('/', async (_req, res, next) => {
  try {
    const now = new Date().toISOString()
    const { data, error } = await supabaseAdmin.from('homepage_ads')
      .select('id,title,description,image_url,affiliate_url,starts_at,ends_at')
      .lte('starts_at', now).gt('ends_at', now).order('starts_at', { ascending: true }).limit(10)
    if (error) throw error
    res.set('Cache-Control', 'no-store')
    return res.json({ ads: data || [] })
  } catch (error) { return next(error) }
})
