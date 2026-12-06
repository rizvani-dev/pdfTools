import 'dotenv/config'
import { createServer } from 'node:http'
import { Server as SocketServer } from 'socket.io'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { supabaseAdmin } from './lib/supabase.js'
import { adminRouter } from './routes/admin.routes.js'
import { aiRouter } from './routes/ai.routes.js'
import { authRouter } from './routes/auth.routes.js'
import { blogRouter } from './routes/blog.routes.js'
import { jobsRouter } from './routes/jobs.routes.js'
import { mediaRouter } from './routes/media.routes.js'
import { profileRouter, publicProfileRouter } from './routes/profile.routes.js'
import { shareRouter } from './routes/share.routes.js'
import { toolsRouter } from './routes/tools.routes.js'
import { toolLikesRouter } from './routes/tool-likes.routes.js'
import { socialRouter, isActiveConversationMember } from './routes/social.routes.js'
import { setRealtimeServer, userRoom } from './services/realtime.js'
import { errorHandler } from './middleware/validation.js'
import { requireSupabase } from './lib/supabase.js'
import { getAllowedOrigins } from './lib/origins.js'

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

const app = express()
const port = Number(process.env.PORT || 3000)
const allowedOrigins = new Set(getAllowedOrigins())

app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'", 'https:'],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
}))
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true)
    return callback(null, false)
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['X-Output-Filename', 'Content-Disposition', 'X-Compression-Target-KB', 'X-Compression-Target-Met'],
  maxAge: 600,
  optionsSuccessStatus: 204,
}))
app.use((req, res, next) => {
  const origin = req.get('origin')
  if (origin && !allowedOrigins.has(origin)) {
    console.warn(`[cors] rejected origin ${origin}`)
    return res.status(403).json({ error: 'This application origin is not allowed.' })
  }
  return next()
})
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: false, limit: '1mb' }))

app.get('/api/health', (_req, res) => res.json({
  status: 'ok',
  service: 'toolify-api',
  accountsConfigured: Boolean(supabaseAdmin),
  aiConfigured: Boolean(process.env.OPENROUTER_API_KEY),
  timestamp: new Date().toISOString(),
}))
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }), requireSupabase, authRouter)
app.use('/api/tools', toolsRouter)
app.use('/api/ai', aiRouter)
app.use('/api/tool-likes', requireSupabase, toolLikesRouter)
app.use('/api/jobs', requireSupabase, jobsRouter)
app.use('/api/media', requireSupabase, mediaRouter)
app.use('/api/profile', requireSupabase, publicProfileRouter)
app.use('/api/profile', requireSupabase, profileRouter)
app.use('/api/social', rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }), requireSupabase, socialRouter)
app.use('/api/share', requireSupabase, shareRouter)
app.use('/api/blog', requireSupabase, blogRouter)
app.use('/api/admin', requireSupabase, adminRouter)
app.use('/api/*path', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }))
app.use((_req, res) => res.status(404).json({ error: 'Page not found.' }))
app.use(errorHandler)

const httpServer = createServer(app)
const io = new SocketServer(httpServer, {
  cors: { origin(origin, callback) { callback(null, !origin || allowedOrigins.has(origin)) }, methods: ['GET', 'POST'] },
  path: '/socket.io',
})
setRealtimeServer(io)
const onlineUsers = new Set()
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token
    if (!token || !supabaseAdmin) return next(new Error('Authentication required.'))
    const { data, error } = await supabaseAdmin.auth.getUser(token)
    if (error || !data.user) return next(new Error('Authentication required.'))
    socket.user = data.user
    return next()
  } catch { return next(new Error('Authentication required.')) }
})
io.on('connection', socket => {
  const uid = socket.user.id
  socket.join(userRoom(uid))
  socket.emit('presence:snapshot', [...onlineUsers])
  if (!onlineUsers.has(uid)) io.emit('presence:update', { user_id: uid, online: true })
  onlineUsers.add(uid)
  socket.on('conversation:join', async conversationId => {
    if (typeof conversationId !== 'string' || !await isActiveConversationMember(conversationId, uid)) return
    socket.join(`conversation:${conversationId}`)
  })
  socket.on('conversation:leave', conversationId => socket.leave(`conversation:${conversationId}`))
  socket.on('typing', async ({ conversation_id: conversationId, typing } = {}) => {
    if (typeof conversationId !== 'string' || !await isActiveConversationMember(conversationId, uid)) return
    socket.to(`conversation:${conversationId}`).emit('typing', { conversation_id: conversationId, user_id: uid, typing: Boolean(typing) })
  })
  socket.on('disconnect', async () => {
    const remaining = await io.in(userRoom(uid)).fetchSockets()
    if (!remaining.length) { onlineUsers.delete(uid); io.emit('presence:update', { user_id: uid, online: false }) }
  })
})
httpServer.listen(port, () => console.log(`Toolify API listening on port ${port}`))
