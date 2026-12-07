import { Router } from 'express'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { getAllowedOrigins } from '../lib/origins.js'
import { requireAuth } from '../middleware/auth.js'
import { createToolifyFolder, encryptRefreshToken, exchangeAuthorizationCode, getDriveConnection, getDriveStorageQuota, googleUserInfo, hashOAuthState, newOAuthValue, revokeDriveConnection } from '../services/google-drive.js'

export const driveRouter = Router()
const allowedOrigins = new Set(getAllowedOrigins())
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'

function frontendRedirect(origin, result) {
  const url = new URL('/profile', origin)
  url.searchParams.set('drive', result)
  return url.toString()
}

driveRouter.post('/connect', requireAuth, async (req, res, next) => {
  try {
    const origin = req.get('origin')
    if (!origin || !allowedOrigins.has(origin)) return res.status(403).json({ error: 'This application origin is not allowed.' })
    const clientId = process.env.GOOGLE_CLIENT_ID
    const redirectUri = process.env.GOOGLE_REDIRECT_URI
    if (!clientId || !redirectUri || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_TOKEN_ENCRYPTION_KEY) return res.status(503).json({ error: 'Google Drive is not configured on this server.' })
    const state = newOAuthValue()
    const verifier = newOAuthValue(48)
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    await supabaseAdmin.from('google_drive_oauth_states').delete().lt('expires_at', new Date().toISOString())
    const { error } = await supabaseAdmin.from('google_drive_oauth_states').insert({ state_hash: hashOAuthState(state), user_id: req.user.id, code_verifier: verifier, frontend_origin: origin, expires_at: expiresAt })
    if (error) throw error
    const authUrl = new URL(GOOGLE_AUTH)
    authUrl.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true', state, code_challenge: challenge, code_challenge_method: 'S256' }).toString()
    return res.json({ url: authUrl.toString() })
  } catch (error) { return next(error) }
})

driveRouter.get('/callback', async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : ''
  const { data: pending, error: stateError } = await supabaseAdmin.from('google_drive_oauth_states').delete()
    .eq('state_hash', hashOAuthState(state)).gt('expires_at', new Date().toISOString())
    .select('user_id,code_verifier,frontend_origin').maybeSingle()
  if (stateError || !pending || !allowedOrigins.has(pending.frontend_origin)) return res.redirect(frontendRedirect([...allowedOrigins][0], 'error'))
  if (req.query.error || typeof req.query.code !== 'string') return res.redirect(frontendRedirect(pending.frontend_origin, 'error'))
  try {
    const tokens = await exchangeAuthorizationCode(req.query.code, pending.code_verifier)
    const user = await googleUserInfo(tokens.access_token)
    if (!user.email) throw new Error('Google did not return an account email.')
    const folderId = await createToolifyFolder(tokens.access_token)
    const { data: previous, error: previousError } = await supabaseAdmin.from('google_drive_connections')
      .select('google_email,encrypted_refresh_token,storage_preference').eq('user_id', pending.user_id).maybeSingle()
    if (previousError) throw previousError
    if (previous && previous.google_email.toLowerCase() !== user.email.toLowerCase()) {
      const { count, error: jobsError } = await supabaseAdmin.from('jobs').select('id', { count: 'exact', head: true }).eq('user_id', pending.user_id).eq('storage_provider', 'google_drive')
      if (jobsError) throw jobsError
      if (count) throw new Error('Delete existing Toolify-managed Drive files before connecting a different Google account.')
    }
    const refreshToken = tokens.refresh_token ? encryptRefreshToken(tokens.refresh_token) : previous?.encrypted_refresh_token
    if (!refreshToken) throw new Error('Google did not issue offline access. Reconnect and approve the requested Drive access.')
    const { error } = await supabaseAdmin.from('google_drive_connections').upsert({ user_id: pending.user_id, google_email: user.email,
      encrypted_refresh_token: refreshToken, folder_id: folderId, storage_preference: previous?.storage_preference || 'auto', updated_at: new Date().toISOString() })
    if (error) throw error
    return res.redirect(frontendRedirect(pending.frontend_origin, 'connected'))
  } catch (error) {
    console.error('[drive] OAuth callback failed', error.message)
    return res.redirect(frontendRedirect(pending.frontend_origin, 'error'))
  }
})

driveRouter.get('/status', requireAuth, async (req, res, next) => {
  try {
    const connection = await getDriveConnection(req.user.id)
    const storage_quota = connection ? await getDriveStorageQuota(req.user.id) : null
    return res.json({ connection: connection ? { ...connection, storage_quota } : null })
  }
  catch (error) { return next(error) }
})

driveRouter.patch('/preference', requireAuth, async (req, res, next) => {
  try {
    const parsed = z.object({ storage_preference: z.enum(['auto', 'local', 'google_drive']) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Choose a valid storage preference.' })
    const { data, error } = await supabaseAdmin.from('google_drive_connections').update({ storage_preference: parsed.data.storage_preference, updated_at: new Date().toISOString() }).eq('user_id', req.user.id).select('user_id').maybeSingle()
    if (error) throw error
    if (!data) return res.status(409).json({ error: 'Connect a Google Drive account before choosing a storage preference.' })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

driveRouter.delete('/connection', requireAuth, async (req, res, next) => {
  try {
    const { count, error: countError } = await supabaseAdmin.from('jobs').select('id', { count: 'exact', head: true }).eq('user_id', req.user.id).eq('storage_provider', 'google_drive')
    if (countError) throw countError
    if (count) return res.status(409).json({ error: 'Delete your Toolify-managed Google Drive files before disconnecting this account.' })
    await revokeDriveConnection(req.user.id)
    const { error } = await supabaseAdmin.from('google_drive_connections').delete().eq('user_id', req.user.id)
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})
