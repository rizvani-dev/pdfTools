import { Router } from 'express'
import { z } from 'zod'
import { toolifyFilename } from '../lib/filenames.js'
import { normalizePublicMediaUrl, supabaseAdmin } from '../lib/supabase.js'
import { requireAuth } from '../middleware/auth.js'
import { emitConversation, notifyUser } from '../services/realtime.js'

export const socialRouter = Router()
socialRouter.use(requireAuth)

async function member(conversationId, userId, requireActive = true) {
  const { data, error } = await supabaseAdmin.from('conversation_members')
    .select('conversation_id,user_id,status,role').eq('conversation_id', conversationId).eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data && (!requireActive || data.status === 'active') ? data : null
}

async function canMessage(conversationId, userId) {
  if (!await member(conversationId, userId)) return false
  const { data: conversation, error } = await supabaseAdmin.from('conversations').select('kind').eq('id', conversationId).maybeSingle()
  if (error) throw error
  if (conversation?.kind !== 'direct') return Boolean(conversation)
  const { data: members, error: memberError } = await supabaseAdmin.from('conversation_members').select('status').eq('conversation_id', conversationId)
  if (memberError) throw memberError
  return members?.length === 2 && members.every(row => row.status === 'active')
}

async function withSenderProfiles(messages) {
  const ids = [...new Set(messages.map(message => message.sender_id))]
  const { data: profiles, error } = ids.length
    ? await supabaseAdmin.from('profiles').select('id,username,display_name,avatar_url').in('id', ids)
    : { data: [], error: null }
  if (error) throw error
  const byId = new Map((profiles || []).map(profile => [profile.id, { ...profile, avatar_url: normalizePublicMediaUrl(profile.avatar_url) }]))
  return messages.map(message => ({ ...message, sender: byId.get(message.sender_id) || null }))
}

socialRouter.get('/notifications', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('notifications')
      .select('id,type,title,body,href,created_at,read_at').eq('user_id', req.user.id)
      .order('created_at', { ascending: false }).limit(40)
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

socialRouter.get('/conversations', async (req, res, next) => {
  try {
    const { data: memberships, error } = await supabaseAdmin.from('conversation_members')
      .select('conversation_id,status,role').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const ids = (memberships || []).map(row => row.conversation_id)
    const { data: conversations, error: conversationError } = ids.length
      ? await supabaseAdmin.from('conversations').select('id,kind,name,created_at,updated_at').in('id', ids).order('updated_at', { ascending: false })
      : { data: [], error: null }
    if (conversationError) throw conversationError
    const memberRows = ids.length ? await supabaseAdmin.from('conversation_members').select('conversation_id,user_id,status,role').in('conversation_id', ids) : { data: [], error: null }
    if (memberRows.error) throw memberRows.error
    const otherIds = [...new Set((memberRows.data || []).filter(row => row.user_id !== req.user.id).map(row => row.user_id))]
    const profiles = otherIds.length ? await supabaseAdmin.from('profiles').select('id,username,display_name,avatar_url').in('id', otherIds) : { data: [], error: null }
    if (profiles.error) throw profiles.error
    const profileById = new Map((profiles.data || []).map(profile => [profile.id, { ...profile, avatar_url: normalizePublicMediaUrl(profile.avatar_url) }]))
    const statusById = new Map((memberships || []).map(row => [row.conversation_id, row]))
    return res.json({ conversations: (conversations || []).map(conversation => ({ ...conversation, membership: statusById.get(conversation.id), members: (memberRows.data || []).filter(row => row.conversation_id === conversation.id).map(row => ({ ...row, profile: profileById.get(row.user_id) || null })) })) })
  } catch (error) { return next(error) }
})

socialRouter.post('/direct/:username', async (req, res, next) => {
  try {
    const { data: target, error } = await supabaseAdmin.from('profiles').select('id,username,display_name').eq('username', String(req.params.username).toLowerCase()).maybeSingle()
    if (error) throw error
    if (!target || target.id === req.user.id) return res.status(404).json({ error: 'This user is unavailable.' })
    const { data: existing, error: lookupError } = await supabaseAdmin.from('conversations').select('id')
      .eq('kind', 'direct').contains('participant_ids', [req.user.id, target.id]).maybeSingle()
    if (lookupError && lookupError.code !== 'PGRST116') throw lookupError
    if (existing) {
      const invite = await member(existing.id, target.id, false)
      if (invite?.status === 'rejected') {
        await supabaseAdmin.from('conversation_members').update({ status: 'pending' }).eq('conversation_id', existing.id).eq('user_id', target.id)
        await notifyUser(supabaseAdmin, target.id, { type: 'message_request', title: 'New message request', body: 'Someone would like to chat with you.', href: '/people' })
      }
      return res.json({ conversation_id: existing.id })
    }
    const { data: conversation, error: createError } = await supabaseAdmin.from('conversations').insert({ kind: 'direct', participant_ids: [req.user.id, target.id] }).select('id').single()
    if (createError) throw createError
    const { error: memberError } = await supabaseAdmin.from('conversation_members').insert([
      { conversation_id: conversation.id, user_id: req.user.id, status: 'active', role: 'member' },
      { conversation_id: conversation.id, user_id: target.id, status: 'pending', role: 'member' },
    ])
    if (memberError) throw memberError
    await notifyUser(supabaseAdmin, target.id, { type: 'message_request', title: 'New message request', body: 'Someone would like to chat with you.', href: '/people' })
    return res.status(201).json({ conversation_id: conversation.id })
  } catch (error) { return next(error) }
})

socialRouter.post('/groups', async (req, res, next) => {
  try {
    const parsed = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).optional().default(''), usernames: z.array(z.string().min(3).max(30)).max(50).default([]) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Enter a group name and valid member usernames.' })
    const names = [...new Set(parsed.data.usernames.map(name => name.toLowerCase()))]
    const found = names.length ? await supabaseAdmin.from('profiles').select('id,username').in('username', names) : { data: [], error: null }
    if (found.error) throw found.error
    if (found.data.length !== names.length) return res.status(400).json({ error: 'One or more usernames could not be found.' })
    if (found.data.some(user => user.id === req.user.id)) return res.status(400).json({ error: 'You are already the group owner.' })
    const { data: conversation, error } = await supabaseAdmin.from('conversations').insert({ kind: 'group', name: parsed.data.name, description: parsed.data.description, participant_ids: [req.user.id, ...found.data.map(user => user.id)] }).select('id').single()
    if (error) throw error
    const rows = [{ conversation_id: conversation.id, user_id: req.user.id, status: 'active', role: 'owner' }, ...found.data.map(user => ({ conversation_id: conversation.id, user_id: user.id, status: 'pending', role: 'member' }))]
    const inserted = await supabaseAdmin.from('conversation_members').insert(rows)
    if (inserted.error) throw inserted.error
    await Promise.all(found.data.map(user => notifyUser(supabaseAdmin, user.id, { type: 'group_invite', title: 'Group invitation', body: `You are invited to ${parsed.data.name}.`, href: '/people' })))
    return res.status(201).json({ conversation_id: conversation.id })
  } catch (error) { return next(error) }
})

