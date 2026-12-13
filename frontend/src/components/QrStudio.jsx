import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Copy, Download, Eye, FileImage, Link2, LoaderCircle, QrCode, ShieldCheck, Trash2, Type, Wifi, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../lib/api.js'
import { useBrandedDialog } from './BrandedDialog.jsx'
import './QrStudio.css'

const tabs = [
  { id: 'link', label: 'Link', icon: Link2 },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi },
  { id: 'image', label: 'Image', icon: FileImage },
]

function wifiEscape(value) { return String(value).replace(/[\\;,:\"]/g, char => `\\${char}`) }
function isWebUrl(value) { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) } catch { return false } }
function frontendQrUrl(code) { return `${window.location.origin}/q/${encodeURIComponent(code.token)}` }
function downloadData(data, filename, type) {
  const anchor = document.createElement('a')
  anchor.href = type === 'url' ? data : URL.createObjectURL(new Blob([data], { type }))
  anchor.download = filename
  document.body.append(anchor); anchor.click(); anchor.remove()
  if (type !== 'url') window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000)
}

export default function QrStudio({ open, onClose, session, onSignIn }) {
  const { confirm } = useBrandedDialog()
  const dialogRef = useRef(null)
  const [generator, setGenerator] = useState(null)
  const [type, setType] = useState('link')
  const [label, setLabel] = useState('My QR code')
  const [url, setUrl] = useState('https://')
  const [text, setText] = useState('')
  const [ssid, setSsid] = useState('')
  const [wifiPassword, setWifiPassword] = useState('')
  const [security, setSecurity] = useState('WPA')
  const [hidden, setHidden] = useState(false)
  const [dark, setDark] = useState('#183b63')
  const [light, setLight] = useState('#ffffff')
  const [correction, setCorrection] = useState('M')
  const [qrData, setQrData] = useState('')
  const [qrError, setQrError] = useState('')
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState([])
  const [imageFile, setImageFile] = useState(null)
  const [imageUrl, setImageUrl] = useState('')
  const [imagePath, setImagePath] = useState('')
  const [imageBusy, setImageBusy] = useState(false)
  const [tracked, setTracked] = useState(null)

  const payload = useMemo(() => {
    if (type === 'link') return isWebUrl(url) ? url.trim() : ''
    if (type === 'image') return isWebUrl(imageUrl) ? imageUrl.trim() : ''
    if (type === 'text') return text.trim().slice(0, 2000)
    if (!ssid.trim()) return ''
    const passwordPart = security === 'nopass' ? '' : `P:${wifiEscape(wifiPassword)};`
    return `WIFI:T:${security};S:${wifiEscape(ssid)};${passwordPart}H:${hidden ? 'true' : 'false'};;`
  }, [type, url, imageUrl, text, ssid, security, wifiPassword, hidden])

  useEffect(() => {
    if (!open || generator) return
    let active = true
    import('qrcode').then(module => { if (active) setGenerator(() => module.default) })
      .catch(() => { if (active) setQrError('QR generation could not start. Reload the page and try again.') })
    return () => { active = false }
  }, [open, generator])

  useEffect(() => {
    const target = tracked?.visit_url || payload
    if (!open || !generator || !target) { setQrData(''); return }
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const result = await generator.toDataURL(target, { width: 400, margin: 3, errorCorrectionLevel: correction, color: { dark: `${dark}ff`, light: `${light}ff` } })
        if (active) { setQrData(result); setQrError('') }
      } catch { if (active) { setQrData(''); setQrError('This content is too long to fit in a QR code. Shorten it and try again.') } }
    }, 120)
    return () => { active = false; window.clearTimeout(timer) }
  }, [open, generator, payload, tracked?.visit_url, dark, light, correction])

  useEffect(() => {
    if (!open || !session) { setCodes([]); return }
    let active = true
    const refresh = () => api.qr.listMine().then(items => { if (active) setCodes((items || []).map(code => ({ ...code, visit_url: frontendQrUrl(code) }))) }).catch(() => {})
    refresh()
    const timer = window.setInterval(refresh, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [open, session?.user?.id])

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement
    window.requestAnimationFrame(() => dialogRef.current?.querySelector('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')?.focus())
    return () => previousFocus?.focus?.()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = event => {
      if (event.key === 'Escape' && !busy && !imageBusy) { event.preventDefault(); closeStudio(); return }
      if (event.key !== 'Tab') return
      const nodes = Array.from(dialogRef.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]') || []).filter(node => node.offsetParent !== null)
      if (!nodes.length) return
      const first = nodes[0], last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose, busy, imageBusy, imagePath, tracked, session])

  function switchType(next) { setType(next); setTracked(null); setQrError('') }
  async function cleanPendingImage() {
    if (imagePath && !tracked && session) await api.qr.discardImage(imagePath).catch(() => {})
  }
  async function closeStudio() { await cleanPendingImage(); onClose() }
  async function requireSignIn() { await cleanPendingImage(); onSignIn() }
  async function chooseImage(file) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setQrError('Choose a JPG, PNG, or WebP image up to 5 MB.'); return
    }
    if (imagePath && !tracked) api.qr.discardImage(imagePath).catch(() => {})
    setImageFile(file); setImageUrl(''); setImagePath(''); setTracked(null); setQrError('')
    if (!session) { setQrError('Sign in to upload an image. You can also paste a public image URL.'); return }
    setImageBusy(true)
    try {
      const uploaded = await api.qr.uploadImage(file)
      setImageUrl(uploaded.image_url); setImagePath(uploaded.image_path)
    } catch (error) { setQrError(error.response?.data?.error || 'The image could not be uploaded.') }
    finally { setImageBusy(false) }
  }

  async function saveTracked() {
    if (!session) { onSignIn(); return }
    if (!['link', 'image'].includes(type) || !payload || imageBusy || busy) return
    setBusy(true); setQrError('')
    try {
      const code = await api.qr.createTracked({ label: label.trim() || 'My QR code', kind: type, destination_url: payload, image_path: type === 'image' ? imagePath : '' })
      const result = { ...code, visit_url: frontendQrUrl(code) }
      setTracked(result); setCodes(current => [result, ...current.filter(item => item.id !== result.id)])
      toast.success('Scan tracking is ready.')
    } catch (error) { setQrError(error.response?.data?.error || 'Could not create tracked QR code. Apply the QR analytics database migration and try again.') }
    finally { setBusy(false) }
  }

  async function removeCode(code) {
    if (!await confirm('Delete this QR code?', 'Its scan history and hosted image will also be removed.')) return
    try {
      await api.qr.delete(code.id)
      setCodes(current => current.filter(item => item.id !== code.id))
      if (tracked?.id === code.id) setTracked(null)
      toast.success('QR code deleted.')
    } catch (error) { toast.error(error.response?.data?.error || 'Could not delete this QR code.') }
  }

  async function downloadPng() {
    if (!generator || !payload) return
    setBusy(true)
    try {
      const data = await generator.toDataURL(tracked?.visit_url || payload, { width: 1200, margin: 4, errorCorrectionLevel: correction, color: { dark: `${dark}ff`, light: `${light}ff` } })
      downloadData(data, `${(label || 'toolify-qr').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`, 'url')
    } catch { setQrError('Could not create the PNG file.') }
    finally { setBusy(false) }
  }

  async function downloadSvg() {
    if (!generator || !payload) return
    setBusy(true)
    try {
      const svg = await generator.toString(tracked?.visit_url || payload, { type: 'svg', margin: 4, errorCorrectionLevel: correction, color: { dark: `${dark}ff`, light: `${light}ff` } })
      downloadData(svg, `${(label || 'toolify-qr').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`, 'image/svg+xml')
    } catch { setQrError('Could not create the SVG file.') }
    finally { setBusy(false) }
  }

  async function copyPayload() {
    try { await navigator.clipboard.writeText(tracked?.visit_url || payload); toast.success('QR content copied.') }
    catch { toast.error('Could not copy. Check clipboard permissions.') }
  }

  async function copyCodeLink(code) {
    const link = code.visit_url || code.url
    if (!link) { toast.error('Shareable link is not available for this code.'); return }
    try { await navigator.clipboard.writeText(link); toast.success('Shareable QR link copied.') }
    catch { toast.error('Could not copy. Check clipboard permissions.') }
  }

  if (!open) return null
  const activeTab = tabs.find(tab => tab.id === type)
  return <div className="qr-studio-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy && !imageBusy) closeStudio() }}>
    <section ref={dialogRef} className="qr-studio" role="dialog" aria-modal="true" aria-labelledby="qr-studio-title" tabIndex={-1}>
      <header className="qr-studio-header"><span className="qr-studio-brand"><span><QrCode size={21}/></span><small>TOOLIFY STUDIO</small><b id="qr-studio-title">QR Code Generator</b></span><button className="icon-button" type="button" onClick={closeStudio} aria-label="Close QR Code Generator" disabled={busy || imageBusy}><X size={18}/></button></header>
      <div className="qr-studio-body"><div className="qr-studio-editor">
        <div className="qr-type-tabs" role="tablist" aria-label="QR code type">{tabs.map(({ id, label: tabLabel, icon: Icon }) => <button type="button" role="tab" aria-selected={type === id} className={type === id ? 'active' : ''} key={id} onClick={() => switchType(id)}><Icon size={16}/>{tabLabel}</button>)}</div>
        <label className="qr-field">Code name<input className="text-input" maxLength={80} value={label} onChange={event => setLabel(event.target.value)} placeholder="My QR code"/></label>
        {type === 'link' && <label className="qr-field">Website address<input className="text-input" type="url" value={url} onChange={event => { setUrl(event.target.value); setTracked(null) }} placeholder="https://example.com"/><small>Use the full address, including https://.</small></label>}
        {type === 'text' && <label className="qr-field">Text<textarea className="text-input" rows="5" maxLength={2000} value={text} onChange={event => setText(event.target.value)} placeholder="Type a message, contact note, or other short text."/><small>{text.length} / 2,000 characters</small></label>}
        {type === 'wifi' && <div className="qr-wifi-fields"><label className="qr-field">Network name (SSID)<input className="text-input" value={ssid} onChange={event => setSsid(event.target.value)} placeholder="Your Wi-Fi name"/></label><label className="qr-field">Security<select className="text-input" value={security} onChange={event => setSecurity(event.target.value)}><option value="WPA">WPA / WPA2 / WPA3</option><option value="WEP">WEP</option><option value="nopass">No password</option></select></label>{security !== 'nopass' && <label className="qr-field">Wi-Fi password<input className="text-input" type="password" autoComplete="new-password" value={wifiPassword} onChange={event => setWifiPassword(event.target.value)} placeholder="Network password"/></label>}<label className="qr-check"><input type="checkbox" checked={hidden} onChange={event => setHidden(event.target.checked)}/> Hidden network</label><p className="qr-private-note"><ShieldCheck size={15}/> Wi-Fi details are encoded in the QR on this device and are not sent to Toolify.</p></div>}
        {type === 'image' && <div className="qr-field"><label className="qr-field-label" htmlFor="qr-image-url">Public image URL</label><input id="qr-image-url" className="text-input" type="url" value={imageUrl} onChange={event => { if (imagePath && !tracked) api.qr.discardImage(imagePath).catch(() => {}); setImageFile(null); setImagePath(''); setImageUrl(event.target.value); setTracked(null) }} placeholder="https://example.com/image.jpg"/><small>Or upload an image. Uploaded images are private to your account until you create a QR code.</small><label className="qr-upload"><FileImage size={16}/><span>{imageFile ? imageFile.name : 'Upload JPG, PNG, or WebP'}</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { chooseImage(event.target.files?.[0]); event.target.value = '' }}/>{imageBusy && <LoaderCircle className="spin" size={15}/>}</label></div>}
        <div className="qr-customize"><div className="qr-section-label">APPEARANCE</div><div className="qr-customize-row"><label>Code color<input type="color" value={dark} onChange={event => setDark(event.target.value)}/></label><label>Background<input type="color" value={light} onChange={event => setLight(event.target.value)}/></label><label>Error correction<select className="text-input" value={correction} onChange={event => setCorrection(event.target.value)}><option value="L">Low</option><option value="M">Medium</option><option value="Q">High</option><option value="H">Highest</option></select></label></div></div>
      </div>
      <aside className="qr-studio-preview"><div className="qr-preview-card"><div className="qr-preview-top"><span><span className="qr-live-dot"/> LIVE PREVIEW</span><span>{activeTab?.label} QR</span></div><div className="qr-image-stage">{qrData ? <img src={qrData} alt={`QR code for ${label || activeTab?.label}`} /> : imageBusy || !generator ? <LoaderCircle className="spin" size={25}/> : <QrCode size={46}/>}</div><b className="qr-preview-name">{label || `${activeTab?.label} QR code`}</b><small className="qr-preview-value">{tracked?.visit_url || payload || 'Your QR code will appear here'}</small>{tracked && <span className="qr-view-pill"><Eye size={14}/>{tracked.view_count || 0} scans</span>}</div>
        {qrError && <p className="qr-error" role="alert">{qrError}</p>}
        {type !== 'wifi' && payload && <p className="qr-private-note"><ShieldCheck size={14}/> The QR is generated in your browser.</p>}
        {['link', 'image'].includes(type) && payload && <button className="button button-outline qr-track-button" type="button" onClick={saveTracked} disabled={busy || imageBusy}>{busy ? <LoaderCircle className="spin" size={16}/> : <Eye size={16}/>} {tracked ? 'Create another tracked code' : session ? 'Enable scan tracking' : 'Sign in to track scans'}</button>}
        {tracked && <a className="qr-destination-link" href={tracked.visit_url} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14}/> Open tracked link</a>}
        <div className="qr-download-actions"><button className="button button-primary" type="button" disabled={!payload || !generator || busy || imageBusy} onClick={downloadPng}><Download size={16}/> PNG</button><button className="button button-outline" type="button" disabled={!payload || !generator || busy || imageBusy} onClick={downloadSvg}><Download size={16}/> SVG</button><button className="icon-button" type="button" title="Copy QR content" aria-label="Copy QR content" disabled={!payload} onClick={copyPayload}><Copy size={16}/></button></div>
      </aside></div>
      {session && <section className="qr-saved-section"><div className="qr-saved-heading"><span><b>Tracked QR codes</b><small>Live scan counts · refresh every 15 seconds · visits, not unique people</small></span><span className="qr-saved-count">{codes.length}</span></div>{codes.length ? <div className="qr-saved-list">{codes.map(code => <article className="qr-saved-row" key={code.id}><span className="qr-saved-icon"><QrCode size={17}/></span><span className="qr-saved-copy"><b>{code.label}</b><small>{code.kind === 'image' ? 'Image' : 'Link'} · {code.destination_url}</small></span><span className="qr-saved-views"><Eye size={14}/>{code.view_count || 0}</span><button type="button" className="icon-button" title="Copy shareable link" aria-label={`Copy shareable link for ${code.label}`} onClick={() => copyCodeLink(code)}><Copy size={15}/></button><button type="button" className="icon-button danger" title="Delete QR code" aria-label={`Delete ${code.label}`} onClick={() => removeCode(code)}><Trash2 size={15}/></button></article>)}</div> : <p className="qr-saved-empty">No tracked codes yet. Create a link or image QR to see scan counts here.</p>}</section>}
      <footer className="qr-studio-footer"><span><ShieldCheck size={14}/> Wi-Fi and text QR codes stay on this device.</span>{!session && <button type="button" onClick={requireSignIn}>Sign in for scan analytics <ArrowUpRight size={13}/></button>}</footer>
    </section>
  </div>
}
