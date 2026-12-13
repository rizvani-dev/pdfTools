import axios from 'axios'
import { io } from 'socket.io-client'

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim()
if (import.meta.env.PROD && (!configuredApiUrl || !/^https:\/\//i.test(configuredApiUrl))) {
  throw new Error('Production requires VITE_API_URL to be the HTTPS URL of the backend API, including /api.')
}

const configuredBaseURL = (configuredApiUrl || '/api').replace(/\/+$/, '')
const baseURL = configuredBaseURL === '/api' || configuredBaseURL.endsWith('/api')
  ? configuredBaseURL
  : `${configuredBaseURL}/api`
export const apiBaseURL = baseURL
const SESSION_KEY = 'toolify.session.v1'
const PUBLIC_CACHE_TTL = 60_000
const publicGetCache = new Map()
const client = axios.create({ baseURL, timeout: 120_000, headers: { Accept: 'application/json' } })
let refreshRequest
let blogListCache
let blogListCacheAt = 0
let activeAdsRequest

function refreshAuthSession(refreshToken) {
  if (!refreshRequest) {
    refreshRequest = axios.post(`${baseURL}/auth/refresh`, { refresh_token: refreshToken }, { timeout: 20_000 })
      .then(({ data }) => {
        setAuthSession(data.session)
        return data.session
      })
      .finally(() => { refreshRequest = undefined })
  }
  return refreshRequest
}

function networkErrorMessage() {
  const origin = globalThis.location?.origin || 'this site'
  return `Could not reach the Toolify API. Check that the backend is online, VITE_API_URL is correct, and Railway CLIENT_ORIGIN allows ${origin}.`
}

export function getAuthSession() {
  try { const persistent = localStorage.getItem(SESSION_KEY); if (persistent) return JSON.parse(persistent) } catch { /* Fall back to this tab if persistent storage is unavailable. */ }
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null') } catch { return null }
}

export function setAuthSession(session) {
  if (session?.access_token && session?.refresh_token) {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); sessionStorage.removeItem(SESSION_KEY) }
    catch { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)) }
  } else {
    try { localStorage.removeItem(SESSION_KEY) } catch { /* Persistent storage may be disabled. */ }
    try { sessionStorage.removeItem(SESSION_KEY) } catch { /* Storage may be disabled. */ }
  }
  window.dispatchEvent(new Event('toolify:auth-change'))
}

export function connectRealtime() {
  const session = getAuthSession()
  if (!session?.access_token) return null
  const socketOrigin = configuredBaseURL.replace(/\/api\/?$/, '') || window.location.origin
  // Start with polling so the connection still works on hosts or proxies that
  // reject WebSocket upgrades; Socket.IO upgrades it when WebSockets are available.
  return io(socketOrigin, { path: '/socket.io', auth: { token: session.access_token }, transports: ['polling', 'websocket'], reconnection: true })
}

async function cachedPublicGet(key, request) {
  const cached = publicGetCache.get(key)
  if (cached && Date.now() - cached.at < PUBLIC_CACHE_TTL) return cached.value
  const value = await request()
  publicGetCache.set(key, { value, at: Date.now() })
  return value
}

client.interceptors.request.use(async config => {
  let session = getAuthSession()
  const skipped = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/session', '/auth/password-reset', '/auth/password-reset/verify']
  const needsAuthRefresh = session?.refresh_token && session.expires_at
    && Number(session.expires_at) * 1000 < Date.now() + 30_000
    && !skipped.some(path => config.url?.startsWith(path))
  if (needsAuthRefresh) {
    try { session = await refreshAuthSession(session.refresh_token) }
    catch (error) {
      setAuthSession(null)
      throw error
    }
  }
  if (session?.access_token) config.headers.Authorization = `Bearer ${session.access_token}`
  return config
})

client.interceptors.response.use(response => response, async error => {
  if (!error.response && error.request) error.message = networkErrorMessage()
  const request = error.config
  const skipped = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/session', '/auth/password-reset']
  if (error.response?.status === 401 && request?._retried) setAuthSession(null)
  if (error.response?.status !== 401 || !request || request._retried || skipped.some(path => request.url?.startsWith(path))) {
    throw error
  }
  const current = getAuthSession()
  if (!current?.refresh_token) {
    setAuthSession(null)
    throw error
  }
  request._retried = true
  try {
    const session = await refreshAuthSession(current.refresh_token)
    request.headers.Authorization = `Bearer ${session.access_token}`
    return client(request)
  } catch (refreshError) {
    setAuthSession(null)
    throw refreshError
  }
})

