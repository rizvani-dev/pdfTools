import { useEffect, useState } from 'react'
import { Cloud, LoaderCircle, RefreshCw, Unlink } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../lib/api.js'
import { useBrandedDialog } from './BrandedDialog.jsx'

export default function DriveSettings() {
  const {confirm}=useBrandedDialog()
  const [connection, setConnection] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const params = new URLSearchParams(window.location.search)
    if (params.has('drive')) {
      if (params.get('drive') === 'connected') toast.success('Google Drive connected.')
      else toast.error('Google Drive could not be connected. Try again.')
      params.delete('drive')
      const rest = params.toString()
      window.history.replaceState({}, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
    }
    api.drive.status().then(value => { if (active) setConnection(value) })
      .catch(() => { if (active) setError('Google Drive status is unavailable.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  async function connect() {
    setBusy(true); setError('')
    try { window.location.assign(await api.drive.connect()) }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not start Google Drive connection.'); setBusy(false) }
  }

  async function setPreference(value) {
    setBusy(true); setError('')
    try { await api.drive.preference(value); setConnection(current => ({ ...current, storage_preference: value })) }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not update storage preference.') }
    finally { setBusy(false) }
  }

  async function disconnect() {
    if (!await confirm('Disconnect Google Drive?','Toolify-managed Drive files must be deleted first.')) return
    setBusy(true); setError('')
    try { await api.drive.disconnect(); setConnection(null); toast.success('Google Drive disconnected.') }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not disconnect Google Drive.') }
    finally { setBusy(false) }
  }

  return <section className="drive-settings">
    <div className="drive-settings-head"><span className="drive-settings-icon"><Cloud size={19}/></span><div><h3>Google Drive storage</h3><p>Save new files to your Drive while managing them from Toolify.</p></div></div>
    {loading ? <div className="drive-settings-status"><LoaderCircle className="spin" size={16}/> Checking connection…</div> : connection ? <>
      <div className="drive-connected"><span className="status-dot published"/> Connected as <b>{connection.google_email}</b></div>
      {connection.storage_quota && <div className="drive-quota">Google Drive: {formatBytes(connection.storage_quota.usage)} used{connection.storage_quota.limit ? ` of ${formatBytes(connection.storage_quota.limit)}` : ''}</div>}
      <label className="field-label">Default storage for new files<select className="text-input" disabled={busy} value={connection.storage_preference || 'auto'} onChange={event => setPreference(event.target.value)}>
        <option value="auto">Local first, then Google Drive when local storage is full</option><option value="local">Toolify local storage</option><option value="google_drive">Google Drive</option>
      </select></label>
      <button type="button" className="button button-outline button-small" disabled={busy} onClick={disconnect}>{busy ? <LoaderCircle className="spin" size={14}/> : <Unlink size={14}/>} Disconnect Drive</button>
    </> : <button type="button" className="button button-outline" disabled={busy} onClick={connect}>{busy ? <LoaderCircle className="spin" size={15}/> : <RefreshCw size={15}/>} Connect Google Drive</button>}
    {error && <div className="alert alert-error" role="alert">{error}</div>}
  </section>
}

function formatBytes(value) {
  const bytes = Number(value || 0)
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes / 1024, index = 0
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index++ }
  return `${size.toFixed(1)} ${units[index]}`
}
