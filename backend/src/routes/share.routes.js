import { Router } from 'express'
import { normalizePublicMediaUrl, supabaseAdmin } from '../lib/supabase.js'
import { toolifyFilename } from '../lib/filenames.js'
import { emitUser } from '../services/realtime.js'
import { downloadSavedFile } from '../services/saved-files.js'

export const shareRouter = Router()

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

async function getActiveShare(token) {
  const { data, error } = await supabaseAdmin.from('file_shares').select('token,job_id,user_id,created_at').eq('token', token).maybeSingle()
  if (error) throw error
  if (!data) return null
  // Resolve the referenced job explicitly. PostgREST relationship inference
  // can return null on deployments with an older cached schema even while
  // both rows exist, which previously made valid share tokens look deleted.
  const { data: job, error: jobError } = await supabaseAdmin.from('jobs')
    .select('id,output_name,output_mime,storage_path,storage_provider,google_drive_file_id,user_id,output_bytes,created_at').eq('id', data.job_id).maybeSingle()
  if (jobError) throw jobError
  if (!job || (job.storage_provider === 'google_drive' ? !job.google_drive_file_id : !job.storage_path)) return null
  const { data: owner, error: ownerError } = await supabaseAdmin.from('profiles')
    .select('username,display_name,avatar_url,bio').eq('id', job.user_id).maybeSingle()
  if (ownerError) throw ownerError
  return { ...data, job, owner: owner || {} }
}

shareRouter.get('/:token/details', async (req, res, next) => {
  try {
    const share = await getActiveShare(req.params.token)
    if (!share) return res.status(404).json({ error: 'This shared file is unavailable or has been deleted.' })
    const { data: views, error: viewError } = await supabaseAdmin.rpc('record_file_share_click', { share_token: req.params.token })
    if (viewError) throw viewError
    emitUser(share.user_id, 'share:click', { token: share.token, click_count: Number(views || 0) })
    res.set('Cache-Control', 'private, no-store')
    return res.json({ file: { title: share.job.output_name, size: share.job.output_bytes, created_at: share.job.created_at,
      views: Number(views || 0), owner: { username: share.owner.username || '', display_name: share.owner.display_name || share.owner.username || 'Toolify member', avatar_url: normalizePublicMediaUrl(share.owner.avatar_url) || '', bio: share.owner.bio || '' } } })
  } catch (error) { return next(error) }
})

shareRouter.get('/:token', async (req, res, next) => {
  try {
    const share = await getActiveShare(req.params.token)
    if (!share) return res.status(404).send('This shared file is unavailable or has been deleted.')
    const title = `${share.job.output_name} · Shared with you on Toolify`
    const description = 'A PDF shared with you on Toolify. Open the link to download this file.'
    const siteOrigin = (process.env.PUBLIC_SITE_URL || req.get('origin') || '').replace(/\/$/, '')
    const canonical = `${siteOrigin}/share/${encodeURIComponent(req.params.token)}`
    const apiOrigin = (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '').replace(/\/api$/, '')
    const downloadUrl = `${apiOrigin}/api/share/${encodeURIComponent(req.params.token)}/download`
    const imageUrl = `${(process.env.PUBLIC_SITE_URL || req.get('origin') || '').replace(/\/$/, '')}/toolify-icon-512.png`
    res.set('Cache-Control', 'no-store')
    return res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Toolify"><meta property="og:title" content="${escapeHtml(share.job.output_name)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:image" content="${escapeHtml(imageUrl)}"><meta property="og:url" content="${escapeHtml(canonical)}"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="${escapeHtml(share.job.output_name)}"><meta name="twitter:description" content="${escapeHtml(description)}"></head><body style="margin:0;background:#f3f7fc;color:#20364f;font:16px system-ui,sans-serif"><main style="max-width:520px;margin:12vh auto;padding:32px;border:1px solid #dce5ef;border-radius:20px;background:white;box-shadow:0 12px 38px #19385812"><div style="color:#236fd1;font-size:13px;font-weight:800;letter-spacing:.08em">TOOLIFY · SHARED PDF</div><h1 style="font-size:26px;overflow-wrap:anywhere">${escapeHtml(share.job.output_name)}</h1><p>${escapeHtml(description)}</p><a href="${escapeHtml(downloadUrl)}" style="display:inline-block;margin-top:12px;padding:13px 19px;border-radius:12px;background:#236fd1;color:white;text-decoration:none;font-weight:700">Download file</a></main></body></html>`)
  } catch (error) { return next(error) }
})

shareRouter.get('/:token/download', async (req, res, next) => {
  try {
    const share = await getActiveShare(req.params.token)
    if (!share) return res.status(404).json({ error: 'This shared file is unavailable or has been deleted.' })
    const bytes = await downloadSavedFile(share.job.user_id, share.job)
    const outputName = toolifyFilename(share.job.output_name)
    res.set({ 'Content-Type': share.job.output_mime || 'application/pdf', 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="${outputName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
    return res.send(bytes)
  } catch (error) { return next(error) }
})