function errorMessage(error, fallback = 'The request could not be completed.') {
  if (!error.response && error.request) return networkErrorMessage()
  return error.response?.data?.error || error.message || fallback
}

function responseFilename(headers, fallback) {
  const encoded = headers?.['x-output-filename']
  if (encoded) {
    try { return decodeURIComponent(encoded) } catch { /* Try Content-Disposition next. */ }
  }
  const disposition = headers?.['content-disposition'] || ''
  const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i)
  if (match) {
    const value = match[1] || match[2]
    try { return decodeURIComponent(value) } catch { return value }
  }
  return fallback
}

export const api = {
  ai: {
    status: async () => (await client.get('/ai/status')).data,
    assist: async request => (await client.post('/ai/assist', request, { timeout: 60_000 })).data,
    exportPdf: async (title, content) => {
      try {
        const response = await client.post('/ai/export-pdf', { title, content }, { responseType: 'blob', timeout: 60_000 })
        downloadBlob(response.data, responseFilename(response.headers, 'toolify-ai-answer.pdf'))
      } catch (error) {
        if (error.response?.data instanceof Blob) {
          try {
            const payload = JSON.parse(await error.response.data.text())
            throw new Error(payload.error || 'Could not create the PDF download.')
          } catch (parseError) {
            if (parseError instanceof SyntaxError) throw new Error('Could not create the PDF download.')
            throw parseError
          }
        }
        throw new Error(errorMessage(error, 'Could not create the PDF download.'))
      }
    },
  },
  toolLikes: {
    list: async (slugs, visitorId) => (await client.get('/tool-likes', {
      params: { slugs: slugs.join(','), visitor_id: visitorId },
    })).data.likes,
    toggle: async (slug, visitorId, liked) => (await client.put(`/tool-likes/${encodeURIComponent(slug)}`, {
      visitor_id: visitorId,
      liked,
    })).data,
  },
  tools: {
    inspectPdf: async file => {
      const body = new FormData()
      body.append('files', file)
      return (await client.post('/tools/inspect', body, { timeout: 60_000 })).data
    },
  },
  auth: {
    me: async () => (await client.get('/auth/me')).data.user,
    refresh: refresh_token => refreshAuthSession(refresh_token),
    login: async credentials => (await client.post('/auth/login', credentials)).data,
    register: async credentials => (await client.post('/auth/register', credentials)).data,
    completeAuthSession: async tokens => (await client.post('/auth/session', tokens)).data,
    logout: () => client.post('/auth/logout').catch(() => {}),
    requestPasswordReset: async email => (await client.post('/auth/password-reset', { email })).data,
    updatePassword: async credentials => (await client.post('/auth/password', credentials)).data,
    verifyPasswordReset: async recovery => (await client.post('/auth/password-reset/verify', recovery)).data.session,
    updateRecoveryPassword: async password => {
      const session = getAuthSession()
      return (await client.post('/auth/password/recovery', { password, refresh_token: session?.refresh_token })).data
    },
  },
  profile: {
    get: async () => (await client.get('/profile')).data.profile,
    likes: async () => (await client.get('/profile/likes')).data.likes,
    update: async profile => (await client.patch('/profile', profile)).data.profile,
    uploadAvatar: async file => {
      const body = new FormData()
      body.append('image', file)
      return (await client.post('/profile/avatar', body)).data.profile
    },
    public: async username => (await client.get(`/profile/public/${encodeURIComponent(username)}`)).data.profile,
    search: async query => (await client.get('/profile/search', { params: { q: query } })).data.profiles,
    like: async (username, liked) => (await client.put(`/profile/public/${encodeURIComponent(username)}/like`, { liked })).data,
  },
  social: {
    notifications: async () => (await client.get('/social/notifications')).data.notifications,
    markRead: async payload => (await client.patch('/social/notifications/read', payload)).data,
    clearNotifications: () => client.delete('/social/notifications'),
    fileRequests: async () => (await client.get('/social/file-requests')).data.requests,
    requestFile: async (username, message) => (await client.post(`/social/file-requests/${encodeURIComponent(username)}`, { message })).data.request,
    respondFileRequest: async (id, status, job_id, access_duration = 'permanent') => (await client.patch(`/social/file-requests/${encodeURIComponent(id)}`, { status, job_id, access_duration })).data,
    deleteFileRequest: id => client.delete(`/social/file-requests/${encodeURIComponent(id)}`),
    downloadSharedFile: async id => {
      try {
        const response = await client.get(`/social/file-requests/${encodeURIComponent(id)}/download`, { responseType: 'blob' })
        downloadBlob(response.data, responseFilename(response.headers, 'shared-file'))
      } catch (error) {
        if (error.response?.data instanceof Blob) {
          try { const payload = JSON.parse(await error.response.data.text()); throw new Error(payload.error || 'This shared file is unavailable.') }
          catch (parseError) { if (parseError instanceof SyntaxError) throw new Error('This shared file is unavailable.'); throw parseError }
        }
        throw new Error(errorMessage(error, 'This shared file is unavailable.'))
      }
    },
  },
  jobs: {
    list: async params => (await client.get('/jobs', { params })).data,
    save: async (blob, metadata, onUploadProgress) => {
      const body = new FormData()
      body.append('output', blob, metadata.output_name)
      body.append('tool', metadata.tool)
      body.append('output_name', metadata.output_name)
      body.append('output_mime', metadata.output_mime)
      body.append('input_names', JSON.stringify(metadata.input_names))
      body.append('input_bytes', String(metadata.input_bytes))
      if (metadata.idempotency_key) body.append('idempotency_key', metadata.idempotency_key)
      // Saving sends the finished file to the API and then to private storage.
      // Large files on slower connections need longer than the general API timeout.
      return (await client.post('/jobs', body, {
        timeout: 300_000,
        onUploadProgress: event => onUploadProgress?.(event.total ? Math.round(event.loaded / event.total * 100) : null),
      })).data.job
    },
    remove: id => client.delete(`/jobs/${encodeURIComponent(id)}`),
    rename: async (id, output_name) => (await client.patch(`/jobs/${encodeURIComponent(id)}`, { output_name })).data.job,
    createShare: async id => (await client.post(`/jobs/${encodeURIComponent(id)}/share`)).data.share,
    deleteShare: id => client.delete(`/jobs/${encodeURIComponent(id)}/share`),
    download: async job => {
      try {
        const response = await client.get(`/jobs/${encodeURIComponent(job.id)}/download`, { responseType: 'blob' })
        downloadBlob(response.data, responseFilename(response.headers, job.output_name))
      } catch (error) {
        if (error.response?.data instanceof Blob) {
          try {
            const payload = JSON.parse(await error.response.data.text())
            throw new Error(payload.error || 'Could not download this saved file.')
          } catch (parseError) {
            if (parseError instanceof SyntaxError) throw new Error('Could not download this saved file. Try again shortly.')
            throw parseError
          }
        }
        throw new Error(errorMessage(error, 'Could not download this saved file.'))
      }
    },
  },
  drive: {
    status: async () => (await client.get('/drive/status')).data.connection,
    connect: async () => (await client.post('/drive/connect')).data.url,
    preference: storage_preference => client.patch('/drive/preference', { storage_preference }),
    disconnect: () => client.delete('/drive/connection'),
  },
  share: {
    details: async token => (await client.get(`/share/${encodeURIComponent(token)}/details`)).data.file,
    downloadUrl: token => `${baseURL}/share/${encodeURIComponent(token)}/download`,
    download: async token => {
      try {
        const response = await client.get(`/share/${encodeURIComponent(token)}/download`, { responseType: 'blob' })
        downloadBlob(response.data, responseFilename(response.headers, 'shared-file'))
      } catch (error) {
        if (error.response?.data instanceof Blob) {
          try { const payload = JSON.parse(await error.response.data.text()); throw new Error(payload.error || 'This shared file is unavailable.') }
          catch (parseError) { if (parseError instanceof SyntaxError) throw new Error('This shared file is unavailable.'); throw parseError }
        }
        throw new Error(errorMessage(error, 'This shared file is unavailable.'))
      }
    },
  },
  blog: {
    list: async () => {
      if (blogListCache && Date.now() - blogListCacheAt < PUBLIC_CACHE_TTL) return blogListCache
      const posts = await cachedPublicGet('blog:list', async () => (await client.get('/blog')).data.posts)
      blogListCache = posts
      blogListCacheAt = Date.now()
      return posts
    },
    get: async slug => (await client.get(`/blog/${encodeURIComponent(slug)}`)).data,
    like: async (postId, liked) => (await client.put(`/blog/${encodeURIComponent(postId)}/like`, { liked })).data,
    view: async postId => (await client.post(`/blog/${encodeURIComponent(postId)}/view`)).data,
    comment: async (postId, body) => (await client.post(`/blog/${encodeURIComponent(postId)}/comments`, { body })).data,
  },
  ads: {
    active: async () => {
      if (!activeAdsRequest) activeAdsRequest = cachedPublicGet('ads:active', async () => (await client.get('/ads')).data.ads).finally(() => { activeAdsRequest = undefined })
      return activeAdsRequest
    },
  },
  qr: {
    uploadImage: async file => {
      const body = new FormData()
      body.append('image', file)
      return (await client.post('/qr/images', body)).data
    },
    discardImage: image_path => client.delete('/qr/images', { data: { image_path } }),
    createTracked: async code => (await client.post('/qr/tracked', code)).data.code,
    listMine: async () => (await client.get('/qr/mine')).data.codes,
    delete: id => client.delete(`/qr/${encodeURIComponent(id)}`),
  },
  admin: {
    load: async () => (await client.get('/admin')).data,
    createPost: async post => (await client.post('/admin/posts', post)).data.post,
    updatePost: async (id, post) => (await client.put(`/admin/posts/${encodeURIComponent(id)}`, post)).data.post,
    deletePost: id => client.delete(`/admin/posts/${encodeURIComponent(id)}`),
    uploadImage: async file => {
      const body = new FormData()
      body.append('image', file)
      return (await client.post('/admin/media', body)).data.url
    },
    uploadAdImage: async file => {
      const body = new FormData()
      body.append('image', file)
      return (await client.post('/admin/ads/media', body)).data
    },
    createAd: async ad => (await client.post('/admin/ads', ad)).data.ad,
    updateAd: async (id, ad) => (await client.put(`/admin/ads/${encodeURIComponent(id)}`, ad)).data.ad,
    deleteAd: id => client.delete(`/admin/ads/${encodeURIComponent(id)}`),
    updateUser: async (id, profile) => (await client.put(`/admin/users/${encodeURIComponent(id)}`, profile)).data.user,
    deleteUser: id => client.delete(`/admin/users/${encodeURIComponent(id)}`),
    moderateComment: async (id, approved) => (await client.put(`/admin/comments/${encodeURIComponent(id)}`, { approved })).data.comment,
    deleteComment: id => client.delete(`/admin/comments/${encodeURIComponent(id)}`),
  },
}

