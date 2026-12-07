import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, Users } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../lib/api.js'
import { ProfileAvatar } from './ProfileAvatar.jsx'

export default function PeoplePage({ session }) {
  const [query, setQuery] = useState(''), [profiles, setProfiles] = useState([]), [busy, setBusy] = useState(false)
  const [fileRequests, setFileRequests] = useState([]), [jobs, setJobs] = useState([]), [jobChoice, setJobChoice] = useState({}), [requestsLoading, setRequestsLoading] = useState(Boolean(session))
  useEffect(() => {
    let active = true
    const value = query.trim()
    if (value.length < 2) { setProfiles([]); return () => { active = false } }
    setBusy(true)
    const timer = window.setTimeout(() => api.profile.search(value).then(items => { if (active) setProfiles(items) }).catch(() => { if (active) setProfiles([]) }).finally(() => { if (active) setBusy(false) }), 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query])
  useEffect(() => {
    if (!session?.user?.id) return
    let active = true
    Promise.all([api.social.fileRequests(), api.jobs.list()]).then(([requests, saved]) => { if (active) { setFileRequests(requests); setJobs(saved.jobs || []) } }).catch(() => {}).finally(() => { if (active) setRequestsLoading(false) })
    return () => { active = false }
  }, [session?.user?.id])
  async function requestFile(profile) {
    if (!session) { toast.error('Sign in to request a file.'); return }
    const message = window.prompt(`What file would you like to request from @${profile.username}?`, '')
    if (message === null) return
    try { await api.social.requestFile(profile.username, message); setFileRequests(await api.social.fileRequests()); toast.success('File request sent.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not send the file request.') }
  }
  async function respondFile(request, status) {
    const job_id = status === 'approved' ? jobChoice[request.id] : undefined
    if (status === 'approved' && !job_id) { toast.error('Choose one of your saved files first.'); return }
    try { await api.social.respondFileRequest(request.id, status, job_id); setFileRequests(await api.social.fileRequests()); toast.success(status === 'approved' ? 'File shared securely.' : 'Request declined.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not update the file request.') }
  }
  return <div className="page-wrap people-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span>People</div>
    <div className="page-heading"><div className="section-kicker">FILE REQUESTS</div><h1>Find people.</h1><p>Find a Toolify member and request a file. Shared files stay private to the people in the request.</p></div>
    {session && <section className="people-inbox"><div className="people-inbox-head"><span><b>File requests and shared files</b><small>Only files you own can be shared.</small></span></div>{requestsLoading ? <div className="empty-state"><span className="busy-loader"/>Loading file requests…</div> : fileRequests.length ? fileRequests.map(request => { const incoming = request.recipient_id === session.user.id; return <div className="file-request-row" key={request.id}><ProfileAvatar user={incoming ? request.requester : request.recipient} size={36}/><span><b>{incoming ? `${request.requester?.display_name || request.requester?.username} requested a file` : `Request to ${request.recipient?.display_name || request.recipient?.username}`}</b><small>{request.message || request.file?.output_name || request.status}</small></span>{incoming && request.status === 'pending' ? <><select className="text-input file-choice" aria-label="Choose a file to share" value={jobChoice[request.id] || ''} onChange={event => setJobChoice(current => ({ ...current, [request.id]: event.target.value }))}><option value="">Choose saved file…</option>{jobs.map(job => <option key={job.id} value={job.id}>{job.output_name}</option>)}</select><button className="button button-primary button-small" onClick={() => respondFile(request, 'approved')}>Share</button><button className="button button-outline button-small" onClick={() => respondFile(request, 'rejected')}>Decline</button></> : !incoming && request.status === 'approved' ? <button className="button button-primary button-small" onClick={() => api.social.downloadSharedFile(request.id).catch(error => toast.error(error.message || 'Download failed.'))}>Download</button> : <small className="request-status">{request.status}</small>}</div> }) : <p className="people-help">No file requests yet.</p>}</section>}
    <label className="directory-search"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search usernames" aria-label="Search usernames"/></label>
    {busy && <p className="people-help">Searching…</p>}{query.trim().length < 2 ? <p className="people-help">Enter at least 2 characters.</p> : !busy && !profiles.length ? <div className="empty-state"><Users/><h3>No profiles found</h3><p>Try another username.</p></div> : <div className="people-grid">{profiles.map(profile => <div className="person-card" key={profile.username}><Link className="person-card-profile" to={'/u/' + profile.username}><ProfileAvatar user={profile} size={54}/><span><b>{profile.display_name || profile.username}</b><small>@{profile.username}</small></span></Link><button className="button button-outline button-small" onClick={() => requestFile(profile)}>Request file</button></div>)}</div>}
  </div>
}
