import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '../lib/supabase.js'

const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

function config() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, GOOGLE_TOKEN_ENCRYPTION_KEY } = process.env
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI || !GOOGLE_TOKEN_ENCRYPTION_KEY) {
    const error = new Error('Google Drive is not configured on this server.')
    error.status = 503
    throw error
  }
  const key = Buffer.from(GOOGLE_TOKEN_ENCRYPTION_KEY, 'base64')
  if (key.length !== 32) {
    const error = new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be the base64 value generated from 32 random bytes. Replace the example placeholder in your server environment.')
    error.status = 503
    throw error
  }
  return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, redirectUri: GOOGLE_REDIRECT_URI, key }
}

// Validate all required settings before starting OAuth so configuration errors
// are shown in the app instead of being hidden behind a failed callback.
export function validateDriveConfig() { config() }

export function hashOAuthState(state) { return createHash('sha256').update(state).digest('hex') }
export function newOAuthValue(size = 32) { return randomBytes(size).toString('base64url') }

export function encryptRefreshToken(token) {
  const { key } = config()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString('base64')).join('.')
}

function decryptRefreshToken(value) {
  const { key } = config()
  const [iv, tag, encrypted] = String(value).split('.').map(part => Buffer.from(part, 'base64'))
  if (!iv || !tag || !encrypted || iv.length !== 12 || tag.length !== 16) throw new Error('Stored Google token is invalid.')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

async function parseResponse(response) {
  const raw = await response.text()
  let body = {}
  try { body = raw ? JSON.parse(raw) : {} } catch { body = {} }
  if (!response.ok) {
    const code = body.error?.errors?.[0]?.reason || body.error?.status || body.error
    const messages = {
      storageQuotaExceeded: 'Your Google Drive is full. Free up Drive space and try again.',
      userRateLimitExceeded: 'Google Drive is receiving too many requests. Please try again shortly.',
      rateLimitExceeded: 'Google Drive is busy. Please try again shortly.',
      insufficientPermissions: 'Google Drive access needs to be reconnected in your Toolify settings.',
      notFound: 'This file is no longer available in Google Drive.',
    }
    const error = new Error(messages[code] || body.error?.message || body.error_description || 'Google Drive could not complete this request.')
    error.status = code === 'storageQuotaExceeded' ? 413 : code === 'userRateLimitExceeded' || code === 'rateLimitExceeded' ? 429 : code === 'notFound' ? 404 : response.status
    error.googleCode = code
    throw error
  }
  return body
}

async function googleFetch(url, options = {}, attempt = 0) {
  let response
  try { response = await fetch(url, options) }
  catch (error) {
    if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 250 * (2 ** attempt))); return googleFetch(url, options, attempt + 1) }
    throw error
  }
  if ((response.status === 429 || response.status >= 500) && attempt < 2) {
    await new Promise(resolve => setTimeout(resolve, 250 * (2 ** attempt)))
    return googleFetch(url, options, attempt + 1)
  }
  return parseResponse(response)
}

export async function getDriveConnection(userId) {
  const { data, error } = await supabaseAdmin.from('google_drive_connections')
    .select('google_email,storage_preference,connected_at,updated_at').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data
}

export async function revokeDriveConnection(userId) {
  const { data: connection, error } = await supabaseAdmin.from('google_drive_connections').select('encrypted_refresh_token').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!connection) return
  const response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: decryptRefreshToken(connection.encrypted_refresh_token) }) })
  if (!response.ok) throw new Error('Google could not revoke the Drive connection. Try again shortly.')
}

async function accessToken(userId) {
  const { data: connection, error } = await supabaseAdmin.from('google_drive_connections')
    .select('encrypted_refresh_token').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!connection) {
    const missing = new Error('Connect a Google Drive account to continue.')
    missing.status = 409
    throw missing
  }
  const { clientId, clientSecret } = config()
  const refreshToken = decryptRefreshToken(connection.encrypted_refresh_token)
  try {
    const token = await googleFetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }) })
    return token.access_token
  } catch (error) {
    if (error.googleCode === 'invalid_grant' || error.message?.includes('invalid_grant')) {
      error.status = 409
      error.message = 'Google Drive access expired or was revoked. Reconnect your Google account in settings.'
    }
    throw error
  }
}

