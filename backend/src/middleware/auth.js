import { supabaseAdmin } from '../lib/supabase.js'

async function resolveUser(req, { optional = false } = {}) {
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token || !supabaseAdmin) return optional ? null : undefined
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data.user) return optional ? null : undefined
  return data.user
}

export async function requireAuth(req, res, next) {
  try {
    const user = await resolveUser(req)
    if (!user) return res.status(401).json({ error: 'Sign in to continue.' })
    req.user = user
    return next()
  } catch (error) { return next(error) }
}

export async function optionalAuth(req, _res, next) {
  try {
    req.user = await resolveUser(req, { optional: true })
    return next()
  } catch { req.user = null; return next() }
}

export async function requireAdmin(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin.from('profiles').select('role').eq('id', req.user.id).maybeSingle()
    if (error) throw error
    if (data?.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' })
    req.profile = data
    return next()
  } catch (error) { return next(error) }
}
