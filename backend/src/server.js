import 'dotenv/config'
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
app.use('/api/share', requireSupabase, shareRouter)
app.use('/api/blog', requireSupabase, blogRouter)
app.use('/api/admin', requireSupabase, adminRouter)
app.use('/api/*path', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }))
app.use((_req, res) => res.status(404).json({ error: 'Page not found.' }))
app.use(errorHandler)

app.listen(port, () => console.log(`Toolify API listening on port ${port}`))
