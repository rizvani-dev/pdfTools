import { Router } from 'express'
import { z } from 'zod'
import { normalizePublicMediaUrl, supabaseAdmin, supabaseAuth } from '../lib/supabase.js'
import { optionalAuth, requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validation.js'

export const authRouter = Router()

const credentials = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(72),
})

function sessionResult(session) {
  return {
    session: {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: session.expires_at,
      user: session.user,
    },
    user: session.user,
  }
}

authRouter.post('/register', validate(credentials), async (req, res, next) => {
  try {
    const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
      .split(',').map(value => value.trim()).filter(Boolean)
    const requestOrigin = req.get('origin')
    const origin = allowedOrigins.includes(requestOrigin) ? requestOrigin : allowedOrigins[0]
    const { data, error } = await supabaseAuth.auth.signUp({
      email: req.body.email,
      password: req.body.password,
      options: { emailRedirectTo: `${origin}/auth/callback` },
    })
    if (error) return res.status(400).json({ error: 'Could not create this account. Check the email and password.' })
    if (data.user && data.user.identities?.length === 0) {
      return res.status(409).json({ code: 'ACCOUNT_EXISTS', error: 'An account already uses this email. Sign in to continue.' })
    }
    if (!data.session) return res.status(201).json({ requiresEmailConfirmation: true })
    return res.status(201).json(sessionResult(data.session))
  } catch (error) { return next(error) }
})

authRouter.post('/login', validate(credentials), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAuth.auth.signInWithPassword(req.body)
    if (error || !data.session) return res.status(401).json({ error: 'Sign in failed. Check your email and password.' })
    return res.json(sessionResult(data.session))
  } catch (error) { return next(error) }
})

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = z.string().min(1).safeParse(req.body?.refresh_token)
    if (!refreshToken.success) return res.status(401).json({ error: 'Your session has expired. Sign in again.' })
    const { data, error } = await supabaseAuth.auth.refreshSession({ refresh_token: refreshToken.data })
    if (error || !data.session) return res.status(401).json({ error: 'Your session has expired. Sign in again.' })
    return res.json(sessionResult(data.session))
  } catch (error) { return next(error) }
})

authRouter.post('/session', async (req, res, next) => {
  try {
    const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) }).safeParse(req.body)
    if (!tokens.success) return res.status(400).json({ error: 'The sign-in response was incomplete.' })
    const { data, error } = await supabaseAdmin.auth.getUser(tokens.data.access_token)
    if (error || !data.user) return res.status(401).json({ error: 'Could not verify this sign-in.' })
    return res.json({ session: { ...tokens.data, user: data.user }, user: data.user })
  } catch (error) { return next(error) }
})

authRouter.get('/me', optionalAuth, async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' })
  try {
    const { data: profile, error } = await supabaseAdmin.from('profiles')
      .select('display_name,avatar_url').eq('id', req.user.id).maybeSingle()
    if (error) throw error
    return res.json({ user: { ...req.user, ...profile, avatar_url: normalizePublicMediaUrl(profile?.avatar_url) } })
  } catch (error) { return next(error) }
})

authRouter.post('/logout', requireAuth, async (req, res) => {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '')
  try { await supabaseAdmin.auth.admin.signOut(token, 'local') } catch { /* The client session is still cleared below. */ }
  return res.status(204).end()
})

authRouter.post('/password-reset', async (req, res, next) => {
  try {
    const parsed = z.object({ email: z.email().trim().toLowerCase() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email address.' })
    const origin = process.env.CLIENT_ORIGIN?.split(',')[0]?.trim() || 'http://localhost:5173'
    await supabaseAuth.auth.resetPasswordForEmail(parsed.data.email, { redirectTo: `${origin}/auth/callback` })
    return res.json({ message: 'If that account exists, a password reset link is on its way.' })
  } catch (error) { return next(error) }
})

authRouter.post('/password', requireAuth, async (req, res, next) => {
  try {
    const parsed = z.object({ password: z.string().min(8).max(72) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Password must be between 8 and 72 characters.' })
    const token = req.get('authorization').replace(/^Bearer\s+/i, '')
    const response = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: parsed.data.password }),
    })
    if (!response.ok) return res.status(400).json({ error: 'Could not update the password.' })
    return res.json({ message: 'Password updated.' })
  } catch (error) { return next(error) }
})
