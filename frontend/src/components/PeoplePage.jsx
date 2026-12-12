import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Check, Clock3, FileText, Search, Trash2, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../lib/api.js'
import { ProfileAvatar } from './ProfileAvatar.jsx'
import { useBrandedDialog } from './BrandedDialog.jsx'
import './PeoplePage.css'

const accessOptions = [
  ['7d', '7 days'], ['10d', '10 days'], ['15d', '15 days'], ['30d', '1 month'], ['permanent', 'No expiry'],
]

function accessLabel(request) {
  if (request.status !== 'approved') return request.status
  if (request.access_expires_at && new Date(request.access_expires_at).getTime() <= Date.now()) return 'expired'
  return request.access_duration === 'permanent' ? 'Available permanently' : `Available until ${new Date(request.access_expires_at).toLocaleDateString()}`
}

export default function PeoplePage({ session }) {
  const {prompt,confirm}=useBrandedDialog()
  const [query, setQuery] = useState('')
  const [profiles, setProfiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [fileRequests, setFileRequests] = useState([])
  const [jobs, setJobs] = useState([])
  const [jobChoice, setJobChoice] = useState({})
  const [durationChoice, setDurationChoice] = useState({})
  const [requestsLoading, setRequestsLoading] = useState(Boolean(session))
  const [activeRequestId, setActiveRequestId] = useState('')
  const [searchParams, setSearchParams] = useSearchParams()
  const linkedRequestId = searchParams.get('request')
  const activeRequest = useMemo(() => fileRequests.find(item => item.id === activeRequestId), [fileRequests, activeRequestId])

  useEffect(() => {
    let active = true
    const value = query.trim()
    if (value.length < 2) { setProfiles([]); return () => { active = false } }
    setBusy(true)
    const timer = window.setTimeout(() => api.profile.search(value)
      .then(items => { if (active) setProfiles(items) })
      .catch(() => { if (active) setProfiles([]) })
      .finally(() => { if (active) setBusy(false) }), 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query])

  useEffect(() => {
    if (!session?.user?.id) { setRequestsLoading(false); setFileRequests([]); setJobs([]); return }
    let active = true
    setRequestsLoading(true)
    // Keep the request inbox available if a separate saved-files endpoint is having trouble.
    api.social.fileRequests().then(items => { if (active) setFileRequests(items) })
      .catch(error => { if (active) toast.error(error.response?.data?.error || 'File requests could not be loaded.') })
      .finally(() => { if (active) setRequestsLoading(false) })
    api.jobs.list({ limit: 100 }).then(result => { if (active) setJobs(result.jobs || []) })
      .catch(error => { if (active) toast.error(error.response?.data?.error || 'Your saved files could not be loaded.') })
    return () => { active = false }
  }, [session?.user?.id])

  useEffect(() => {
    if (linkedRequestId && fileRequests.some(request => request.id === linkedRequestId)) setActiveRequestId(linkedRequestId)
  }, [linkedRequestId, fileRequests])

  async function reloadRequests() {
    const items = await api.social.fileRequests()
    setFileRequests(items)
  }

  function closeRequest() {
    setActiveRequestId('')
    if (searchParams.has('request')) {
      const next = new URLSearchParams(searchParams)
      next.delete('request')
      setSearchParams(next, { replace: true })
    }
  }

  async function requestFile(profile) {
    if (!session) { toast.error('Sign in to request a file.'); return }
    const message = await prompt(`Request a file from @${profile.username}`,'','Tell them which file you need.')
    if (message === null) return
    try {
      const request = await api.social.requestFile(profile.username, message)
      await reloadRequests()
      setActiveRequestId(request.id)
      toast.success('File request sent.')
    } catch (error) { toast.error(error.response?.data?.error || 'Could not send the file request.') }
  }

  async function respondFile(request, status) {
    const job_id = status === 'approved' ? jobChoice[request.id] : undefined
    const access_duration = durationChoice[request.id] || '30d'
    if (status === 'approved' && !job_id) { toast.error('Choose one of your saved files first.'); return }
    try {
      await api.social.respondFileRequest(request.id, status, job_id, access_duration)
      await reloadRequests()
      toast.success(status === 'approved' ? 'File shared securely.' : 'Request declined.')
    } catch (error) { toast.error(error.response?.data?.error || 'Could not update the file request.') }
  }

  async function deleteRequest(request) {
    if (!await confirm('Delete this file request?','This also revokes any active file access.')) return
    try {
      await api.social.deleteFileRequest(request.id)
      setFileRequests(current => current.filter(item => item.id !== request.id))
      closeRequest()
      toast.success('File request deleted.')
    } catch (error) { toast.error(error.response?.data?.error || 'Could not delete the file request.') }
  }

  const otherPerson = activeRequest && (activeRequest.requester_id === session?.user?.id ? activeRequest.recipient : activeRequest.requester)
  const incoming = activeRequest?.recipient_id === session?.user?.id
  const isExpired = activeRequest?.access_expires_at && new Date(activeRequest.access_expires_at).getTime() <= Date.now()
  const incomingRequests = fileRequests.filter(request => request.recipient_id === session?.user?.id)
  const sentRequests = fileRequests.filter(request => request.requester_id === session?.user?.id)

  function renderRequestSection(title, description, requests, emptyMessage) {
    return <section className="request-group" aria-label={title}>
      <div className="request-group-head"><span><b>{title}</b><small>{description}</small></span><span className="request-group-count">{requests.length}</span></div>
      {requests.length ? <div className="file-request-list">{requests.map(request => {
        const isIncoming = request.recipient_id === session.user.id
        const person = isIncoming ? request.requester : request.recipient
        const expired = request.access_expires_at && new Date(request.access_expires_at).getTime() <= Date.now()
        return <article className={'file-request-row' + (linkedRequestId === request.id ? ' highlighted' : '')} key={request.id}>
          <ProfileAvatar className="file-request-avatar" user={person || {}} size={48}/>
          <div className="file-request-copy"><b>{isIncoming ? `${person?.display_name || person?.username || 'A member'} sent a file request` : `Request to ${person?.display_name || person?.username || 'a member'}`}</b><small>{request.message || request.file?.output_name || 'No message included'}</small><span className={'request-status request-status-' + (expired ? 'expired' : request.status)}>{accessLabel(request)}</span></div>
          <button className="button button-outline button-small" onClick={() => setActiveRequestId(request.id)}>Review</button>
        </article>
      })}</div> : <p className="request-group-empty">{emptyMessage}</p>}
    </section>
  }

  return <div className="page-wrap people-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span>People</div>
    <div className="page-heading"><div className="section-kicker">FILE REQUESTS</div><h1>Find people.</h1><p>Request a file or share a saved output with access that expires when you choose.</p></div>
    {session && <section className="people-inbox"><div className="people-inbox-head"><span><b>Your file requests</b><small>Review requests you received and track the files you requested.</small></span><span className="people-inbox-count">{fileRequests.length}</span></div>
      {requestsLoading ? <div className="empty-state"><span className="busy-loader"/>Loading file requests…</div> : <div className="request-groups">
        {renderRequestSection('Received requests', 'People asking you to share a saved file.', incomingRequests, 'No one has requested a file from you yet.')}
        {renderRequestSection('Requests you sent', 'Files you asked other members to share.', sentRequests, 'You have not requested any files yet.')}
      </div>}
    </section>}
    <label className="directory-search"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search usernames" aria-label="Search usernames"/></label>
    {busy && <p className="people-help">Searching…</p>}{query.trim().length < 2 ? <p className="people-help">Enter at least 2 characters.</p> : !busy && !profiles.length ? <div className="empty-state"><Users/><h3>No profiles found</h3><p>Try another username.</p></div> : <div className="people-grid">{profiles.map(profile => <div className="person-card" key={profile.username}><Link className="person-card-profile" to={'/u/' + profile.username}><ProfileAvatar user={profile} size={54}/><span><b>{profile.display_name || profile.username}</b><small>@{profile.username}</small></span></Link><button className="button button-outline button-small" onClick={() => requestFile(profile)}>Request file</button></div>)}</div>}

    {activeRequest && <div className="request-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeRequest() }}><section className="request-modal" role="dialog" aria-modal="true" aria-labelledby="request-modal-title"><button className="icon-button request-modal-close" onClick={closeRequest} aria-label="Close request"><X size={18}/></button>
      <div className="section-kicker">SECURE FILE REQUEST</div><h2 id="request-modal-title">{incoming ? 'Review request' : 'Shared file request'}</h2>
      <div className="request-person"><ProfileAvatar user={otherPerson || {}} size={58}/><span><b>{otherPerson?.display_name || otherPerson?.username || 'Toolify member'}</b><small>{otherPerson?.username ? '@' + otherPerson.username : ''}</small></span></div>
      {activeRequest.message && <blockquote className="request-message">{activeRequest.message}</blockquote>}
      {activeRequest.file && <div className="request-file-summary"><FileText size={18}/><span><b>{activeRequest.file.output_name}</b><small>{activeRequest.file.output_mime?.split('/').pop()?.toUpperCase()} · {Math.ceil(Number(activeRequest.file.output_bytes || 0) / 1024)} KB</small></span></div>}
      <div className="request-access-note"><Clock3 size={16}/><span>{accessLabel(activeRequest)}</span></div>
      {incoming && activeRequest.status === 'pending' && <div className="request-approval-fields"><label className="field-label">Choose a saved file<select className="text-input" value={jobChoice[activeRequest.id] || ''} onChange={event => setJobChoice(current => ({ ...current, [activeRequest.id]: event.target.value }))}><option value="">Choose a file…</option>{jobs.map(job => <option key={job.id} value={job.id}>{job.output_name}</option>)}</select></label><label className="field-label">Access duration<select className="text-input" value={durationChoice[activeRequest.id] || '30d'} onChange={event => setDurationChoice(current => ({ ...current, [activeRequest.id]: event.target.value }))}>{accessOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>}
      {!incoming && activeRequest.status === 'approved' && !isExpired && <button className="button button-primary request-download" onClick={() => api.social.downloadSharedFile(activeRequest.id).catch(error => toast.error(error.message || 'Download failed.'))}><Check size={16}/> Download shared file</button>}
      <div className="request-modal-actions">{incoming && activeRequest.status === 'pending' && <><button className="button button-outline" onClick={() => respondFile(activeRequest, 'rejected')}>Decline</button><button className="button button-primary" onClick={() => respondFile(activeRequest, 'approved')}>Share file</button></>}<button className="button button-outline request-delete" onClick={() => deleteRequest(activeRequest)}><Trash2 size={15}/> Delete request</button></div>
    </section></div>}
  </div>
}
