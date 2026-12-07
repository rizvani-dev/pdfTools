import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) })

const url = process.env.SUPABASE_URL
const anonKey = process.env.SUPABASE_ANON_KEY
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const publicApiUrl = (process.env.PUBLIC_API_URL || 'http://localhost:3000').replace(/\/$/, '')

const serverAuthOptions = {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, flowType: 'implicit' },
}

const adminOptions = {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
}

export const supabaseAuth = url && anonKey ? createClient(url, anonKey, serverAuthOptions) : null
export const supabaseAdmin = url && serviceKey ? createClient(url, serviceKey, adminOptions) : null

// Recovery and password-change flows need request-local auth state. Keeping
// those short-lived sessions off the shared server client prevents concurrent
// users from sharing a mutable Supabase auth session.
export function createSupabaseAuthClient() {
  return url && anonKey ? createClient(url, anonKey, serverAuthOptions) : null
}

export function requireSupabase(_req, res, next) {
  if (!supabaseAuth || !supabaseAdmin) {
    return res.status(503).json({ error: 'Account services are not configured on this server.' })
  }
  return next()
}

export function publicStorageUrl(bucket, path) {
  if (bucket !== 'blog-media') throw new Error('Unsupported public media bucket.')
  return `${publicApiUrl}/api/media/blog/${path.split('/').map(encodeURIComponent).join('/')}`
}

export function normalizePublicMediaUrl(value) {
  if (!value || !url) return value
  try {
    const source = new URL(value)
    const storagePrefix = '/storage/v1/object/public/blog-media/'
    if (source.origin !== new URL(url).origin || !source.pathname.startsWith(storagePrefix)) return value
    const path = source.pathname.slice(storagePrefix.length).split('/').map(segment => decodeURIComponent(segment)).join('/')
    return publicStorageUrl('blog-media', path)
  } catch { return value }
}
