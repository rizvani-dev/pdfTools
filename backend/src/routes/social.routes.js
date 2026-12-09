import { Router } from 'express'
import { z } from 'zod'
import { toolifyFilename } from '../lib/filenames.js'
import { normalizePublicMediaUrl, supabaseAdmin } from '../lib/supabase.js'
import { requireAuth } from '../middleware/auth.js'
import { notifyUser } from '../services/realtime.js'
import { downloadSavedFile } from '../services/saved-files.js'

export const socialRouter = Router()
socialRouter.use(requireAuth)

socialRouter.get('/notifications', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('notifications').select('id,type,title,body,href,created_at,read_at').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(40)
    if (error) throw error
    return res.json({ notifications: data || [] })
  } catch (error) { return next(error) }
})
socialRouter.patch('/notifications/read', async (req, res, next) => {
  try {
    const parsed = z.object({ id: z.string().uuid().optional(), all: z.boolean().optional() }).safeParse(req.body)
    if (!parsed.success || (!parsed.data.id && !parsed.data.all)) return res.status(400).json({ error: 'Choose a notification to mark as read.' })
    let query = supabaseAdmin.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', req.user.id).is('read_at', null)
    if (parsed.data.id) query = query.eq('id', parsed.data.id)
    const { error } = await query
    if (error) throw error
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

socialRouter.delete('/notifications', async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin.from('notifications').delete().eq('user_id', req.user.id)
    if (error) throw error
    return res.status(204).end()
  } catch (error) { return next(error) }
})

socialRouter.get('/file-requests', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('file_requests').select('id,requester_id,recipient_id,message,status,job_id,access_duration,access_expires_at,created_at,updated_at')
      .or(`requester_id.eq.${req.user.id},recipient_id.eq.${req.user.id}`).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const users = [...new Set((data || []).flatMap(row => [row.requester_id, row.recipient_id]))]
    const jobIds = [...new Set((data || []).filter(row => row.job_id).map(row => row.job_id))]
    const [profiles, jobs] = await Promise.all([
      users.length ? supabaseAdmin.from('profiles').select('id,username,display_name,avatar_url').in('id', users) : { data: [], error: null },
      jobIds.length ? supabaseAdmin.from('jobs').select('id,output_name,output_mime,output_bytes').in('id', jobIds) : { data: [], error: null },
    ])
    if (profiles.error) throw profiles.error
    const byId = new Map((profiles.data || []).map(profile => [profile.id, { ...profile, avatar_url: normalizePublicMediaUrl(profile.avatar_url) }]))
    if (jobs.error) throw jobs.error
    const jobsById = new Map((jobs.data || []).map(job => [job.id, job]))
    return res.json({ requests: (data || []).map(row => ({ ...row, requester: byId.get(row.requester_id), recipient: byId.get(row.recipient_id), file: jobsById.get(row.job_id) || null })) })
  } catch (error) { return next(error) }
})

socialRouter.post('/file-requests/:username', async (req, res, next) => {
  try {
    const parsed = z.object({ message: z.string().trim().max(500).optional().default('') }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'The request message is too long.' })
    const { data: recipient, error: profileError } = await supabaseAdmin.from('profiles').select('id').eq('username', String(req.params.username).toLowerCase()).maybeSingle()
    if (profileError) throw profileError
    if (!recipient || recipient.id === req.user.id) return res.status(404).json({ error: 'This user is unavailable.' })
    const { data, error } = await supabaseAdmin.from('file_requests').insert({ requester_id: req.user.id, recipient_id: recipient.id, message: parsed.data.message }).select('id,status,created_at').single()
    if (error) throw error
    await notifyUser(supabaseAdmin, recipient.id, { type: 'file_request', title: 'File request', body: parsed.data.message || 'Someone has requested a file from you.', href: `/people?request=${data.id}` })
    return res.status(201).json({ request: data })
  } catch (error) { return next(error) }
})