socialRouter.post('/conversations/:id/approve', async (req, res, next) => {
  try {
    const invite = await member(req.params.id, req.user.id, false)
    if (!invite || invite.status !== 'pending') return res.status(404).json({ error: 'This invitation is no longer available.' })
    const { error } = await supabaseAdmin.from('conversation_members').update({ status: 'active', approved_at: new Date().toISOString() }).eq('conversation_id', req.params.id).eq('user_id', req.user.id).eq('status', 'pending')
    if (error) throw error
    const { data: conversation } = await supabaseAdmin.from('conversations').select('name,participant_ids').eq('id', req.params.id).single()
    const ownerId = (conversation?.participant_ids || []).find(id => id !== req.user.id)
    if (ownerId) await notifyUser(supabaseAdmin, ownerId, { type: 'membership_approved', title: 'Invitation accepted', body: conversation.name ? `A member joined ${conversation.name}.` : 'Your message request was accepted.', href: '/people' })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

socialRouter.post('/conversations/:id/reject', async (req, res, next) => {
  try {
    const invite = await member(req.params.id, req.user.id, false)
    if (!invite || invite.status !== 'pending') return res.status(404).json({ error: 'This invitation is no longer available.' })
    const { error } = await supabaseAdmin.from('conversation_members').update({ status: 'rejected' }).eq('conversation_id', req.params.id).eq('user_id', req.user.id).eq('status', 'pending')
    if (error) throw error
    const { data: conversation } = await supabaseAdmin.from('conversations').select('name,participant_ids').eq('id', req.params.id).single()
    const ownerId = (conversation?.participant_ids || []).find(id => id !== req.user.id)
    if (ownerId) await notifyUser(supabaseAdmin, ownerId, { type: 'membership_rejected', title: 'Invitation declined', body: conversation.name ? `A member declined ${conversation.name}.` : 'Your message request was declined.', href: '/people' })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

socialRouter.get('/conversations/:id/messages', async (req, res, next) => {
  try {
    if (!await canMessage(req.params.id, req.user.id)) return res.status(403).json({ error: 'All participants must accept before this conversation is available.' })
    const before = req.query.before ? new Date(String(req.query.before)).toISOString() : null
    let query = supabaseAdmin.from('messages').select('id,conversation_id,sender_id,body,created_at').eq('conversation_id', req.params.id).order('created_at', { ascending: false }).limit(50)
    if (before) query = query.lt('created_at', before)
    const { data, error } = await query
    if (error) throw error
    return res.json({ messages: await withSenderProfiles((data || []).reverse()) })
  } catch (error) { return next(error) }
})

socialRouter.post('/conversations/:id/messages', async (req, res, next) => {
  try {
    if (!await canMessage(req.params.id, req.user.id)) return res.status(403).json({ error: 'All participants must accept before this conversation is available.' })
    const parsed = z.object({ body: z.string().trim().min(1).max(4000) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Write a message before sending.' })
    const { data, error } = await supabaseAdmin.from('messages').insert({ conversation_id: req.params.id, sender_id: req.user.id, body: parsed.data.body }).select('id,conversation_id,sender_id,body,created_at').single()
    if (error) throw error
    await supabaseAdmin.from('conversations').update({ updated_at: data.created_at }).eq('id', req.params.id)
    const [message] = await withSenderProfiles([data])
    emitConversation(req.params.id, 'message:new', message)
    const { data: participants } = await supabaseAdmin.from('conversation_members').select('user_id').eq('conversation_id', req.params.id).eq('status', 'active').neq('user_id', req.user.id)
    await Promise.all((participants || []).map(row => notifyUser(supabaseAdmin, row.user_id, { type: 'message', title: 'New message', body: parsed.data.body.slice(0, 140), href: '/people' })))
    return res.status(201).json({ message })
  } catch (error) { return next(error) }
})

socialRouter.get('/file-requests', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from('file_requests').select('id,requester_id,recipient_id,message,status,job_id,created_at,updated_at')
      .or(`requester_id.eq.${req.user.id},recipient_id.eq.${req.user.id}`).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const users = [...new Set((data || []).flatMap(row => [row.requester_id, row.recipient_id]))]
    const profiles = users.length ? await supabaseAdmin.from('profiles').select('id,username,display_name,avatar_url').in('id', users) : { data: [], error: null }
    if (profiles.error) throw profiles.error
    const byId = new Map((profiles.data || []).map(profile => [profile.id, { ...profile, avatar_url: normalizePublicMediaUrl(profile.avatar_url) }]))
    const jobIds = [...new Set((data || []).filter(row => row.job_id).map(row => row.job_id))]
    const jobs = jobIds.length ? await supabaseAdmin.from('jobs').select('id,output_name,output_mime,output_bytes').in('id', jobIds) : { data: [], error: null }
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
    await notifyUser(supabaseAdmin, recipient.id, { type: 'file_request', title: 'File request', body: parsed.data.message || 'Someone has requested a file from you.', href: '/people' })
    return res.status(201).json({ request: data })
  } catch (error) { return next(error) }
})

socialRouter.patch('/file-requests/:id', async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(['approved','rejected']), job_id: z.string().uuid().optional() }).safeParse(req.body)
    if (!parsed.success || (parsed.data.status === 'approved' && !parsed.data.job_id)) return res.status(400).json({ error: 'Choose whether to approve this request and select a file.' })
    const { data: request, error } = await supabaseAdmin.from('file_requests').select('id,requester_id,recipient_id,status').eq('id', req.params.id).eq('recipient_id', req.user.id).eq('status', 'pending').maybeSingle()
    if (error) throw error
    if (!request) return res.status(404).json({ error: 'This file request is no longer available.' })
    if (parsed.data.status === 'approved') {
      const { data: job, error: jobError } = await supabaseAdmin.from('jobs').select('id,storage_path').eq('id', parsed.data.job_id).eq('user_id', req.user.id).maybeSingle()
      if (jobError) throw jobError
      if (!job?.storage_path) return res.status(404).json({ error: 'Choose a file saved in your account.' })
    }
    const { error: updateError } = await supabaseAdmin.from('file_requests').update({ status: parsed.data.status, job_id: parsed.data.status === 'approved' ? parsed.data.job_id : null, updated_at: new Date().toISOString() }).eq('id', request.id)
    if (updateError) throw updateError
    await notifyUser(supabaseAdmin, request.requester_id, { type: parsed.data.status === 'approved' ? 'file_shared' : 'file_request', title: parsed.data.status === 'approved' ? 'File request approved' : 'File request declined', body: parsed.data.status === 'approved' ? 'A file has been shared with you.' : 'The file request was declined.', href: '/people' })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})

socialRouter.get('/file-requests/:id/download', async (req, res, next) => {
  try {
    const { data: request, error } = await supabaseAdmin.from('file_requests').select('requester_id,recipient_id,status,job_id').eq('id', req.params.id).maybeSingle()
    if (error) throw error
    if (!request || request.requester_id !== req.user.id || !['approved','completed'].includes(request.status) || !request.job_id) return res.status(404).json({ error: 'This shared file is unavailable.' })
    const { data: job, error: jobError } = await supabaseAdmin.from('jobs').select('output_name,output_mime,storage_path').eq('id', request.job_id).eq('user_id', request.recipient_id).maybeSingle()
    if (jobError) throw jobError
    if (!job?.storage_path) return res.status(404).json({ error: 'This shared file is unavailable.' })
    const { data, error: downloadError } = await supabaseAdmin.storage.from('pdf-files').download(job.storage_path)
    if (downloadError) {
      if (/not found|object not found|404/i.test(`${downloadError.message} ${downloadError.statusCode || ''}`)) return res.status(404).json({ error: 'The file owner has removed this file.' })
      throw downloadError
    }
    const bytes = Buffer.from(await data.arrayBuffer()), filename = toolifyFilename(job.output_name)
    res.set({ 'Content-Type': job.output_mime || 'application/octet-stream', 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="${filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
    return res.send(bytes)
  } catch (error) { return next(error) }
})

export async function isActiveConversationMember(conversationId, userId) { return canMessage(conversationId, userId) }