export async function processPdfOnServer(tool, files, options = {}, onUploadProgress) {
  try {
    let response
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const body = new FormData()
      files.forEach(file => body.append('files', file))
      Object.entries(options).forEach(([key, value]) => body.append(key, String(value)))
      try {
        response = await client.post(`/tools/${encodeURIComponent(tool)}`, body, {
          responseType: 'blob',
          timeout: 300_000,
          onUploadProgress: event => onUploadProgress?.(event.total ? Math.round(event.loaded / event.total * 100) : null),
        })
        break
      } catch (error) {
        const retryable = [502, 503, 504].includes(error.response?.status)
        if (!retryable || attempt === 2) throw error
        await new Promise(resolve => window.setTimeout(resolve, 900 * (attempt + 1)))
        onUploadProgress?.(0)
      }
    }
    const fallbackExtension = tool === 'pdf-to-text' ? 'txt' : ['pdf-to-jpg','pdf-to-png'].includes(tool) ? 'zip' : tool === 'pdf-to-word' ? 'docx' : 'pdf'
    const filename = responseFilename(response.headers, `${tool}.${fallbackExtension}`)
    return {
      blob: response.data,
      filename,
      contentType: (response.headers['content-type'] || response.data.type || 'application/pdf').split(';', 1)[0].trim(),
      targetKb: Number(response.headers['x-compression-target-kb']) || null,
      targetMet: response.headers['x-compression-target-met'] === 'true',
    }
  } catch (error) {
    if (error.response?.data instanceof Blob) {
      try {
        const payload = JSON.parse(await error.response.data.text())
        throw new Error(payload.error || 'The server could not process this file.')
      } catch (parseError) {
        if (parseError instanceof SyntaxError) throw new Error('The server could not process this file.')
        throw parseError
      }
    }
    throw new Error(errorMessage(error, 'The server could not process this file.'))
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