socialRouter.patch('/file-requests/:id', async (req, res, next) => {
  try {
    const parsed = z.object({
      status: z.enum(['approved','rejected']),
      job_id: z.string().uuid().optional(),
      access_duration: z.enum(['7d','10d','15d','30d','permanent']).optional().default('permanent'),
    }).safeParse(req.body)
    if (!parsed.success || (parsed.data.status === 'approved' && !parsed.data.job_id)) return res.status(400).json({ error: 'Choose whether to approve this request and select a file.' })
    const { data: request, error } = await supabaseAdmin.from('file_requests').select('id,requester_id,recipient_id,status').eq('id', req.params.id).eq('recipient_id', req.user.id).eq('status', 'pending').maybeSingle()
    if (error) throw error
    if (!request) return res.status(404).json({ error: 'This file request is no longer available.' })
    if (parsed.data.status === 'approved') {
      const { data: job, error: jobError } = await supabaseAdmin.from('jobs').select('id,storage_path,storage_provider,google_drive_file_id').eq('id', parsed.data.job_id).eq('user_id', req.user.id).maybeSingle()
      if (jobError) throw jobError
      if (!job || (job.storage_provider === 'google_drive' ? !job.google_drive_file_id : !job.storage_path)) return res.status(404).json({ error: 'Choose a file saved in your account.' })
    }
    const accessExpiresAt = parsed.data.status === 'approved' && parsed.data.access_duration !== 'permanent'
      ? new Date(Date.now() + Number.parseInt(parsed.data.access_duration, 10) * 24 * 60 * 60 * 1000).toISOString()
      : null
    const { data: updatedRequest, error: updateError } = await supabaseAdmin.from('file_requests').update({
      status: parsed.data.status,
      job_id: parsed.data.status === 'approved' ? parsed.data.job_id : null,
      access_duration: parsed.data.status === 'approved' ? parsed.data.access_duration : 'permanent',
      access_expires_at: accessExpiresAt,
      updated_at: new Date().toISOString(),
    }).eq('id', request.id).eq('recipient_id', req.user.id).eq('status', 'pending').select('id').maybeSingle()
    if (updateError) throw updateError
    if (!updatedRequest) return res.status(409).json({ error: 'This file request has already changed.' })
    await notifyUser(supabaseAdmin, request.requester_id, { type: parsed.data.status === 'approved' ? 'file_shared' : 'file_request', title: parsed.data.status === 'approved' ? 'File request approved' : 'File request declined', body: parsed.data.status === 'approved' ? 'A file has been shared with you.' : 'The file request was declined.', href: `/people?request=${request.id}` })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

socialRouter.delete('/file-requests/:id', async (req, res, next) => {
  try {
    const { data: request, error: findError } = await supabaseAdmin.from('file_requests')
      .select('id,requester_id,recipient_id').eq('id', req.params.id)
      .or(`requester_id.eq.${req.user.id},recipient_id.eq.${req.user.id}`).maybeSingle()
    if (findError) throw findError
    if (!request) return res.status(404).json({ error: 'File request not found.' })
    const { error } = await supabaseAdmin.from('file_requests').delete().eq('id', request.id)
    if (error) throw error
    const href = `/people?request=${request.id}`
    const { error: notificationError } = await supabaseAdmin.from('notifications').delete()
      .in('user_id', [request.requester_id, request.recipient_id]).eq('href', href)
    if (notificationError) console.warn('[social] could not remove file request notifications', notificationError.code)
    return res.status(204).end()
  } catch (error) { return next(error) }
})

socialRouter.get('/file-requests/:id/download', async (req, res, next) => {
  try {
    const { data: request, error } = await supabaseAdmin.from('file_requests').select('requester_id,recipient_id,status,job_id,access_expires_at').eq('id', req.params.id).maybeSingle()
    if (error) throw error
    if (!request || request.requester_id !== req.user.id || request.status !== 'approved' || !request.job_id) return res.status(404).json({ error: 'This shared file is unavailable.' })
    if (request.access_expires_at && new Date(request.access_expires_at).getTime() <= Date.now()) return res.status(410).json({ error: 'Access to this shared file has expired.' })
    const { data: job, error: jobError } = await supabaseAdmin.from('jobs').select('output_name,output_mime,storage_path,storage_provider,google_drive_file_id').eq('id', request.job_id).eq('user_id', request.recipient_id).maybeSingle()
    if (jobError) throw jobError
    if (!job || (job.storage_provider === 'google_drive' ? !job.google_drive_file_id : !job.storage_path)) return res.status(404).json({ error: 'This shared file is unavailable.' })
    const bytes = await downloadSavedFile(request.recipient_id, job), filename = toolifyFilename(job.output_name)
    res.set({ 'Content-Type': job.output_mime || 'application/octet-stream', 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="${filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
    return res.send(bytes)
  } catch (error) { return next(error) }
})