export async function driveApi(userId, path, options = {}) {
  const token = await accessToken(userId)
  const headers = new Headers(options.headers || {})
  headers.set('Authorization', `Bearer ${token}`)
  return googleFetch(`${DRIVE_API}${path}`, { ...options, headers })
}

export async function getDriveStorageQuota(userId) {
  try { return (await driveApi(userId, '/about?fields=storageQuota')).storageQuota || null }
  catch { return null }
}

export async function createToolifyFolder(token) {
  config()
  const query = new URLSearchParams({ q: `name='Toolify Files' and mimeType='${FOLDER_MIME}' and trashed=false`, fields: 'files(id,name)', pageSize: '10' })
  const headers = { Authorization: `Bearer ${token}` }
  const list = await googleFetch(`${DRIVE_API}/files?${query}`, { headers })
  if (list.files?.[0]?.id) return list.files[0].id
  const created = await googleFetch(`${DRIVE_API}/files?fields=id`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Toolify Files', mimeType: FOLDER_MIME }) })
  return created.id
}

export async function exchangeAuthorizationCode(code, verifier) {
  const { clientId, clientSecret, redirectUri } = config()
  return googleFetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, code_verifier: verifier, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) })
}

export async function googleUserInfo(token) {
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } })
  return parseResponse(response)
}

export async function uploadDriveFile(userId, file, name) {
  const { data: connection, error } = await supabaseAdmin.from('google_drive_connections').select('folder_id').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!connection) { const missing = new Error('Connect a Google Drive account to continue.'); missing.status = 409; throw missing }
  const token = await accessToken(userId)
  const metadata = JSON.stringify({ name, mimeType: file.mimetype, parents: [connection.folder_id] })
  const start = await fetch(`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,createdTime`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.mimetype, 'X-Upload-Content-Length': String(file.size) }, body: metadata,
  })
  if (!start.ok) await parseResponse(start)
  const location = start.headers.get('location')
  if (!location || new URL(location).host !== 'www.googleapis.com') throw new Error('Google Drive did not return a valid upload session.')
  // Chunking keeps memory pressure and retries bounded for larger files.
  const chunkSize = 8 * 1024 * 1024
  let offset = 0
  while (offset < file.size) {
    const end = Math.min(offset + chunkSize, file.size) - 1
    let response
    for (let attempt = 0; ; attempt++) {
      try {
        response = await fetch(location, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Length': String(end - offset + 1), 'Content-Range': `bytes ${offset}-${end}/${file.size}` }, body: file.buffer.subarray(offset, end + 1) })
      } catch (error) {
        if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 300 * (2 ** attempt))); break }
        throw error
      }
      if (response.status >= 500 && attempt < 2) { await new Promise(resolve => setTimeout(resolve, 300 * (2 ** attempt))); response = undefined; break }
      break
    }
    if (!response) {
      const status = await fetch(location, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Length': '0', 'Content-Range': `bytes */${file.size}` } })
      if (status.status === 308) {
        const range = status.headers.get('range')
        offset = range ? Number(range.match(/-(\d+)$/)?.[1] ?? end) + 1 : end + 1
        continue
      }
      if (status.ok) return parseResponse(status)
      await parseResponse(status)
    }
    if (response.status === 308) {
      const range = response.headers.get('range')
      offset = range ? Number(range.match(/-(\d+)$/)?.[1] ?? end) + 1 : end + 1
      continue
    }
    if (!response.ok) await parseResponse(response)
    return parseResponse(response)
  }
  throw new Error('Google Drive upload did not complete.')
}

export async function downloadDriveFile(userId, fileId) {
  // The file ID comes from an ownership-checked Toolify row, never from an untrusted path.
  const token = await accessToken(userId)
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) await parseResponse(response)
  return Buffer.from(await response.arrayBuffer())
}

export async function deleteDriveFile(userId, fileId) {
  const token = await accessToken(userId)
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  if (response.status === 404 || response.status === 410) return
  if (!response.ok) await parseResponse(response)
}

export async function renameDriveFile(userId, fileId, name) {
  const token = await accessToken(userId)
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
  return parseResponse(response)
}
