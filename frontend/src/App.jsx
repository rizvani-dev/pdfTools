import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowDown, ArrowRight, Check, ChevronDown, Clock3, FileImage, FilePlus2, Files, FileText, Github, LoaderCircle, LockKeyhole, Menu, RotateCw, Search, ShieldCheck, Sparkles, Upload, X, Plus, Trash2, Pencil, Users, BookOpen, Image as ImageIcon, Heart, MessageCircle, Send, House, LayoutGrid, FolderClock, LogOut, Bold, Italic, Heading2, Heading3, List, ListOrdered, Quote, Link2, AlignLeft, Highlighter, RemoveFormatting, BrainCircuit, Download, Share2, Eye, UserRound, CalendarDays, Instagram, Facebook, Linkedin, Youtube, Globe, Twitter, Settings, Bell, Volume2, VolumeX, QrCode } from 'lucide-react'
import { MAX_FILE_BYTES, MAX_FILES } from './lib/limits.js'
import { api, apiBaseURL, connectRealtime, getAuthSession, processPdfOnServer, setAuthSession } from './lib/api.js'
import { ProfileAvatar } from './components/ProfileAvatar.jsx'
import DriveSettings from './components/DriveSettings.jsx'
import './components/ProfileSettings.css'
const PeoplePage = lazy(() => import('./components/PeoplePage.jsx'))
const NotificationsPage = lazy(() => import('./components/NotificationsPage.jsx'))
const AiPdfPage = lazy(() => import('./AiPdfPage.jsx'))
import DOMPurify from 'dompurify'
import toast, { Toaster } from 'react-hot-toast'
import { BrandedDialogProvider, useBrandedDialog } from './components/BrandedDialog.jsx'
const QrStudio = lazy(() => import('./components/QrStudio.jsx'))

const extraToolVisuals = {
  'compress-pdf': [RotateCw, 'orange'], 'pdf-to-jpg': [FileImage, 'blue'], 'pdf-to-png': [ImageIcon, 'green'],
  'word-to-pdf': [FileText, 'violet'], 'pdf-to-word': [BookOpen, 'blue'], 'watermark-pdf': [ShieldCheck, 'violet'],
  'page-numbers': [FilePlus2, 'orange'], 'protect-pdf': [LockKeyhole, 'blue'], 'unlock-pdf': [ShieldCheck, 'green'],
  'extract-pdf-pages': [FilePlus2, 'orange'], 'delete-pdf-pages': [Trash2, 'orange'], 'organize-pdf': [Files, 'violet'],
  'pdf-to-text': [Search, 'slate'], 'images-to-pdf': [FileImage, 'green'],
}
const tools = [
  { slug: 'merge-pdf', name: 'Merge PDF', description: 'Combine PDFs in the order you choose.', icon: Files, color: 'violet', category: 'Organize' },
  { slug: 'split-pdf', name: 'Split PDF', description: 'Extract the pages you need into a new file.', icon: FilePlus2, color: 'orange', category: 'Organize' },
  { slug: 'rotate-pdf', name: 'Rotate PDF', description: 'Turn every page to the right orientation.', icon: RotateCw, color: 'blue', category: 'Organize' },
  { slug: 'jpg-to-pdf', name: 'JPG to PDF', description: 'Turn JPG images into a tidy PDF.', icon: FileImage, color: 'green', category: 'Convert' },
  ...[
    ['compress-pdf','Compress PDF','Reduce file size with configurable quality.','Compress'],['pdf-to-jpg','PDF to JPG','Turn PDF pages into JPG images.','Convert'],['pdf-to-png','PDF to PNG','Export pages as PNG images.','Convert'],['word-to-pdf','Word to PDF','Convert DOCX documents to PDF.','Convert'],['pdf-to-word','PDF to Word','Convert PDF pages into editable documents.','Convert'],['watermark-pdf','Watermark PDF','Add a text watermark to your pages.','Edit'],['page-numbers','Add page numbers','Number PDF pages with your preferred style.','Edit'],['protect-pdf','Protect PDF','Password protect a PDF file.','Security'],['unlock-pdf','Unlock PDF','Unlock a PDF with a password you know.','Security'],['extract-pdf-pages','Extract PDF pages','Save selected pages into a separate PDF.','Organize'],['delete-pdf-pages','Delete PDF pages','Remove pages from a PDF.','Organize'],['organize-pdf','Organize PDF','Reorder and arrange your pages.','Organize'],['pdf-to-text','PDF to text','Extract selectable text from a PDF.','Convert'],['images-to-pdf','Images to PDF','Create a PDF from image files.','Convert'],
  ].map(([slug,name,description,category])=>({slug,name,description:slug==='word-to-pdf'?'Convert DOCX text to PDF; page layout, images, and tables are not preserved.':slug==='pdf-to-word'?'Extract PDF text into DOCX; page layout, images, and tables are not preserved.':slug==='pdf-to-jpg'||slug==='pdf-to-png'?`${description} Downloads as a ZIP of page images.`:description,category,icon:extraToolVisuals[slug][0],color:extraToolVisuals[slug][1],available:true})),
]
const supported = tools.filter(t => t.available !== false)
const privacyNote = 'Files are uploaded over HTTPS and processed by the Toolify server. They are not saved to your account unless you choose Save to my files. Saved outputs stay private until you delete them, within your 100 MB account storage limit.'

async function copyToClipboard(value, successMessage='Copied to clipboard') {
  try { await navigator.clipboard.writeText(value); toast.success(successMessage) }
  catch { toast.error('Could not copy. Check clipboard permissions and try again.') }
}

function getLikeVisitorId() {
  const key = 'toolify.tool-likes.visitor.v1'
  const createId = () => window.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
      const random = Math.random() * 16 | 0
      return (char === 'x' ? random : (random & 0x3 | 0x8)).toString(16)
    })
  try {
    let id = window.localStorage.getItem(key)
    if (!id) { id = createId(); window.localStorage.setItem(key, id) }
    return id
  } catch { return createId() }
}

function useToolLikes() {
  const [likes, setLikes] = useState(() => { try { return typeof window==='undefined'?{}:JSON.parse(window.localStorage.getItem('toolify.tool-likes.summary.v1') || '{}') } catch { return {} } })
  const [likesReady,setLikesReady]=useState(()=>{try{return typeof window!=='undefined'&&Boolean(window.localStorage.getItem('toolify.tool-likes.summary.v1'))}catch{return false}})
  const [visitorId, setVisitorId] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef(new Set())
  useEffect(() => {
    const id = getLikeVisitorId()
    setVisitorId(id)
    api.toolLikes.list(supported.map(tool => tool.slug), id)
      .then(items => { setLikes(items); setLikesReady(true); try { localStorage.setItem('toolify.tool-likes.summary.v1', JSON.stringify(items)) } catch {} })
      .catch(() => { setLikesReady(true); setMessage('Tool likes could not be loaded right now.') })
  }, [])
  async function toggleLike(slug) {
    if (!visitorId || pending.current.has(slug)) return
    const current = likes[slug] || { count: 0, liked: false }
    const liked = !current.liked
    const optimistic = { count: Math.max(0, current.count + (liked ? 1 : -1)), liked, pending: true }
    pending.current.add(slug)
    setLikes(previous => { const next={ ...previous, [slug]: optimistic }; try { localStorage.setItem('toolify.tool-likes.summary.v1', JSON.stringify(next)) } catch {}; return next })
    try {
      const saved = await api.toolLikes.toggle(slug, visitorId, liked)
      setLikes(previous => { const next={ ...previous, [slug]: { ...saved, pending: false } }; try { localStorage.setItem('toolify.tool-likes.summary.v1', JSON.stringify(next)) } catch {}; return next })
      setMessage('')
    } catch {
      setLikes(previous => { const next={ ...previous, [slug]: current }; try { localStorage.setItem('toolify.tool-likes.summary.v1', JSON.stringify(next)) } catch {}; return next })
      setMessage('That like could not be saved. Please try again.')
    } finally {
      pending.current.delete(slug)
    }
  }
  return { likes, toggleLike, message, likesReady }
}

function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const [session, setSession] = useState(() => {
    const stored = getAuthSession()
    return stored?.access_token ? { user: stored.user || null } : null
  })
  const [mobileMenu, setMobileMenu] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [socket, setSocket] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [notificationOpen, setNotificationOpen] = useState(false)
  const soundContextRef = useRef(null)
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem('toolify.notice-sound') !== 'off' } catch { return true } })
  useEffect(() => {
    let active = true
    const stored = getAuthSession()
    if (stored?.access_token) {
      const loadUser = async () => {
        try {
          const expiresAt = Number(stored.expires_at || 0) * 1000
          if (stored.refresh_token && expiresAt && expiresAt < Date.now() + 30_000) setAuthSession(await api.auth.refresh(stored.refresh_token))
          const user = await api.auth.me()
          if (active) setSession({ user })
        } catch { setAuthSession(null) }
      }
      loadUser()
    }
    const sync = () => { if (!getAuthSession()) setSession(null) }
    window.addEventListener('toolify:auth-change', sync)
    return () => { active = false; window.removeEventListener('toolify:auth-change', sync) }
  }, [])
  useEffect(() => {
    if (!session?.user?.id) { setSocket(null); setNotifications([]); return }
    let active = true
    api.social.notifications().then(items => { if (active) setNotifications(items) }).catch(() => {})
    const connection = connectRealtime()
    if (!connection) return
    setSocket(connection)
    const onNotification = item => {
      setNotifications(current => [item, ...current.filter(existing => existing.id !== item.id)].slice(0, 40))
      if (soundOn) {
        try {
          const context = soundContextRef.current || new AudioContext()
          soundContextRef.current = context
          if (context.state === 'suspended') context.resume().catch(() => {})
          const oscillator = context.createOscillator(), gain = context.createGain()
          oscillator.type = 'sine'; oscillator.frequency.value = 740
          gain.gain.setValueAtTime(0.0001, context.currentTime); gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + .015); gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + .22)
          oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + .23)
        } catch { /* The browser may require a user gesture before audio playback. */ }
      }
      toast(item.title || 'New notification')
    }
    const syncNotifications = () => api.social.notifications().then(items => { if (active) setNotifications(items) }).catch(() => {})
    connection.on('notification:new', onNotification)
    connection.on('connect', syncNotifications)
    return () => { active = false; connection.off('notification:new', onNotification); connection.off('connect', syncNotifications); connection.disconnect(); setSocket(null) }
  }, [session?.user?.id, soundOn])
  useEffect(() => {
    const offerInstall = event => { event.preventDefault(); setInstallPrompt(event) }
    const installed = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', offerInstall)
    window.addEventListener('appinstalled', installed)
    return () => { window.removeEventListener('beforeinstallprompt', offerInstall); window.removeEventListener('appinstalled', installed) }
  }, [])
  async function installApp() {
    if (!installPrompt) return
    await installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }
  async function signOut() { await api.auth.logout(); setAuthSession(null); setSession(null); toast.success('Signed out') }
  return <div className="app-shell"><Toaster position="bottom-right" toastOptions={{duration:2200,style:{borderRadius:12,background:'#20364f',color:'#fff',fontSize:12,fontWeight:600,boxShadow:'0 10px 24px #17385824',padding:'10px 14px'}}}/>
    <header className="topbar"><div className="topbar-inner">
      <Link className="brand" to="/" aria-label="Toolify home"><span className="brand-mark"><FileText size={21}/></span><span>toolify<span className="brand-dot">.</span></span></Link>
      <nav className={`main-nav ${mobileMenu ? 'open' : ''}`} aria-label="Main navigation">
        <NavLink to="/" end onClick={()=>setMobileMenu(false)}><House size={16}/><span>Home</span></NavLink><NavLink to="/all-tools" onClick={()=>setMobileMenu(false)}><LayoutGrid size={16}/><span>Tools</span></NavLink><NavLink to="/qr-code" onClick={()=>setMobileMenu(false)}><QrCode size={16}/><span>QR Studio</span></NavLink><NavLink to="/ai-pdf" onClick={()=>setMobileMenu(false)}><BrainCircuit size={16}/><span>AI PDF</span></NavLink><NavLink to="/people" onClick={()=>setMobileMenu(false)}><Users size={16}/><span>People</span></NavLink>
      </nav>
      <div className="header-actions">{installPrompt&&<button className="button button-small button-outline pwa-install" onClick={installApp}><Download size={14}/> Install</button>}{session&&<div className="notification-wrap"><button className="icon-button notification-button" aria-label="Notifications" onClick={()=>setNotificationOpen(value=>!value)}><Bell size={18}/>{notifications.some(item=>!item.read_at)&&<i/>}</button>{notificationOpen&&<div className="notification-popover"><div className="notification-popover-head"><b>Notifications</b><button onClick={()=>{api.social.markRead({all:true});setNotifications(items=>items.map(item=>({...item,read_at:item.read_at||new Date().toISOString()})))}} disabled={!notifications.some(item=>!item.read_at)}>Mark all read</button><button onClick={async()=>{try{await api.social.clearNotifications();setNotifications([])}catch{toast.error("Could not clear notifications.")}}} disabled={!notifications.length}>Clear all</button><button aria-label={soundOn?'Mute notifications':'Enable notification sound'} title={soundOn?'Mute sound':'Enable sound'} onClick={()=>{const next=!soundOn;if(next&&window.AudioContext){soundContextRef.current=new AudioContext();soundContextRef.current.resume().catch(()=>{})}setSoundOn(next);try{localStorage.setItem('toolify.notice-sound',next?'on':'off')}catch{}}}>{soundOn?<Volume2 size={15}/>:<VolumeX size={15}/>}</button></div>{notifications.length?notifications.slice(0,12).map(item=><Link to={item.href||'/people'} key={item.id} className={'notification-item'+(!item.read_at?' unread':'')} onClick={()=>{setNotificationOpen(false);if(!item.read_at){api.social.markRead({id:item.id});setNotifications(current=>current.map(value=>value.id===item.id?{...value,read_at:new Date().toISOString()}:value))}}}><b>{item.title}</b><span>{item.body}</span><small>{new Date(item.created_at).toLocaleString()}</small></Link>):<p className="notification-empty">You’re all caught up.</p>}<Link to="/notifications" className="notification-view-all" onClick={()=>setNotificationOpen(false)}>View all notifications</Link></div>}</div>}{session ? <><Link className="account-link" to="/dashboard">My files</Link><Link className="account-link" to="/profile"><ProfileAvatar user={session.user} size={34}/></Link></> : <Link className="button button-small button-outline" to="/login">Sign in</Link>}<button className="menu-toggle" aria-label="Toggle navigation" aria-expanded={mobileMenu} onClick={()=>setMobileMenu(!mobileMenu)}>{mobileMenu?<X/>:<Menu/>}</button></div>
    </div></header>
    <main id="main-content"><Suspense fallback={<BrandedLoader label="Opening page"/>}><Routes>
      <Route path="/" element={<Home/>}/><Route path="/all-tools" element={<ToolDirectory/>}/><Route path="/qr-code" element={<QrStudio open onClose={()=>navigate(-1)} session={session} onSignIn={()=>navigate('/login',{state:{from:'/qr-code'}})}/>}/><Route path="/q/:token" element={<QrVisitPage/>}/><Route path="/ai-pdf" element={<AiPdfPage session={session}/>}/><Route path="/tool/:slug" element={<ToolPage session={session}/>}/>
      {supported.map(tool=><Route key={tool.slug} path={`/${tool.slug}`} element={<ToolPage session={session}/>}/>)}
      <Route path="/login" element={session?.user ? <Navigate to={location.state?.from||'/dashboard'} replace/> : <AuthPage mode="login" onAuthenticated={setSession}/>}/><Route path="/register" element={session?.user ? <Navigate to={location.state?.from||'/dashboard'} replace/> : <AuthPage mode="register" onAuthenticated={setSession}/>}/><Route path="/auth/callback" element={<AuthCallback onAuthenticated={setSession}/>}/><Route path="/forgot-password" element={<ForgotPasswordPage/>}/><Route path="/reset-password" element={<ResetPasswordPage/>}/><Route path="/dashboard" element={<Dashboard session={session} socket={socket}/>}/>
      <Route path="/share/:token" element={<SharePage/>}/><Route path="/blog" element={<BlogPage session={session}/>}/><Route path="/blog/:slug" element={<BlogPage session={session}/>}/><Route path="/profile" element={<ProfileSettings session={session} onSignOut={signOut} onProfileChange={setSession}/>}/><Route path="/u/:username" element={<PublicProfilePage session={session}/>}/><Route path="/people" element={<PeoplePage session={session} socket={socket}/>}/><Route path="/notifications" element={<NotificationsPage session={session}/>}/><Route path="/admin" element={<AdminDashboard session={session}/>}/>
      <Route path="/about" element={<InfoPage title="PDF work, made simpler" text="Toolify brings practical PDF tasks into one calm, straightforward workspace. Files are securely sent to the Toolify server for processing, then returned to your device."/>}/>
      <Route path="/privacy-policy" element={<InfoPage title="Privacy, in plain language" text={`${privacyNote} Processing uploads are held temporarily in server memory and discarded after the response. Saved outputs and account data are managed by the Toolify API in its configured Supabase project.`}/>}/>
      <Route path="/security" element={<InfoPage title="Security and file handling" text="The Toolify API validates file type and size, limits concurrent PDF jobs, and keeps account storage private. Authentication, profile, blog, and file-storage operations are handled by the Express server. Server credentials are never included in the frontend build."/>}/>
      <Route path="*" element={<InfoPage title="Page not found" text="That page isn’t here. Browse the available tools to find what you need."/>}/>
    </Routes></Suspense></main>
    <MobileNavigation session={session}/>
    <SponsorPopup/>
    <Footer/>
    <Analytics/>
  </div>
}

export default function App(){return <BrandedDialogProvider><AppShell/></BrandedDialogProvider>}

function MobileNavigation({session}) {
  const items = [
    { to: '/', label: 'Home', icon: House, end: true },
    { to: '/all-tools', label: 'Tools', icon: LayoutGrid },
    { to: '/qr-code', label: 'QR Code', icon: QrCode },
    { to: session ? '/dashboard' : '/login', label: 'Files', icon: FolderClock },
    { to: session ? '/profile' : '/login', label: 'Profile', icon: UserRound },
  ]
  return <nav className="mobile-nav" aria-label="Quick navigation">
    {items.map(({to,label,icon:Icon,end})=><NavLink key={label} to={to} end={end} className={({isActive})=>`mobile-nav-link${isActive?' active':''}`}>
      <Icon size={20} strokeWidth={2}/><span>{label}</span>
    </NavLink>)}
  </nav>
}

function QrVisitPage(){
  const {token}=useParams()
  useEffect(()=>{if(token)window.location.replace(`${apiBaseURL}/qr/visit/${encodeURIComponent(token)}`)},[token])
  return <div className="page-wrap info-page"><div className="info-card"><div className="section-kicker">TOOLIFY QR</div><h1>Opening your link…</h1><p>This QR link is taking you to its destination.</p></div></div>
}

function SharePage(){
  const {token}=useParams()
  const [file,setFile]=useState(null)
  const [error,setError]=useState('')
  const [downloadError,setDownloadError]=useState('')
  const [downloading,setDownloading]=useState(false)
  usePageMeta({title:file?`${file.title} · Shared on Toolify`:'Shared file · Toolify',description:file?.owner?.bio||'A file has been shared with you on Toolify.',path:`/share/${token}`,indexable:false})
  useEffect(()=>{let active=true;setFile(null);setError('');api.share.details(token).then(value=>{if(active)setFile(value)}).catch(()=>{if(active)setError('This shared file is unavailable or has been deleted.')});return()=>{active=false}},[token])
  async function download(){setDownloadError('');setDownloading(true);try{await api.share.download(token)}catch(err){setDownloadError(err.message||'The shared file could not be downloaded.')}finally{setDownloading(false)}}
  return <div className="page-wrap share-page"><PageMeta title="Shared file · Toolify" description="A file has been shared with you on Toolify." path={`/share/${token}`} indexable={false}/><div className="share-card">{error?<><span className="tool-icon orange"><FileText/></span><div className="section-kicker">SHARED FILE</div><h1>File unavailable</h1><p>{error}</p><Link className="button button-outline" to="/">Back to Toolify</Link></>:!file?<BrandedLoader label="Loading shared file"/>:<><div className="share-card-top"><span className="tool-icon blue"><FileText size={24}/></span><span className="share-badge"><LockKeyhole size={13}/> Secure share</span></div><div className="section-kicker">A FILE SHARED WITH YOU</div><h1>{file.title}</h1><p className="share-intro">Download this file shared by a Toolify member.</p><div className="share-owner"><ProfileAvatar user={file.owner} size={48}/><span><b>{file.owner.display_name}</b><small>{file.owner.username?`@${file.owner.username}`:'Toolify member'}</small></span></div>{file.owner.bio&&<p className="share-bio">{file.owner.bio}</p>}<div className="share-file-meta"><span>{file.title.split('.').pop().toUpperCase()} file</span><span>{formatBytes(Number(file.size||0))}</span>{file.created_at&&<span>Shared {new Date(file.created_at).toLocaleDateString()}</span>}</div><button type="button" className="button button-primary share-download" onClick={download} disabled={downloading}><ArrowDown size={17}/>{downloading?'Preparing download…':'Download file'}</button>{downloadError&&<div className="alert alert-error" role="alert">{downloadError}</div>}<p className="share-footnote"><ShieldCheck size={14}/> Shared privately through Toolify</p></>}</div></div>
}

function BrandedLoader({label='Loading your workspace', compact=false}) {
  return <div className={`brand-loader${compact?' compact':''}`} role="status" aria-live="polite">
    <span className="brand-loader-icon"><FileText size={compact?18:22}/><i>PDF</i></span>
    <span className="brand-loader-copy"><b>Toolify</b><small>{label}</small></span>
    <span className="brand-loader-orbit" aria-hidden="true"/>
  </div>
}

function PageMeta({title,description,path,indexable=true}) {
  usePageMeta({title,description,path,indexable})
  return null
}

function usePageMeta({title,description,path,indexable=true}) {
  useEffect(()=>{
    document.title=title
    const set=(selector,value,attribute='content')=>{let node=document.querySelector(selector);if(!node){node=document.createElement(selector.startsWith('link')?'link':'meta');if(selector.startsWith('link'))node.rel='canonical';else{const [key,val]=selector.match(/\[(name|property)="([^"]+)"\]/).slice(1);node.setAttribute(key,val)}document.head.append(node)}node.setAttribute(attribute,value)}
    set('meta[name="description"]',description)
    set('meta[property="og:title"]',title)
    set('meta[property="og:description"]',description)
    set('meta[name="robots"]',indexable?'index,follow':'noindex,nofollow')
    const origin=(import.meta.env.VITE_SITE_URL||window.location.origin).replace(/\/$/,'')
    set('link[rel="canonical"]',`${origin}${path||window.location.pathname}`,'href')
  },[title,description,path,indexable])
}

function Home() {
  const [query,setQuery]=useState('')
  const {likes,toggleLike,message:likesMessage,likesReady}=useToolLikes()
  const [recentPosts,setRecentPosts]=useState(()=>typeof window==='undefined'?(globalThis.__TOOLIFY_PRERENDER_DATA__?.posts||[]).slice(0,6):[])
  useEffect(()=>{api.blog.list().then(posts=>setRecentPosts(posts.slice(0,6))).catch(()=>setRecentPosts([]))},[])
  const matches=useMemo(()=>supported.filter(t=>(t.name+' '+t.description).toLowerCase().includes(query.toLowerCase())),[query])
  const homeTools=matches.slice(0,6)
  return <>
    <PageMeta title="Free Online PDF Tools | Merge, Convert & Edit PDFs — Toolify" description="Merge PDF files, convert PNG to PDF or PDF to PNG, protect documents with a password, and organize pages with Toolify online tools." path="/"/>
    <section className="hero"><div className="hero-orb orb-one"/><div className="hero-orb orb-two"/><div className="hero-content"><div className="eyebrow"><span className="eyebrow-dot"/> FREE ONLINE PDF TOOLS</div><h1>PDF work,<br/><span>made simple.</span></h1><p>Merge PDF files, convert PNG images to PDF, reorder pages, and prepare documents to share. Choose a tool, check its limits, and download a new file.</p><label className="search-box"><Search size={20}/><input aria-label="Search PDF tools" placeholder="What would you like to do?" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌘ K</kbd></label><div className="hero-cta-row"><Link className="button button-primary" to="/all-tools">Browse all tools <ArrowRight size={16}/></Link><span className="hero-note"><LockKeyhole size={14}/> Secure server processing</span></div></div>
      <div className="hero-art" aria-hidden="true"><div className="art-sparkle sparkle-a">✳</div><div className="art-sparkle sparkle-b">✦</div><div className="paper paper-back"/><div className="paper paper-main"><div className="paper-fold"/><div className="pdf-chip">PDF</div><div className="paper-lines"><i/><i/><i/></div><div className="paper-footer"><span/><span/><span/></div></div><div className="float-badge"><span className="badge-icon"><Check size={16}/></span><span><b>All set</b><small>Ready when you are</small></span></div><div className="art-orbit"/></div>
    </section>

    <section className="home-seo-copy section-wrap"><div className="section-kicker">PDF AND QR TOOLS FOR EVERYDAY WORK</div><h2>Convert, organize, and share documents online</h2><p>Prepare documents for class, work, or personal projects with practical browser-based tools. Merge PDF files into one document, remove or reorder pages, add a text watermark, or set an opening password. Each tool creates a separate output so you can review it before deciding what to keep.</p><p>Working with images? Convert PNG to PDF or combine PNG and JPG pictures into one file. Need image pages instead? Convert PDF to PNG and download the page images in a ZIP archive. For quick sharing, the QR code generator creates link, text, Wi-Fi, and image codes with PNG or SVG downloads.</p><p>Start with the task you need and check the tool's supported formats and limits. Processing uploads are sent to the Toolify server; account storage is optional when you choose to save a finished output.</p><div className="home-seo-links"><Link to="/images-to-pdf">PNG to PDF</Link><Link to="/pdf-to-png">PDF to PNG</Link><Link to="/merge-pdf">Merge PDF</Link><Link to="/protect-pdf">Password protect PDF</Link><Link to="/watermark-pdf">Add a PDF watermark</Link><Link to="/qr-code">QR code generator</Link></div></section>
    <section className="tools-section section-wrap" id="tools"><div className="section-heading"><div><div className="section-kicker">THE TOOLKIT</div><h2>{query?`Tools for “${query}”`:'Everything you need.'}</h2><p>Good tools, thoughtfully made, for your everyday PDF tasks.</p></div></div>
      {likesMessage&&<p className="tool-likes-message" role="status">{likesMessage}</p>}
      {homeTools.length?<div className="tool-grid">{homeTools.map((t,i)=><ToolCard key={t.slug} tool={t} index={i} likes={likes[t.slug]||(likesReady?{count:0,liked:false}:null)} onLike={toggleLike}/>)}</div>:<div className="empty-state"><Search/><h3>No tools found</h3><p>Try a different search.</p></div>}
      {matches.length>6&&<div className="view-more-tools"><Link className="button button-primary" to="/all-tools">View more tools <ArrowRight size={17}/></Link></div>}
    </section>
    <section className="home-guide section-wrap"><div className="home-guide-copy"><div className="section-kicker">A CLEAR WAY TO GET IT DONE</div><h2>Choose a PDF task.<br/><span>Get a ready-to-use file.</span></h2><p>Use Toolify to merge PDF files, extract pages, reduce file size, or convert JPG and PNG images into a PDF. Each tool shows its supported formats and options before processing.</p><p>Files are uploaded to the Toolify server while processing. Account storage is separate: save a finished output only when you choose Save to my files.</p><Link className="text-link" to="/security">How file processing works <ArrowRight size={15}/></Link></div><div className="home-guide-list"><Link to="/merge-pdf"><Files size={17}/><span><b>Combine documents</b><small>Put multiple PDFs into one file.</small></span><ArrowRight size={15}/></Link><Link to="/split-pdf"><FilePlus2 size={17}/><span><b>Work with selected pages</b><small>Extract page ranges into a new PDF.</small></span><ArrowRight size={15}/></Link><Link to="/compress-pdf"><RotateCw size={17}/><span><b>Reduce a PDF file size</b><small>Choose a target and try compression.</small></span><ArrowRight size={15}/></Link><Link to="/jpg-to-pdf"><FileImage size={17}/><span><b>Turn images into a PDF</b><small>Arrange JPG or PNG images as pages.</small></span><ArrowRight size={15}/></Link></div></section>
    <section className="ai-promo"><div className="ai-promo-inner"><span className="ai-promo-icon"><BrainCircuit size={27}/></span><div><div className="section-kicker">MEET YOUR PDF STUDY BUDDY</div><h2>Understand a long PDF in less time.</h2><p>Get a summary, plain-language explanation, study quiz, or answers grounded in your document.</p></div><Link className="button button-primary" to="/ai-pdf">Try the AI assistant <ArrowRight size={16}/></Link></div></section>
    <section className="trust-section"><div className="section-wrap trust-inner"><div className="trust-copy"><div className="section-kicker">MADE FOR REAL LIFE</div><h2>A little less busywork.<br/><span>A lot more peace of mind.</span></h2><p>Simple controls. Honest limits. And tools that make the small stuff feel a little smaller.</p></div><div className="trust-points"><div className="trust-point"><span><ShieldCheck/></span><div><b>Clear file handling</b><p>Files are processed securely and saved only when you choose.</p></div></div><div className="trust-point"><span><Sparkles/></span><div><b>Simple by design</b><p>No clutter or confusing flows. Just the tool you came for.</p></div></div><div className="trust-point"><span><Clock3/></span><div><b>Ready in a moment</b><p>Choose a file, make your change, and save the result.</p></div></div></div></div></section>
    {recentPosts.length>0&&<section className="section-wrap recent-blog"><div className="section-heading"><div><div className="section-kicker">FROM THE JOURNAL</div><h2>Recent stories</h2></div><Link className="text-link" to="/blog">All articles <ArrowRight size={16}/></Link></div><div className="recent-blog-grid">{recentPosts.map(p=><article className="recent-blog-card" key={p.id}>{p.thumbnail_url&&<img src={p.thumbnail_url} alt="" loading="lazy" decoding="async"/>}<div className="recent-blog-copy"><h3>{p.title}</h3><Link className="text-link" to={`/blog/${p.slug}`}>Read article: {p.title} <ArrowRight size={15}/></Link></div></article>)}</div></section>}    <section className="how-section section-wrap"><div className="section-heading centered"><div><div className="section-kicker">THREE LITTLE STEPS</div><h2>That’s the whole process.</h2><p>No complicated setup. No steep learning curve.</p></div></div><div className="steps"><div className="step"><span className="step-num">01</span><div className="step-illustration"><Upload/></div><h3>Choose your file</h3><p>Pick a PDF or image from your device.</p></div><div className="step"><span className="step-num">02</span><div className="step-illustration"><Sparkles/></div><h3>Make it yours</h3><p>Use simple options to get the result you want.</p></div><div className="step"><span className="step-num">03</span><div className="step-illustration"><ArrowDown/></div><h3>Save and go</h3><p>Download your finished file in a click.</p></div></div></section>
    <section className="faq-section section-wrap"><div className="faq-heading"><div className="section-kicker">A FEW THINGS YOU MIGHT WONDER</div><h2>Good questions.</h2></div><div className="faq-list"><details><summary>Are these PDF tools free to use?<ChevronDown/></summary><p>Yes. The implemented tools are free to use without an account. Signing in is optional and lets you save up to 100 MB of files privately until you delete them.</p></details><details><summary>Do you upload my files?<ChevronDown/></summary><p>Files are securely uploaded to the Toolify server while a tool runs. Processing uploads are temporary. You choose whether to save a finished output to your private account storage.</p></details><details><summary>What file limits apply?<ChevronDown/></summary><p>Each file can be up to 50 MB and a batch can contain up to 20 files, with a 100 MB combined upload limit. Damaged PDFs are not supported. Use Unlock PDF if you know the PDF password.</p></details></div></section>
    <HomeAdsWidget/>
  </>
}

function HomeAdsWidget(){
  const [ads,setAds]=useState([])
  const [index,setIndex]=useState(0)
  useEffect(()=>{let active=true;const load=()=>api.ads.active().then(items=>{if(active){setAds(items||[]);setIndex(current=>items?.length?current%items.length:0)}}).catch(()=>{});load();const refresh=window.setInterval(load,30_000);return()=>{active=false;window.clearInterval(refresh)}},[])
  useEffect(()=>{if(ads.length<2)return;const timer=window.setInterval(()=>setIndex(current=>(current+1)%ads.length),7000);return()=>window.clearInterval(timer)},[ads.length])
  if(!ads.length)return null
  const ad=ads[index%ads.length]
  return <section className="home-sponsored section-wrap" aria-label="Sponsored offers">
    <div className="sponsored-eyebrow"><span><Sparkles size={14}/> PARTNER SPOTLIGHT</span><small>Sponsored</small></div>
    <article className="sponsored-card" key={ad.id}>
      <div className="sponsored-image-wrap"><img src={ad.image_url} alt="" loading="lazy" decoding="async"/><span className="sponsored-image-glow"/></div>
      <div className="sponsored-copy"><div className="sponsored-tag"><Sparkles size={13}/> Featured offer</div><h2>{ad.title}</h2><p>{ad.description}</p><a className="button button-primary sponsored-cta" href={ad.affiliate_url} target="_blank" rel="sponsored noopener noreferrer">Explore offer <ArrowRight size={16}/></a><small className="affiliate-note">We may earn a commission from this link.</small></div>
      <span className="sponsored-decoration sponsored-decoration-one"/><span className="sponsored-decoration sponsored-decoration-two"/>
    </article>
    {ads.length>1&&<div className="sponsored-pagination" aria-label="Choose sponsored offer">{ads.map((item,itemIndex)=><button key={item.id} className={itemIndex===index?'active':''} type="button" aria-label={`Show sponsored offer ${itemIndex+1}`} aria-pressed={itemIndex===index} onClick={()=>setIndex(itemIndex)}/>)}</div>}
  </section>
}

function SponsorPopup(){
  const location=useLocation()
  const [ads,setAds]=useState([])
  const [visible,setVisible]=useState(false)
  const [index,setIndex]=useState(0)
  const eligible=location.pathname==='/'||supported.some(tool=>location.pathname===`/${tool.slug}`)||location.pathname.startsWith('/tool/')
  useEffect(()=>{let active=true;if(!eligible){setVisible(false);return()=>{active=false}}api.ads.active().then(items=>{if(active)setAds(items||[])}).catch(()=>{});return()=>{active=false}},[eligible])
  useEffect(()=>{
    if(!eligible||!ads.length)return
    let dismissed=false
    try{dismissed=sessionStorage.getItem(`toolify.sponsor.dismissed:${location.pathname}`)==='1'}catch{}
    if(dismissed)return
    const timer=window.setTimeout(()=>setVisible(true),18000)
    return()=>window.clearTimeout(timer)
  },[eligible,ads.length,location.pathname])
  if(!visible||!ads.length)return null
  const ad=ads[index%ads.length]
  function dismiss(){setVisible(false);try{sessionStorage.setItem(`toolify.sponsor.dismissed:${location.pathname}`,'1')}catch{}}
  return <aside className="sponsor-popup" aria-label="Sponsored offer"><button className="sponsor-popup-close" type="button" onClick={dismiss} aria-label="Close sponsored offer"><X size={16}/></button><div className="sponsor-popup-label"><Sparkles size={12}/> Sponsored</div><img src={ad.image_url} alt="" loading="lazy" decoding="async"/><div className="sponsor-popup-copy"><b>{ad.title}</b><p>{ad.description}</p><a href={ad.affiliate_url} target="_blank" rel="sponsored noopener noreferrer">Explore offer <ArrowRight size={13}/></a></div>{ads.length>1&&<button className="sponsor-popup-next" type="button" onClick={()=>setIndex(value=>(value+1)%ads.length)} aria-label="Next sponsored offer">Next</button>}</aside>
}

function ToolCard({tool,index=0,likes=null,onLike=()=>{}}) {
  const Icon=tool.icon
  const destination=tool.available===false?'/all-tools':`/${tool.slug}`
  return <article className="tool-card" style={{'--card-delay':`${Math.min(index,8)*45}ms`}}>
    <Link className="tool-card-link" to={destination} aria-label={`${tool.name}: ${tool.description}`}>
      <span className={`tool-icon ${tool.color||'slate'}`}><Icon size={21}/></span>
      <span className="tool-card-copy"><b>{tool.name}</b><small>{tool.description}</small></span>
      <ArrowRight className="card-arrow" size={17}/>{tool.available===false&&<span className="coming-soon">Soon</span>}
    </Link>
    <div className="tool-like-wrap"><button className={`tool-like${likes?.liked?' liked':''}`} type="button" aria-label={`${likes?.liked?'Unlike':'Like'} ${tool.name}`} aria-pressed={Boolean(likes?.liked)} title={`${likes?.liked?'Unlike':'Like'} ${tool.name}`} onClick={()=>onLike(tool.slug)} disabled={likes?.pending}><Heart size={17} fill={likes?.liked?'currentColor':'none'}/></button>{likes?<span className="tool-like-count" aria-label={`${likes.count||0} likes`}>{formatCount(likes.count||0)}</span>:<span className="tool-like-loading" aria-label="Loading likes"/>}</div>
  </article>
}

function ToolDirectory() {
  const [search,setSearch]=useState(''); const [filter,setFilter]=useState('All'); const categories=['All',...new Set(tools.map(t=>t.category))]
  const {likes,toggleLike,message:likesMessage,likesReady}=useToolLikes()
  const shown=tools.filter(t=>(filter==='All'||t.category===filter)&&(t.name+' '+t.description).toLowerCase().includes(search.toLowerCase()))
  usePageMeta({title:'All Free PDF Tools — Toolify',description:'Browse free online PDF tools to merge, split, rotate, and convert your documents.',path:'/all-tools'})
  return <div className="page-wrap directory-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>All tools</div><div className="page-heading"><div className="section-kicker">YOUR PDF TOOLBOX</div><h1>All the tools, <span>in one place.</span></h1><p>Find the right tool for your next little PDF task.</p></div><label className="directory-search"><Search/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search tools" aria-label="Search all PDF tools"/></label><div className="filter-row">{categories.map(c=><button className={filter===c?'filter-chip active':'filter-chip'} key={c} onClick={()=>setFilter(c)}>{c}</button>)}</div>{likesMessage&&<p className="tool-likes-message" role="status">{likesMessage}</p>}<div className="tool-grid directory-grid">{shown.map((t,i)=><ToolCard key={t.slug} tool={t} index={i} likes={likes[t.slug]||(likesReady?{count:0,liked:false}:null)} onLike={toggleLike}/>)}</div><div className="available-note"><span className="availability-dot"/> {supported.length} tools ready to use <span>·</span> More on the way</div></div>
}

function ToolPage({session}) {
  const {slug:routeSlug}=useParams(); const location=useLocation(); const tool=tools.find(t=>t.slug===routeSlug)||tools.find(t=>`/${t.slug}`===location.pathname)
  if(!tool) return <InfoPage title="Tool not found" text="Browse all tools to see what’s available."/>
  if(tool.available===false) return <div className="page-wrap unavailable-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/all-tools">All tools</Link><span>/</span>{tool.name}</div><div className="coming-card"><span className="tool-icon slate"><tool.icon size={22}/></span><div className="section-kicker">COMING SOON</div><h1>{tool.name}</h1><p>{tool.description} This tool isn’t available yet, so we haven’t enabled a misleading upload flow.</p><Link className="button button-primary" to="/all-tools">Explore available tools <ArrowRight size={16}/></Link></div></div>
  return <ToolWorkspace key={tool.slug} tool={tool} session={session}/>
}

const toolPageCopy = {
  'merge-pdf': { title:'Merge PDF Online | Combine PDF Files Free | Toolify', description:'Merge PDF files in your chosen order with Toolify. Add multiple PDFs, arrange the list, and download one combined document.', intro:'Need one file instead of a stack of documents? Use this free PDF merger to combine multiple PDF files into a single document. Add files, arrange their order, and download the merged PDF.', steps:['Choose the PDF files you want to combine.','Arrange the files in the order they should appear in the merged PDF.','Start the merge and download the combined document.'], faq:[['Can I merge PDF files in a specific order?','Yes. Arrange the selected files before processing; pages are added in that sequence.'],['How many PDFs can I merge?','The service accepts up to 20 files in a batch, with a 50 MB limit per file and 100 MB total upload limit.'],['Does merging change the source files?','The tool creates a new output. Your original files on your device are not edited.']] },
  'split-pdf': { title:'Split PDF Online | Extract PDF Pages | Toolify', description:'Split a PDF by selecting page numbers or ranges. Download the selected pages as a separate PDF with Toolify.', intro:'Use the PDF splitter to extract a page range or selected pages into a new PDF. It is useful for separating a chapter, form, receipt, or handout from a larger document.', steps:['Select a PDF and let Toolify inspect its page count.','Enter the page numbers or ranges you want to keep.','Process the selection and download the new PDF.'], faq:[['Can I split out selected pages?','Yes. Enter page numbers and ranges, such as 1, 3-5, 8.'],['Does the original PDF get deleted?','No. Splitting produces a separate download and does not alter your local original.']] },
  'compress-pdf': { title:'Compress PDF Online | Reduce PDF File Size | Toolify', description:'Try to reduce a PDF file size online. Set a target size, compare the result, and download the best output Toolify can produce.', intro:'A smaller PDF can be easier to upload or send. Toolify lets you set a target size and reports whether the generated file reached it. Compression is not guaranteed to reduce every PDF.', steps:['Choose one PDF file.','Set a target size in kilobytes.','Review whether the target was reached and download the result.'], faq:[['Will every PDF become smaller?','No. Some files are already compact or contain data that cannot be reduced by this method. Toolify reports the output size and whether the target was met.'],['Does compression lower image quality?','The current operation recompresses PDF streams; it does not provide image-quality controls. Check the result before replacing your original.']] },
  'pdf-to-jpg': { title:'PDF to JPG Converter Online | Export PDF Pages | Toolify', description:'Convert PDF pages to JPG images online and download them together in a ZIP file. Check page count and output before sharing.', intro:'Turn the pages of a PDF into JPG images for previews, presentations, or image-based workflows. Toolify exports page images and packages them in a ZIP download.', steps:['Choose one PDF file.','Start the PDF-to-JPG conversion.','Download the ZIP and extract the page images you need.'], faq:[['Does this convert only one page?','The converter exports the PDF pages as images in a ZIP archive.'],['Can I convert a password-protected PDF?','Use the unlock tool first if you know the document password.']] },
  'pdf-to-png': { title:'PDF to PNG Converter Online | Convert PDF Pages to PNG | Toolify', description:'Convert PDF pages to PNG images online with Toolify. Download the page images together in a ZIP archive.', intro:'Convert a PDF to PNG when you need page images in PNG format. The tool renders the document pages and returns the images in a ZIP file.', steps:['Select the PDF you want to convert.','Run the PDF to PNG conversion.','Download and extract the ZIP containing the PNG pages.'], faq:[['How do I convert PDF to PNG?','Upload one PDF, start the conversion, then download the ZIP of rendered PNG pages.'],['Does the converter return one image or many?','It exports the document pages as separate PNG images in one ZIP archive.']] },
  'jpg-to-pdf': { title:'JPG to PDF Converter Online | Create a PDF from Images | Toolify', description:'Convert JPG or PNG images to a PDF. Add multiple pictures, arrange them, and download one PDF document.', intro:'Create a PDF from image files for sharing or printing. Add supported JPG or PNG images, arrange them in the desired order, and convert them into PDF pages.', steps:['Choose one or more JPG or PNG images.','Arrange the images in the page order you want.','Convert and download the resulting PDF.'], faq:[['Can I convert multiple images to one PDF?','Yes. Add multiple supported images and set their order before conversion.'],['Does this support PNG files?','Yes. PNG and JPEG images are supported by the image-to-PDF processing route.']] },
  'images-to-pdf': { title:'PNG to PDF Converter | Convert PNG Images to PDF | Toolify', description:'Convert PNG to PDF online with Toolify. Combine PNG or JPG images into one PDF, arrange their order, and download the result.', intro:'Use this PNG to PDF converter to place image files into a shareable document. Add one or more PNG images, arrange the pages, and create a PDF. JPG images are supported too.', steps:['Select PNG images from your device; you can also add JPG images.','Arrange the images in the order you want them to appear.','Convert the images to PDF and download the finished file.'], faq:[['How do I convert PNG to PDF?','Choose one or more PNG images, arrange their order, then run the conversion and download the resulting PDF.'],['Can I change PNG to PDF with multiple images?','Yes. The tool accepts multiple images and creates one PDF with an image on each page.'],['Does this reduce image dimensions?','The current converter places each image on a page using its image dimensions; it does not expose page-size or image-quality settings.']] },
  'word-to-pdf': { title:'Word to PDF Converter | Convert DOCX to PDF | Toolify', description:'Convert a DOCX Word document to PDF online. Toolify extracts document text; page layout, images, and tables are not preserved.', intro:'Convert a DOCX file into a straightforward PDF text document. This converter extracts text and lays it out in pages; it is not designed to preserve the original Word formatting.', steps:['Choose one DOCX file up to 20 MB.','Start the conversion and wait for text extraction.','Download the generated PDF and review its layout.'], faq:[['Does DOCX to PDF preserve formatting?','No. This implementation extracts text; images, tables and original page layout are not preserved.'],['Which Word format is supported?','The tool accepts DOCX documents.']] },
  'pdf-to-word': { title:'PDF to Word Converter | Extract PDF Text to DOCX | Toolify', description:'Convert selectable text in a PDF into a DOCX file. Toolify extracts text; original layout, images, and tables are not preserved.', intro:'Create an editable DOCX from selectable text in a PDF. This is a text extraction workflow rather than a page-layout reconstruction, so review the resulting document.', steps:['Choose a PDF containing selectable text.','Run the conversion to extract text into a DOCX document.','Download and edit the generated Word file.'], faq:[['Will the converted DOCX look exactly like the PDF?','No. The tool extracts selectable text into paragraphs; it does not preserve page design, images, or tables.'],['Can scanned pages be converted to editable text?','This tool extracts selectable PDF text and does not perform OCR on scanned images.']] },
  'watermark-pdf': { title:'Add a Watermark to a PDF Online | Toolify', description:'Add a centered, angled text watermark to every page of a PDF. Enter up to 120 characters and download the updated document.', intro:'Label a PDF draft or copy by adding text across its pages. Toolify applies the watermark to each page and creates a new PDF; it does not remove existing watermarks.', steps:['Choose the PDF you want to mark.','Enter watermark text, such as “Draft” or “Confidential.”','Process the document and download the watermarked PDF.'], faq:[['Can I remove a watermark with this tool?','No. This tool adds a text watermark; it does not remove existing marks.'],['Where does the watermark appear?','The text is drawn diagonally across the center area of each page using a fixed default appearance.']] },
  'page-numbers': { title:'Add Page Numbers to a PDF Online | Toolify', description:'Add sequential page numbers to PDF pages and choose a corner or centered position. Download a numbered PDF.', intro:'Make a document easier to reference by adding sequential page numbers. Choose a supported position and download a separate numbered PDF.', steps:['Select a PDF.','Choose where the page numbers should appear.','Process the file and download the numbered PDF.'], faq:[['Can I choose a page-number position?','Yes. Supported positions include top or bottom, left or right, and bottom center.'],['Are the original pages changed?','The tool returns a new numbered PDF; keep your source file if you need an unchanged copy.']] },
  'protect-pdf': { title:'Password Protect a PDF Online | Set an Open Password | Toolify', description:'Password protect a PDF by setting an opening password. Toolify requires at least 8 characters; keep the password to reopen the file.', intro:'Add password protection to a PDF you own or are authorized to manage. Set an opening password and download the protected output. Keep the password somewhere safe: you will need it to open the file.', steps:['Select one PDF.','Enter an opening password between 8 and 128 characters.','Create the protected PDF and confirm you can open it with the password.'], faq:[['How do I password protect a PDF?','Choose your PDF, enter an opening password of at least eight characters, then download the protected file.'],['Can Toolify recover a forgotten password?','No. Keep your password safe. The unlock tool requires the correct password and cannot recover an unknown one.'],['Does this tool change sharing permissions?','It sets an opening password on the output PDF. It does not manage recipient identity or link access.']] },
  'unlock-pdf': { title:'Unlock PDF Online | Remove a Known PDF Password | Toolify', description:'Unlock a PDF when you know its current password. Enter the password, process the document, and download an unlocked copy.', intro:'If you know the password for a PDF and have permission to modify it, create an unlocked copy for easier access. Toolify does not bypass unknown passwords.', steps:['Choose the password-protected PDF.','Enter its current password.','Process the file and download the unlocked copy.'], faq:[['How do I unlock a PDF?','Upload the file, enter the correct current password, and download the resulting copy.'],['Can this unlock a PDF without the password?','No. The current password is required. Only unlock documents you own or are authorized to modify.'],['Does the original file change?','No. The tool generates a separate output file.']] },
  'extract-pdf-pages': { title:'Extract Pages from a PDF Online | Toolify', description:'Select PDF page numbers or ranges and save just those pages as a new PDF document.', intro:'Pull selected pages out of a larger document without rebuilding the whole file. Enter page numbers or ranges and download a PDF containing those pages.', steps:['Choose a PDF and review its page count.','Enter the page numbers or ranges to keep.','Create and download the extracted-pages PDF.'], faq:[['Can I extract non-consecutive pages?','Yes. Enter individual pages and ranges, for example 1, 3-5, 8.'],['Will the extracted pages keep their order?','The tool keeps the selected page order from the source document.']] },
  'delete-pdf-pages': { title:'Delete Pages from a PDF Online | Remove PDF Pages | Toolify', description:'Delete selected pages from a PDF by entering page numbers or ranges. Keep at least one page and download the updated file.', intro:'Remove unwanted pages from a PDF copy. Select pages by number or range, review your choices, and download the document with those pages removed.', steps:['Select a PDF and check its page count.','Enter the pages to remove or select them from the page controls.','Process and download the revised PDF.'], faq:[['How do I delete pages from a PDF?','Choose the PDF, enter page numbers or ranges to remove, then download the revised file.'],['Can I delete every page?','No. At least one page must remain in the resulting PDF.'],['Is my original PDF overwritten?','No. The tool creates a new output for download.']] },
  'organize-pdf': { title:'Organize PDF Pages Online | Reorder a PDF | Toolify', description:'Reorder PDF pages by entering a complete page sequence. Download a new PDF with the pages arranged as specified.', intro:'Put PDF pages in a new order by entering the sequence you want. This organizer creates a reordered copy and requires each page to appear exactly once.', steps:['Choose a PDF and note the page count.','Enter every page number once in the desired sequence, such as 3, 1-2, 4.','Process and download the reordered PDF.'], faq:[['How do I organize PDF pages?','Enter a complete sequence of page numbers and ranges in the order you want them in the new document.'],['Can I leave out a page while reordering?','No. Organize PDF requires every page exactly once. Use Delete PDF Pages to remove pages.']] },
  'rotate-pdf': { title:'Rotate PDF Pages Online | Toolify', description:'Rotate every page in a PDF by 90, 180, or 270 degrees and download a correctly oriented copy.', intro:'Fix the orientation of a PDF whose pages are turned sideways or upside down. Choose a 90, 180, or 270 degree rotation and download a new file.', steps:['Select one PDF.','Choose a rotation angle.','Process the document and check the downloaded pages.'], faq:[['Can I rotate just one page?','The current tool rotates every page in the PDF by the selected angle.'],['Which angles can I choose?','90, 180, and 270 degrees.']] },
  'pdf-to-text': { title:'Extract Text from a PDF Online | Toolify', description:'Extract selectable text from a PDF and download it as a plain text file. Scanned image pages are not OCR processed.', intro:'Save selectable text from a PDF as a plain text file for searching or reuse. Scanned pages that contain only images are not converted with OCR.', steps:['Choose a PDF containing selectable text.','Run text extraction.','Download and review the plain text output.'], faq:[['Can this read scanned PDFs?','No. It extracts existing selectable text and does not perform OCR.']] },
}

function getToolPageCopy(tool) {
  return toolPageCopy[tool.slug] || { title:`${tool.name} Online | Free PDF Tool | Toolify`, description:`${tool.description} Use Toolify to process a file and download a new output. Check the supported formats and limits before starting.`, intro:`${tool.description} Use this tool to prepare a new output for your document workflow. Review the file type and page options before processing.`, steps:['Choose a supported file from your device.','Set the available options and check your selection.','Run the tool and download the generated result.'], faq:[['Will the tool change my original file?','Toolify generates a separate output file. Your source file on your device is not overwritten.'],['What file limits apply?','Each upload can be up to 50 MB. Multi-file tools accept up to 20 files and 100 MB combined.']] }
}

function ToolWorkspace({tool,session}) {
  const saveIdempotencyKey=useRef('')
  const [files,setFiles]=useState([]); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [result,setResult]=useState(null); const [ranges,setRanges]=useState('1'); const [watermark,setWatermark]=useState(''); const [pdfPassword,setPdfPassword]=useState(''); const [targetKb,setTargetKb]=useState(500); const [pageCount,setPageCount]=useState(null); const [inspecting,setInspecting]=useState(false); const [saved,setSaved]=useState(false); const [angle,setAngle]=useState(90); const [uploadProgress,setUploadProgress]=useState(null); const [processingProgress,setProcessingProgress]=useState(0); const [saveProgress,setSaveProgress]=useState(null); const [processingSeconds,setProcessingSeconds]=useState(0)
  useEffect(()=>{
    if(!busy||uploadProgress!==100)return
    const started=Date.now()
    const timer=window.setInterval(()=>{
      const elapsed=Math.floor((Date.now()-started)/1000)
      setProcessingSeconds(elapsed)
      setProcessingProgress(Math.min(94,48+Math.floor(47*(1-Math.exp(-elapsed/28)))))
    },700)
    return()=>window.clearInterval(timer)
  },[busy,uploadProgress])
  useEffect(()=>{setFiles([]);setResult(null);setError('')},[tool])
  useEffect(()=>()=>{if(result?.url)URL.revokeObjectURL(result.url)},[result?.url])
  const multiple=['merge-pdf','jpg-to-pdf','images-to-pdf'].includes(tool.slug); const imageMode=['jpg-to-pdf','images-to-pdf'].includes(tool.slug); const wordMode=tool.slug==='word-to-pdf'
  const needsPageCount=['split-pdf','extract-pdf-pages','delete-pdf-pages','organize-pdf'].includes(tool.slug)
  const selectedDeletePages=parsePageSelection(ranges,pageCount||0)
  const compressionMaxKb=files[0]?Math.max(1,Math.ceil(files[0].size/1024)):51200
  const effectiveTargetKb=Math.min(targetKb,compressionMaxKb)
  useEffect(()=>{
    const file=files[0]
    if(!needsPageCount||!file){setPageCount(null);setInspecting(false);return}
    let active=true
    setPageCount(null);setInspecting(true)
    api.tools.inspectPdf(file).then(({pageCount:count})=>{
      if(!active)return
      setPageCount(count)
      if(tool.slug==='organize-pdf')setRanges(current=>current.trim()?current:`1-${count}`)
    }).catch(requestError=>{if(active)setError(requestError.response?.data?.error||requestError.message||'Could not read the PDF page count.')})
      .finally(()=>{if(active)setInspecting(false)})
    return()=>{active=false}
  },[tool.slug,needsPageCount,files[0]])
  const pageCopy=getToolPageCopy(tool)
  usePageMeta({title:pageCopy.title,description:pageCopy.description,path:`/${tool.slug}`})
  function choose(list) {setError('');setResult(null);const selected=Array.from(list||[]);if(!multiple&&selected.length>1)selected.splice(1);if(tool.slug==='delete-pdf-pages')setRanges('');if(tool.slug==='organize-pdf')setRanges('');if(tool.slug==='compress-pdf'&&selected[0])setTargetKb(Math.max(1,Math.floor(selected[0].size/1024*0.8)));setFiles(prev=>multiple?[...prev,...selected].slice(0,MAX_FILES):selected);}
  async function run() {
    setBusy(true);setError('');setResult(null);setSaved(false);setUploadProgress(0);setProcessingProgress(0);setProcessingSeconds(0)
    try {
      const output=await processPdfOnServer(tool.slug,files,{ranges,text:watermark,position:ranges,angle,password:pdfPassword,target_kb:effectiveTargetKb},percent=>{
        setUploadProgress(percent)
        if(percent===100)setProcessingProgress(current=>Math.max(current,48))
      })
      const url=URL.createObjectURL(output.blob);saveIdempotencyKey.current=window.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`;setProcessingProgress(100);setResult({...output,url,size:output.blob.size})
    } catch(e){setError(e.message||'Something went wrong while processing this file.')} finally{setBusy(false);setUploadProgress(null)}
  }
  async function saveResult() {
    if(!session||!result)return
    setBusy(true);setError('');setSaveProgress(0)
    try {await api.jobs.save(result.blob,{tool:tool.slug,input_names:files.map(f=>f.name),input_bytes:files.reduce((sum,f)=>sum+f.size,0),output_name:result.filename,output_mime:result.contentType,idempotency_key:saveIdempotencyKey.current},setSaveProgress);setSaved(true)}catch(e){setError(e.response?.data?.error||e.message||'Could not save to your account.');toast.error(e.response?.data?.error||'Could not save this file.')}finally{setBusy(false);setSaveProgress(null)}
  }
  function remove(index){setFiles(files.filter((_,i)=>i!==index));setResult(null)}
  function toggleDeletePage(page){const next=new Set(selectedDeletePages);if(next.has(page))next.delete(page);else next.add(page);setRanges([...next].sort((a,b)=>a-b).join(', '))}
  const Icon=tool.icon
  return <div className="page-wrap workspace-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/all-tools">All tools</Link><span>/</span>{tool.name}</div><div className="workspace-layout"><div className="workspace-main"><div className="workspace-title"><span className={`tool-icon ${tool.color}`}><Icon size={22}/></span><div><div className="section-kicker">{tool.category.toUpperCase()} TOOL</div><h1>{tool.name}</h1><p>{tool.description}</p></div></div><div className="workspace-card"><div className="step-label"><span>1</span><div><b>Add your files</b><small>{multiple?'Choose more than one file and arrange them below.':'Select one PDF to get started.'}</small></div></div>
      <label className={`dropzone ${files.length?'has-files':''}`}><input type="file" accept={wordMode?'.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document':imageMode?'.jpg,.jpeg,.png,image/jpeg,image/png':'.pdf,application/pdf'} multiple={multiple} onChange={e=>{choose(e.target.files);e.target.value=''}}/><span className="upload-icon"><Upload/></span><b>Drop your {wordMode?'DOCX file':imageMode?'JPG or PNG images':'PDF'} here</b><small>or <span>browse files</span> on your device</small><em>Up to {wordMode?20:MAX_FILE_BYTES/1024/1024} MB per file {multiple&&`· ${MAX_FILES} files max`}</em></label>
      {files.length>0&&<div className="file-list">{files.map((f,i)=><div className="file-row" key={`${f.name}-${i}`}><span className="file-type"><FileText size={18}/></span><span className="file-info"><b>{f.name}</b><small>{formatBytes(f.size)}{multiple&&` · ${i+1} of ${files.length}`}</small></span>{multiple&&<div className="order-actions"><button aria-label={`Move ${f.name} up`} disabled={i===0} onClick={()=>setFiles(move(files,i,i-1))}>↑</button><button aria-label={`Move ${f.name} down`} disabled={i===files.length-1} onClick={()=>setFiles(move(files,i,i+1))}>↓</button></div>}<button className="remove-file" aria-label={`Remove ${f.name}`} onClick={()=>remove(i)}><X size={16}/></button></div>)}</div>}
      {tool.slug==='compress-pdf'&&files.length>0&&<label className="field-label">Target size: {effectiveTargetKb.toLocaleString()} KB<input className="text-input" type="range" min="1" max={compressionMaxKb} step="1" value={effectiveTargetKb} onChange={e=>setTargetKb(Number(e.target.value))}/><small>Toolify will try stronger compression settings to get under this size. Some PDFs contain images that cannot be reduced enough.</small></label>}
      {needsPageCount&&files.length>0&&<div className="alert alert-success" role="status">{inspecting?'Reading page count…':pageCount?`This PDF has ${pageCount} page${pageCount===1?'':'s'}.`:'Page count is unavailable.'}</div>}
      {['split-pdf','extract-pdf-pages','delete-pdf-pages','organize-pdf'].includes(tool.slug)&&files.length>0&&<label className="field-label">{tool.slug==='organize-pdf'?'Page order':tool.slug==='delete-pdf-pages'?'Pages to remove':'Pages to extract'} <input className="text-input" value={ranges} onChange={e=>setRanges(e.target.value)} placeholder={tool.slug==='organize-pdf'?'e.g. 3, 1-2, 4':'e.g. 1, 3-5, 8'}/><small>{tool.slug==='organize-pdf'?'List every page exactly once in the new order.':'Page numbers start at 1. Duplicates are removed.'}</small></label>}
      {tool.slug==='delete-pdf-pages'&&pageCount>0&&pageCount<=100&&<div className="filter-row" aria-label="Choose pages to delete">{Array.from({length:pageCount},(_,index)=>index+1).map(page=><button key={page} type="button" className={`filter-chip ${selectedDeletePages.has(page)?'active':''}`} aria-pressed={selectedDeletePages.has(page)} disabled={selectedDeletePages.has(page)&&selectedDeletePages.size===pageCount} onClick={()=>toggleDeletePage(page)}>Page {page}</button>)}</div>}
      {tool.slug==='watermark-pdf'&&files.length>0&&<label className="field-label">Watermark text<input className="text-input" value={watermark} onChange={e=>setWatermark(e.target.value)} maxLength={120} placeholder="Confidential"/></label>}
      {tool.slug==='page-numbers'&&files.length>0&&<label className="field-label">Number position<select className="text-input" value={ranges.startsWith('top-')||ranges.startsWith('bottom-')?ranges:'bottom-center'} onChange={e=>setRanges(e.target.value)}><option value="bottom-center">Bottom center</option><option value="bottom-left">Bottom left</option><option value="bottom-right">Bottom right</option><option value="top-left">Top left</option><option value="top-right">Top right</option></select></label>}
      {['protect-pdf','unlock-pdf'].includes(tool.slug)&&files.length>0&&<label className="field-label">{tool.slug==='protect-pdf'?'Choose an open password':'Current PDF password'}<input className="text-input" type="password" autoComplete="new-password" minLength={tool.slug==='protect-pdf'?8:1} maxLength={128} required value={pdfPassword} onChange={e=>setPdfPassword(e.target.value)} placeholder={tool.slug==='protect-pdf'?'At least 8 characters':'Enter the PDF password'}/><small>{tool.slug==='protect-pdf'?'Use this password to open the protected PDF.':'We only unlock files when you provide the correct password.'}</small></label>}
      {tool.slug==='rotate-pdf'&&files.length>0&&<label className="field-label">Rotate each page by <select className="text-input" value={angle} onChange={e=>setAngle(Number(e.target.value))}><option value="90">90° clockwise</option><option value="180">180°</option><option value="270">270° clockwise</option></select></label>}
      {files.length>0&&!result&&<button className="button button-primary process-button" onClick={run} disabled={busy}>{busy?<><LoaderCircle className="spin"/> {uploadProgress!==null&&uploadProgress<100?'Uploading securely '+uploadProgress+'%':'Processing on server…'}</>:<>Continue <ArrowRight size={17}/></>}</button>}
      {error&&<div className="alert alert-error" role="alert">{error}</div>}
      {busy&&!result&&<div className="processing-note"><BrandedLoader compact label={uploadProgress!==null&&uploadProgress<100?'Uploading securely '+uploadProgress+'%':`Processing PDF${processingSeconds?` · ${processingSeconds}s elapsed`:''}`}/><div className="process-progress"><div className="process-progress-meta"><span>{uploadProgress!==null&&uploadProgress<100?'Uploading files':'Estimated processing'}</span><b>{uploadProgress!==null&&uploadProgress<100?uploadProgress:processingProgress}%</b></div><div className="process-progress-track" role="progressbar" aria-label="PDF processing progress" aria-valuetext={uploadProgress!==null&&uploadProgress<100?`Upload ${uploadProgress}% complete`:`Estimated processing progress ${processingProgress}%`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={uploadProgress!==null&&uploadProgress<100?uploadProgress:processingProgress}><span style={{width:`${uploadProgress!==null&&uploadProgress<100?uploadProgress:processingProgress}%`}}/></div></div></div>}
      {result&&<div className="result-panel"><div className="result-check"><Check size={20}/></div><div className="result-copy"><b>Your file is ready</b><small>{result.filename} · {formatBytes(result.size)}</small></div><a className="button button-primary" href={result.url} download={result.filename}><ArrowDown size={17}/> Download</a></div>}
      {result&&tool.slug==='compress-pdf'&&<p className="alert alert-success">{result.targetMet?`Target reached: ${formatBytes(result.size)} output.`:`The requested ${result.targetKb?.toLocaleString()} KB target was not achievable. The best output is ${formatBytes(result.size)}.`}</p>}
      {result&&session&&<div className="save-row">{saved?<span className="saved-label"><Check size={16}/> Saved privately to your account</span>:<button className="button button-outline" onClick={saveResult} disabled={busy}>{busy?<LoaderCircle className="spin"/>:<LockKeyhole size={15}/>} {busy?`Saving${saveProgress!==null?` ${saveProgress}%`:''}…`:'Save to my files'}</button>}<small>{busy&&saveProgress===100?'Finishing private storage…':'Private storage. Each account can save up to 100 MB.'}</small></div>}
      {result&&!session&&<p className="save-prompt"><Link to="/login">Sign in</Link> if you’d like to save this output privately. Saved outputs remain until you delete them, within your 100 MB account limit.</p>}
      <div className="privacy-callout"><LockKeyhole size={16}/><span>{privacyNote}</span></div>
    </div></div><aside className="workspace-aside"><div className="aside-card"><div className="section-kicker">A QUICK NOTE</div><h3>Simple. Private. Yours.</h3><p>{privacyNote}</p><div className="aside-divider"/><div className="aside-stat"><ShieldCheck size={18}/><span><b>Secure processing</b><small>Encrypted transfer to API</small></span></div><div className="aside-stat"><Clock3 size={18}/><span><b>50 MB per file</b><small>Up to {MAX_FILES} files in a batch</small></span></div></div><div className="aside-help"><b>Need a different tool?</b><Link to="/all-tools">Browse all tools <ArrowRight size={14}/></Link></div><SponsorInlineCard/></aside></div><ToolGuide tool={tool} multiple={multiple} imageMode={imageMode}/></div>
}

function SponsorInlineCard(){
  const [ad,setAd]=useState(null)
  useEffect(()=>{let active=true;api.ads.active().then(items=>{if(active&&items?.length)setAd(items[0])}).catch(()=>{});return()=>{active=false}},[])
  if(!ad)return null
  return <article className="sponsor-inline"><div><Sparkles size={13}/> Sponsored</div><img src={ad.image_url} alt="" loading="lazy" decoding="async"/><b>{ad.title}</b><p>{ad.description}</p><a href={ad.affiliate_url} target="_blank" rel="sponsored noopener noreferrer">Explore offer <ArrowRight size={13}/></a></article>
}

function ToolGuide({tool,multiple,imageMode}) {
  const copy=getToolPageCopy(tool)
  const related=({
    'images-to-pdf':['pdf-to-png','jpg-to-pdf','merge-pdf'], 'pdf-to-png':['images-to-pdf','pdf-to-jpg','pdf-to-text'],
    'merge-pdf':['images-to-pdf','organize-pdf','split-pdf'], 'protect-pdf':['unlock-pdf','merge-pdf','pdf-to-text'],
    'unlock-pdf':['protect-pdf','extract-pdf-pages','pdf-to-text'], 'watermark-pdf':['page-numbers','protect-pdf','organize-pdf'],
    'delete-pdf-pages':['organize-pdf','extract-pdf-pages','merge-pdf'], 'organize-pdf':['delete-pdf-pages','extract-pdf-pages','merge-pdf'],
  }[tool.slug]||['merge-pdf','compress-pdf','images-to-pdf']).map(slug=>tools.find(item=>item.slug===slug)).filter(Boolean)
  return <section className="tool-guide section-wrap"><div className="section-kicker">TOOLIFY GUIDE</div><h2>{copy.title.split('|')[0].trim()}</h2><p>{copy.intro}</p><h3>How to use this tool</h3><ol>{copy.steps.map(step=><li key={step}>{step}</li>)}</ol><h3>Formats and limits</h3><p>{imageMode?'For image-to-PDF conversion, choose PNG or JPG images. The tool accepts multiple images and creates one PDF.':tool.slug==='word-to-pdf'?'DOCX input only, up to 20 MB. Text is extracted; page layout, images, and tables are not preserved.':tool.slug==='pdf-to-word'?'PDF input only. Selectable text is extracted; layout, images, tables and OCR are not preserved.':'PDF input is supported for this tool.'} Each file can be up to 50 MB; multi-file processing supports up to {MAX_FILES} files and 100 MB combined.</p><h3>File handling</h3><p>Files are uploaded to the Toolify server for processing. Saving the output to account storage is a separate, optional action. Review the <Link to="/privacy-policy">privacy policy</Link> and <Link to="/security">file handling details</Link> for more information.</p>{copy.faq?.length>0&&<><h3>Frequently asked questions</h3>{copy.faq.map(([question,answer])=><details className="tool-guide-faq" key={question}><summary>{question}</summary><p>{answer}</p></details>)}</>}<h3>Related tools</h3><ul className="tool-guide-related">{related.map(item=><li key={item.slug}><Link to={`/${item.slug}`}>{item.name}</Link> — {item.description}</li>)}</ul></section>
}

function AuthPage({mode,onAuthenticated}) {
  const location=useLocation()
  const [email,setEmail]=useState(location.state?.email||'')
  const [password,setPassword]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState(location.state?.notice||'')
  const [error,setError]=useState('')
  const navigate=useNavigate()
  const register=mode==='register'
  usePageMeta({title:register?'Create a Toolify Account':'Sign In to Toolify',description:'Sign in to Toolify to save processed PDF files and manage your account.',path:register?'/register':'/login',indexable:false})

  async function submit(event){
    event.preventDefault()
    setBusy(true);setError('');setMessage('')
    try{
      const result=register?await api.auth.register({email,password}):await api.auth.login({email,password})
      if(result.requiresEmailConfirmation){setMessage('Check your inbox for a verification link, then sign in.');return}
      setAuthSession(result.session);toast.success(register?'Account created':'Welcome back')
      onAuthenticated({user:await api.auth.me().catch(()=>result.user)})
      navigate(location.state?.from||'/dashboard')
    }catch(requestError){
      if(register&&requestError.response?.data?.code==='ACCOUNT_EXISTS'){
        navigate('/login',{replace:true,state:{email,notice:'This email already has an account. Sign in below.'}})
        return
      }
      setError(requestError.response?.data?.error||'The account request failed. Check your details and try again.')
    }
    finally{setBusy(false)}
  }

  return <div className="auth-wrap"><div className="auth-card"><PageMeta title={register?'Create a Toolify Account':'Sign In to Toolify'} description="Sign in to Toolify to save processed PDF files and manage your account." path={register?'/register':'/login'} indexable={false}/><span className="tool-icon violet"><LockKeyhole/></span><div className="section-kicker">YOUR TOOLIFY ACCOUNT</div><h1>{register?'A little more convenience.':'Welcome back.'}</h1><p>{register?'Save your finished files privately and revisit recent jobs.':'Sign in to access your saved files and recent jobs.'}</p><form onSubmit={submit}><label className="field-label">Email address<input className="text-input" type="email" required autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="you@example.com"/></label><label className="field-label">Password<input className="text-input" type="password" required minLength={8} autoComplete={register?'new-password':'current-password'} value={password} onChange={event=>setPassword(event.target.value)} placeholder="At least 8 characters"/></label>{!register&&<Link className="text-link" to="/forgot-password">Forgot your password?</Link>}{error&&<div className="alert alert-error" role="alert">{error}</div>}{message&&<div className="alert alert-success">{message}</div>}<button className="button button-primary auth-submit" disabled={busy}>{busy?<LoaderCircle className="spin"/>:register?'Create account':'Sign in'}{!busy&&<ArrowRight size={16}/>}</button></form><p className="auth-switch">{register?'Already have an account?':'New to Toolify?'} <Link to={register?'/login':'/register'}>{register?'Sign in':'Create an account'}</Link></p><div className="auth-footnote">Your files are processed by the Toolify server. Account storage is optional.</div></div></div>
}

function AuthCallback({onAuthenticated}){
  const [error,setError]=useState('')
  const navigate=useNavigate()
  usePageMeta({title:'Completing Sign In — Toolify',description:'Completing your secure Toolify sign-in.',path:'/auth/callback',indexable:false})
  useEffect(()=>{
    let active=true
    const queryParams=new URLSearchParams(window.location.search)
    const hashParams=new URLSearchParams(window.location.hash.replace(/^#/,''))
    const params=new URLSearchParams([...queryParams,...hashParams])
    const access_token=params.get('access_token')
    const refresh_token=params.get('refresh_token')
    const flow=params.get('type')
    const errorDescription=params.get('error_description')||params.get('error')||''
    window.history.replaceState({},document.title,window.location.pathname)
    if(!access_token||!refresh_token){
      let decodedError=errorDescription
      for(let attempt=0;attempt<2&&/%[0-9a-f]{2}/i.test(decodedError);attempt++){
        try{decodedError=decodeURIComponent(decodedError)}catch{break}
      }
      const isCodeFlow=params.has('code')
      setError(errorDescription
        ?'This email link could not be verified. Request a fresh link and try again.'
        :isCodeFlow
          ?'This email link could not be completed. Request a fresh link and try again.'
          :'This email link is missing session details or has expired. Request a fresh link and try again.')
      return
    }
    api.auth.completeAuthSession({access_token,refresh_token}).then(async result=>{
      if(!active)return
      setAuthSession(result.session)
      onAuthenticated({user:await api.auth.me().catch(()=>result.user)})
      navigate(flow==='recovery'?'/reset-password':'/dashboard',{replace:true})
    }).catch(requestError=>{if(active)setError(requestError.response?.data?.error||'Could not verify this sign-in. Please try again.')})
    return()=>{active=false}
  },[navigate,onAuthenticated])
  return <div className="auth-wrap"><PageMeta title="Completing Sign In — Toolify" description="Completing your secure Toolify sign-in." path="/auth/callback" indexable={false}/><div className="auth-card"><span className="tool-icon violet">{error?<X/>:<LoaderCircle className="spin"/>}</span><h1>{error?'Sign in could not be completed':'Finishing sign in…'}</h1>{error&&<><div className="alert alert-error">{error}</div><Link className="button button-primary" to="/login">Return to sign in</Link></>}</div></div>
}

function ForgotPasswordPage(){
  const [email,setEmail]=useState('')
  const [token,setToken]=useState('')
  const [password,setPassword]=useState('')
  const [confirmPassword,setConfirmPassword]=useState('')
  const [step,setStep]=useState('email')
  const [busy,setBusy]=useState(false)
  const [resending,setResending]=useState(false)
  const [cooldown,setCooldown]=useState(0)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  usePageMeta({title:'Reset Your Toolify Password',description:'Request a secure password reset code for your Toolify account.',path:'/forgot-password',indexable:false})
  useEffect(()=>{if(cooldown<=0)return;const timer=window.setInterval(()=>setCooldown(value=>Math.max(0,value-1)),1000);return()=>window.clearInterval(timer)},[cooldown])
  async function verifyCode(value){setBusy(true);setError('');setMessage('');try{const session=await api.auth.verifyPasswordReset({email,token:value});setAuthSession(session);setStep('password');setMessage('Email verified. Choose a new password.')}catch(requestError){setError(requestError.response?.data?.error||'This code is invalid, expired, or already used. Request a new code and try again.')}finally{setBusy(false)}}
  async function submit(event){event.preventDefault();if(step==='code'){await verifyCode(token);return}setBusy(true);setError('');setMessage('');try{if(step==='email'){const result=await api.auth.requestPasswordReset(email);setStep('code');setCooldown(60);setMessage(result.message)}else{if(password!==confirmPassword){setError('The passwords do not match.');return}await api.auth.updateRecoveryPassword(password);setAuthSession(null);setMessage('Your password has been updated.');window.setTimeout(()=>window.location.assign('/login'),900)}}catch(requestError){setError(requestError.response?.data?.error||'Could not complete password recovery.')}finally{setBusy(false)}}
  async function resend(){if(cooldown||resending)return;setResending(true);setError('');setMessage('');try{const result=await api.auth.requestPasswordReset(email);setToken('');setCooldown(60);setMessage(result.message)}catch(requestError){setError(requestError.response?.data?.error||'Could not request another recovery code.')}finally{setResending(false)}}
  const stepLabel=step==='email'?'1 · Verify your email':step==='code'?'2 · Enter the recovery code':'3 · Choose a new password'
  return <div className="auth-wrap"><div className="auth-card"><div className="section-kicker">ACCOUNT RECOVERY</div><h1>Reset your password.</h1><p className="recovery-step-label">{stepLabel}</p><p>{step==='email'?'Enter your email and we’ll send a recovery code if an account exists.':step==='code'?'Enter the one-time code from your email, then select Verify code.': 'Your email is verified. Set a new password for your account.'}</p><form onSubmit={submit}>{step!=='password'&&<label className="field-label">Email address<input className="text-input" type="email" required autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} disabled={step!=='email'}/></label>}{step==='code'&&<><label className="field-label">Recovery code<input className="text-input recovery-code-input" inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={12} pattern="[0-9]{6,12}" required value={token} onChange={event=>setToken(event.target.value.replace(/\D/g,'').slice(0,12))} autoFocus/></label><button className="text-link recovery-resend" type="button" onClick={resend} disabled={cooldown>0||resending}>{resending?<><LoaderCircle className="spin" size={14}/> Sending…</>:cooldown>0?`Resend code in ${cooldown}s`:'Resend code'}</button></>}{step==='password'&&<><label className="field-label">New password<input className="text-input" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)} autoFocus/></label><label className="field-label">Confirm new password<input className="text-input" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)}/></label></>}{error&&<div className="alert alert-error" role="alert">{error}</div>}{message&&<div className="alert alert-success" role="status">{message}</div>}<button className="button button-primary auth-submit" disabled={busy}>{busy?<><LoaderCircle className="spin"/>{step==='email'?'Sending code…':step==='code'?'Verifying code…':'Updating password…'}</>:step==='email'?'Send recovery code':step==='code'?'Verify code':'Update password'}</button></form><p className="auth-switch"><Link to="/login">Back to sign in</Link></p></div></div>
}

function ResetPasswordPage(){
  const [password,setPassword]=useState('')
  const [confirmPassword,setConfirmPassword]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const navigate=useNavigate()
  usePageMeta({title:'Choose a New Password — Toolify',description:'Set a new password for your Toolify account.',path:'/reset-password',indexable:false})
  async function submit(event){event.preventDefault();setError('');setMessage('');if(password!==confirmPassword){setError('The passwords do not match.');return}setBusy(true);try{await api.auth.updateRecoveryPassword(password);setMessage('Your password has been updated.');window.setTimeout(()=>navigate('/dashboard'),800)}catch(requestError){setError(requestError.response?.data?.error||'The reset link may have expired. Request a new one and try again.')}finally{setBusy(false)}}
  return <div className="auth-wrap"><div className="auth-card"><div className="section-kicker">ACCOUNT RECOVERY</div><h1>Choose a new password.</h1><form onSubmit={submit}><label className="field-label">New password<input className="text-input" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)}/></label><label className="field-label">Confirm new password<input className="text-input" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)}/></label>{error&&<div className="alert alert-error">{error}</div>}{message&&<div className="alert alert-success">{message}</div>}<button className="button button-primary auth-submit" disabled={busy}>{busy?<LoaderCircle className="spin"/>:'Update password'}</button></form></div></div>
}
function BlogPage({session}){
  const {slug}=useParams()
  const prerender=typeof window==='undefined'?globalThis.__TOOLIFY_PRERENDER_DATA__:null
  const [posts,setPosts]=useState(()=>prerender?.posts||[])
  const [post,setPost]=useState(()=>prerender?.post||null)
  const [loading,setLoading]=useState(()=>!prerender)
  const [error,setError]=useState('')
  const [likes,setLikes]=useState(()=>prerender?.likes||0)
  const [liked,setLiked]=useState(()=>prerender?.liked||false)
  const [likeBusy,setLikeBusy]=useState(false)
  const [comments,setComments]=useState(()=>prerender?.comments||[])
  const [comment,setComment]=useState('')
  const [notice,setNotice]=useState('')
  const [query,setQuery]=useState('')
  usePageMeta({
    title:post?post.title+' — Toolify Journal':'Toolify Journal — PDF Guides and Tips',
    description:post?.excerpt||'Practical guides, ideas, and updates to help you get more from PDF files.',
    path:slug?'/blog/'+slug:'/blog',
    indexable:!slug||Boolean(post),
  })

  useEffect(()=>{
    let active=true
    const hasCurrentData=slug?post?.slug===slug:posts.length>0
    setLoading(!hasCurrentData);setError('')
    const load=async()=>{
      try{
        if(slug){
          const result=await api.blog.get(slug)
          if(!active)return
          setPost(result.post);setLikes(result.likes);setLiked(result.liked);setComments(result.comments)
          const viewKey=`toolify.blog.viewed.${result.post.id}`
          if(!sessionStorage.getItem(viewKey)){
            sessionStorage.setItem(viewKey,'1')
            api.blog.view(result.post.id).then(viewResult=>setPost(current=>current?{...current,view_count:viewResult.views}:current)).catch(()=>{})
          }
        }else{
          const result=await api.blog.list()
          if(!active)return
          setPosts(result);setPost(null)
        }
      }catch(requestError){
        if(active)setError(requestError.response?.data?.error||'Could not load the journal right now.')
      }finally{if(active)setLoading(false)}
    }
    load()
    return()=>{active=false}
  },[slug,session?.user?.id])

  async function toggleLike(){
    if(!session)return setNotice('Sign in to like articles.')
    if(likeBusy)return
    const previousLiked=liked
    const previousLikes=likes
    const nextLiked=!liked
    setLiked(nextLiked);setLikes(Math.max(0,likes+(nextLiked?1:-1)));setLikeBusy(true);setNotice('')
    try{const result=await api.blog.like(post.id,nextLiked);setLiked(result.liked);setLikes(result.likes)}
    catch{setLiked(previousLiked);setLikes(previousLikes);setNotice('Like could not be saved. Please try again.')}
    finally{setLikeBusy(false)}
  }
  async function sendComment(event){
    event.preventDefault()
    if(!session)return setNotice('Sign in to comment.')
    try{await api.blog.comment(post.id,comment.trim());setComment('');setNotice('Comment submitted for moderation.')}
    catch(requestError){setNotice(requestError.response?.data?.error||'Comment could not be submitted.')}
  }

  if(slug)return <div className="page-wrap blog-page"><PageMeta title={post?post.title+' - Toolify Journal':'Toolify Journal'} description={post?.excerpt||'Read practical PDF guides and updates from Toolify.'} path={'/blog/'+slug} indexable={Boolean(post)}/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/blog">Blog</Link><span>/</span>{slug}</div>{loading?<div className="empty-state"><BrandedLoader label="Loading article"/></div>:error?<div className="alert alert-error">{error}</div>:!post?<InfoPage title="Article not found" text="This article may have been unpublished or moved."/>:<article className="blog-article"><header className="blog-article-heading"><div className="section-kicker">TOOLIFY JOURNAL</div><h1>{post.title}</h1><p className="blog-date">{new Date(post.published_at||post.created_at).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'})}</p>{post.tags?.length>0&&<div className="blog-tags">{post.tags.map(tag=><span key={tag}>{tag}</span>)}</div>}</header>{post.thumbnail_url&&<img className="blog-thumbnail" src={post.thumbnail_url} alt={post.title} fetchPriority="high" decoding="async"/>}{post.excerpt&&<p className="blog-excerpt">{post.excerpt}</p>}<div className="blog-content" dangerouslySetInnerHTML={{__html:safeBlogHtml(post.content)}}/><div className="blog-engagement"><button className={`blog-like-button${liked?' liked':''}`} aria-label={`${liked?'Unlike':'Like'} article`} aria-pressed={liked} disabled={likeBusy} onClick={toggleLike}><Heart size={19} fill={liked?'currentColor':'none'}/><span>{formatCount(likes)}</span></button><span className="blog-view-count"><Eye size={16}/>{formatCount(post.view_count||0)} views</span>{notice&&<span role="status">{notice}</span>}</div><section className="comments"><div className="comments-heading"><h2>Comments</h2><span>{comments.length}</span></div>{comments.map(item=><article className="comment" key={item.id}><ProfileAvatar user={{display_name:item.author_name,avatar_url:item.avatar_url}} size={36}/><div className="comment-content"><div className="comment-meta"><b>{item.author_name||'Reader'}</b><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}</time></div><p>{item.body}</p></div></article>)}<form onSubmit={sendComment}><textarea className="text-input" value={comment} onChange={event=>setComment(event.target.value)} required maxLength={2000} placeholder={session?'Write a comment':'Sign in to leave a comment'} disabled={!session}/><button className="button button-primary comment-submit" aria-label="Submit comment" title="Submit comment" disabled={!session}><Send size={16}/> Post comment</button></form></section></article>}</div>

  const filtered=posts.filter(item=>(item.title+' '+item.excerpt+' '+(item.tags||[]).join(' ')).toLowerCase().includes(query.toLowerCase()))
  return <div className="page-wrap blog-page"><PageMeta title="Toolify Journal — PDF Guides and Tips" description="Read practical guides and updates to help you work with PDF files." path="/blog"/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>Blog</div><div className="page-heading"><div className="section-kicker">TOOLIFY JOURNAL</div><h1>Notes for better <span>PDF work.</span></h1><p>Guides and updates from Toolify.</p></div><label className="directory-search"><Search/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search posts, keywords or tags" aria-label="Search blog posts"/></label>{loading?<div className="empty-state"><BrandedLoader label="Loading articles"/></div>:error?<div className="alert alert-error">{error}</div>:filtered.length?<div className="blog-list">{filtered.map(item=><BlogPostCard item={item} key={item.id}/>)}</div>:<div className="empty-state"><BookOpen/><h3>No articles found</h3></div>}</div>
}
function BlogPostCard({item}) {
  return <Link className="blog-item" to={'/blog/'+item.slug}>
    {item.thumbnail_url&&<img className="blog-card-image" src={item.thumbnail_url} alt={item.title} loading="lazy" decoding="async"/>}
    <div className="blog-card-copy"><div className="blog-card-date">{new Date(item.published_at||item.created_at).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}</div><h2>{item.title}</h2><p>{item.excerpt||'Read this article for practical PDF tips and guidance.'}</p>{item.tags?.length>0&&<div className="blog-tags">{item.tags.slice(0,4).map(tag=><span key={tag}>{tag}</span>)}</div>}<span className="text-link">Read article <ArrowRight size={15}/></span></div>
  </Link>
}

function PeopleSearchPage(){
  const [query,setQuery]=useState('')
  const [profiles,setProfiles]=useState([])
  const [busy,setBusy]=useState(false)
  usePageMeta({title:'Find people on Toolify',description:'Search public Toolify profiles by username.',path:'/people'})
  useEffect(()=>{let active=true;const value=query.trim();if(value.length<2){setProfiles([]);return()=>{active=false}}setBusy(true);const timer=window.setTimeout(()=>api.profile.search(value).then(items=>{if(active)setProfiles(items)}).catch(()=>{if(active)setProfiles([])}).finally(()=>{if(active)setBusy(false)}),220);return()=>{active=false;window.clearTimeout(timer)}},[query])
  return <div className="page-wrap people-page"><PageMeta title="Find people on Toolify" description="Search public Toolify profiles by username." path="/people"/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>People</div><div className="page-heading"><div className="section-kicker">TOOLIFY COMMUNITY</div><h1>Find people.</h1><p>Search for someone by their unique username.</p></div><label className="directory-search"><Search/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search usernames" aria-label="Search usernames"/></label>{busy&&<p className="people-help">Searching…</p>}{query.trim().length<2?<p className="people-help">Enter at least 2 characters.</p>:!busy&&!profiles.length?<div className="empty-state"><Users/><h3>No profiles found</h3><p>Try another username.</p></div>:<div className="people-grid">{profiles.map(profile=><Link className="person-card" to={'/u/'+profile.username} key={profile.username}><ProfileAvatar user={profile} size={54}/><span><b>{profile.display_name||profile.username}</b><small>@{profile.username}</small></span><ArrowRight size={17}/></Link>)}</div>}</div>
}

function PublicProfilePage({session}){
  const {username}=useParams()
  const [profile,setProfile]=useState(null)
  const [error,setError]=useState('')
  const [likeBusy,setLikeBusy]=useState(false)
  const navigate=useNavigate()
  const {prompt}=useBrandedDialog()
  useEffect(()=>{let active=true;setProfile(null);setError('');api.profile.public(username).then(value=>{if(active)setProfile(value)}).catch(()=>{if(active)setError('This profile could not be found.')});return()=>{active=false}},[username])
  usePageMeta({title:profile?profile.display_name+' (@'+profile.username+') - Toolify':'Toolify profile',description:profile?.bio||'Public Toolify profile.',path:'/u/'+username})
  async function toggleProfileLike(){
    if(!session){toast.error('Sign in to like this profile.');navigate('/login',{state:{from:'/u/'+username}});return}
    if(!profile||profile.is_own_profile||likeBusy)return
    const liked=!profile.liked
    setProfile(current=>({...current,liked,likes:Math.max(0,(current.likes||0)+(liked?1:-1))}));setLikeBusy(true)
    try{const result=await api.profile.like(profile.username,liked);setProfile(current=>({...current,...result}))}
    catch(requestError){setProfile(current=>({...current,liked:!liked,likes:Math.max(0,(current.likes||0)+(liked?-1:1))}));toast.error(requestError.response?.data?.error||'Could not update this like.')}
    finally{setLikeBusy(false)}
  }
  async function requestProfileFile(){if(!session){navigate('/login',{state:{from:'/u/'+username}});return}const message=await prompt(`Request a file from @${username}`,'','Tell them which file you need.');if(message===null)return;try{await api.social.requestFile(username,message);toast.success('File request sent.')}catch(error){toast.error(error.response?.data?.error||'Could not send the file request.')}}
  const socialItems=profile?[
    ['website',Globe,'Website'],['instagram',Instagram,'Instagram'],['facebook',Facebook,'Facebook'],['x',Twitter,'X'],['linkedin',Linkedin,'LinkedIn'],['github',Github,'GitHub'],['youtube',Youtube,'YouTube'],
  ].filter(([key])=>profile.social_links?.[key]):[]
  return <div className="page-wrap public-profile-page"><PageMeta title={profile?profile.display_name+' (@'+profile.username+') - Toolify':'Toolify profile'} description={profile?.bio||'Public Toolify profile.'} path={'/u/'+username}/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span><Link to="/people">People</Link><span>/</span>@{username}</div>{error?<div className="info-card"><h1>Profile not found</h1><Link to="/people" className="button button-primary">Find people</Link></div>:!profile?<BrandedLoader label="Loading profile"/>:<section className="public-profile-card"><div className="profile-cover"/><div className="profile-main"><div className="profile-head"><ProfileAvatar user={profile} size={112}/><div className="profile-head-copy"><div className="section-kicker">TOOLIFY MEMBER</div><h1>{profile.display_name||profile.username}</h1><p className="public-username">@{profile.username}</p></div><div className="profile-buttons">{profile.is_own_profile?<><Link className="button button-outline" to="/profile"><Pencil size={16}/> Edit profile</Link><Link className="button button-outline" to="/profile" aria-label="Profile settings" title="Profile settings"><Settings size={16}/></Link></>:<><button className={'button profile-like-button'+(profile.liked?' liked':'')} onClick={toggleProfileLike} disabled={likeBusy}><Heart size={17} fill={profile.liked?'currentColor':'none'}/>{profile.liked?'Liked':'Like'} <span>{formatCount(profile.likes||0)}</span></button><button className="button button-outline" onClick={requestProfileFile}>Request file</button></>}<button className="button button-outline" onClick={()=>copyToClipboard(window.location.origin+'/u/'+profile.username,'Profile link copied')}><Share2 size={16}/><span>Share</span></button></div></div><div className="profile-stats"><span><Heart size={16}/><b>{formatCount(profile.likes||0)}</b> likes</span><span><CalendarDays size={16}/> Joined {new Date(profile.created_at).toLocaleDateString(undefined,{year:'numeric',month:'long'})}</span></div>{profile.bio&&<div className="profile-bio-block"><h2>About</h2><p className="public-bio">{profile.bio}</p></div>}{socialItems.length>0&&<div className="profile-socials"><h2>Find me online</h2><div>{socialItems.map(([key,Icon,label])=><a key={key} href={profile.social_links[key]} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}><Icon size={19}/><span>{label}</span></a>)}</div></div>}</div></section>}</div>
}

function ProfileSettings({session,onSignOut,onProfileChange}){
  const [form,setForm]=useState({display_name:'',avatar_url:'',bio:'',username:'',created_at:'',share_url:'',social_links:{website:'',instagram:'',facebook:'',x:'',linkedin:'',github:'',youtube:''}})
  const [profileLikes,setProfileLikes]=useState([])
  const [editing,setEditing]=useState(false), [passwordOpen,setPasswordOpen]=useState(false), [currentPassword,setCurrentPassword]=useState('')
  const [savedForm,setSavedForm]=useState(null)
  const [profileLoading,setProfileLoading]=useState(true)
  const [busy,setBusy]=useState(false)
  const [passwordBusy,setPasswordBusy]=useState(false)
  const [newPassword,setNewPassword]=useState('')
  const [confirmPassword,setConfirmPassword]=useState('')
  const [passwordNotice,setPasswordNotice]=useState('')
  const [passwordError,setPasswordError]=useState('')
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const navigate=useNavigate()
  usePageMeta({title:'Profile Settings — Toolify',description:'Manage your Toolify account and profile.',path:'/profile',indexable:false})
  useEffect(()=>{
    if(!session)return
    let active=true
    api.profile.get().then(profile=>{if(active){setForm(profile);setSavedForm(profile)}}).catch(()=>{if(active)setError('Could not load your profile.')}).finally(()=>{if(active)setProfileLoading(false)})
    return()=>{active=false}
  },[session?.user?.id])
  useEffect(()=>{let active=true;if(!session)return()=>{active=false};api.profile.likes().then(items=>{if(active)setProfileLikes(items)}).catch(()=>{});return()=>{active=false}},[session?.user?.id])
  useEffect(()=>{if(!editing)return;const frame=requestAnimationFrame(()=>document.querySelector('.profile-edit-form input:not([type="file"])')?.focus());const close=event=>{if(event.key==='Escape'){setForm(savedForm);setEditing(false)}};window.addEventListener('keydown',close);return()=>{cancelAnimationFrame(frame);window.removeEventListener('keydown',close)}},[editing,savedForm])

  async function save(event){
    event.preventDefault();setBusy(true);setError('');setNotice('')
    try{const profile=await api.profile.update(form);setForm(profile);setSavedForm(profile);setEditing(false);setNotice('Profile changes saved.');toast.success('Profile updated')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not save profile changes.');toast.error(requestError.response?.data?.error||'Could not save profile changes.')}
    finally{setBusy(false)}
  }
  async function changePassword(event){
    event.preventDefault();setPasswordNotice('');setPasswordError('')
    if(newPassword!==confirmPassword){setPasswordError('The passwords do not match.');return}
    setPasswordBusy(true)
    try{await api.auth.updatePassword({current_password:currentPassword,password:newPassword});setCurrentPassword('');setNewPassword('');setConfirmPassword('');setPasswordOpen(false);setPasswordNotice('Password updated successfully.');toast.success('Password updated')}
    catch(requestError){setPasswordError(requestError.response?.data?.error||'Could not update your password.');toast.error(requestError.response?.data?.error||'Could not update your password.')}
    finally{setPasswordBusy(false)}
  }
  if(!session)return <div className="page-wrap"><PageMeta title="Profile Settings — Toolify" description="Manage your Toolify account and profile." path="/profile" indexable={false}/><div className="info-card"><h1>Sign in to manage your profile</h1><Link className="button button-primary" to="/login">Sign in</Link></div></div>
  if(profileLoading)return <div className="page-wrap account-page"><BrandedLoader label="Loading your profile"/></div>

  async function uploadAvatar(file){
    if(!file)return
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){setError('Choose a JPG, PNG, or WebP image up to 5 MB.');return}
    setBusy(true);setError('')
    try{const profile=await api.profile.uploadAvatar(file);setForm(profile);setSavedForm(profile);onProfileChange?.({user:{...session.user,avatar_url:profile.avatar_url}});setNotice('Profile photo updated.')}
    catch(requestError){setError(requestError.response?.data?.error||'Image upload failed.')}
    finally{setBusy(false)}
  }
  return <div className="page-wrap account-page"><PageMeta title="Profile Settings — Toolify" description="Manage your Toolify account and profile." path="/profile" indexable={false}/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>Profile settings</div><section className="admin-panel profile-settings"><button className="icon-button profile-close" aria-label="Close profile settings" title="Close" onClick={()=>navigate('/')}><X size={18}/></button><div className="admin-panel-head"><div><div className="section-kicker">YOUR ACCOUNT</div><h2>Profile settings</h2><p>{session.user.email}</p></div><div className="profile-settings-actions"><Link className="button button-outline button-small" to={"/u/"+form.username}><Eye size={15}/> View profile</Link><button className="button button-outline button-small" type="button" onClick={()=>setEditing(true)} hidden={editing}>Edit profile</button><button className="icon-button" type="button" title="Account settings" aria-label="Account settings" onClick={()=>setPasswordOpen(true)}><Settings size={17}/></button></div></div><form className="admin-form profile-edit-form" role={editing?"dialog":undefined} aria-modal={editing||undefined} aria-label="Edit your public profile" onSubmit={save}><fieldset className="profile-fields" disabled={!editing}><label className="field-label">Display name<input className="text-input" maxLength={80} value={form.display_name} onChange={event=>setForm({...form,display_name:event.target.value})}/></label><label className="field-label">Username<input className="text-input" required minLength={3} maxLength={30} pattern="[A-Za-z0-9_]+" value={form.username} onChange={event=>setForm({...form,username:event.target.value.toLowerCase()})}/><small>Public profile: <Link to={"/u/"+form.username}>{window.location.host}/u/{form.username||"username"}</Link><button type="button" className="profile-copy-link" onClick={()=>copyToClipboard(window.location.origin+"/u/"+form.username,"Profile link copied")}>Copy profile link</button></small></label><label className="field-label">Profile photo <span className="upload-control"><ImageIcon size={17}/><span>Choose image</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>uploadAvatar(event.target.files?.[0])}/></span>{form.avatar_url&&<img className="profile-preview" src={form.avatar_url} alt="Profile preview"/>}</label><div className="profile-social-fields"><h3>Social links</h3><p>Share the public profiles you want people to find.</p>{[['website','Website'],['instagram','Instagram'],['facebook','Facebook'],['x','X'],['linkedin','LinkedIn'],['github','GitHub'],['youtube','YouTube']].map(([key,label])=><label className="field-label" key={key}>{label}<input className="text-input" type="url" maxLength={300} placeholder="https://" value={form.social_links?.[key]||""} onChange={event=>setForm({...form,social_links:{...form.social_links,[key]:event.target.value}})}/></label>)}</div><label className="field-label">Bio<textarea className="text-input" rows="4" maxLength={500} value={form.bio} onChange={event=>setForm({...form,bio:event.target.value})}/></label>{error&&<div className="alert alert-error">{error}</div>}{notice&&<div className="alert alert-success">{notice}</div>}<button className="button button-outline" type="button" onClick={()=>{setForm(savedForm);setEditing(false)}} hidden={!editing}>Cancel</button><button className="button button-primary" disabled={busy||!editing} hidden={!editing}>{busy?'Saving…':'Save changes'}</button></fieldset></form><DriveSettings/><section className="profile-likes-panel"><div><h3><Heart size={17}/> Profile likes</h3><p>People who liked your public profile.</p></div>{profileLikes.length?<div className="profile-likers">{profileLikes.map(person=><Link className="profile-liker" to={"/u/"+person.username} key={person.username}><ProfileAvatar user={person} size={38}/><span><b>{person.display_name||person.username}</b><small>@{person.username}</small></span></Link>)}</div>:<p className="profile-likes-empty">No profile likes yet.</p>}</section><form className="admin-form password-settings password-dialog" onSubmit={changePassword} hidden={!passwordOpen} role="dialog" aria-modal="true" aria-label="Change password"><div><h3>Change password</h3><p>Enter your current password to continue. Use account recovery if you forgot it.</p></div><label className="field-label">Current password<input className="text-input" type="password" autoComplete="current-password" required value={currentPassword} onChange={event=>setCurrentPassword(event.target.value)}/></label><label className="field-label">New password<input className="text-input" type="password" minLength={8} maxLength={72} autoComplete="new-password" required value={newPassword} onChange={event=>setNewPassword(event.target.value)}/></label><label className="field-label">Confirm new password<input className="text-input" type="password" minLength={8} maxLength={72} autoComplete="new-password" required value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)}/></label>{passwordError&&<div className="alert alert-error">{passwordError}</div>}{passwordNotice&&<div className="alert alert-success">{passwordNotice}</div>}<div className="password-actions"><button className="button button-outline" type="button" onClick={()=>setPasswordOpen(false)}>Cancel</button><Link className="text-link" to="/forgot-password">Forgot current password?</Link><button className="button button-primary" disabled={passwordBusy}>{passwordBusy?'Updating password':'Update password'}</button></div></form><div className="profile-section-end"><span>Manage your account securely</span><button className="profile-logout" onClick={onSignOut}><LogOut size={15}/> Sign out</button></div></section></div>
}
function RichBlogEditor({value,onChange,onImage}){
 const {prompt}=useBrandedDialog()
 const editor=useRef(null)
 const savedRange=useRef(null)
 const [selectedImageIndex,setSelectedImageIndex]=useState(-1)
 const [imageSize,setImageSize]=useState(75)
 const [imageAlt,setImageAlt]=useState('')
 const [imageAlign,setImageAlign]=useState('center')
 useEffect(()=>{if(editor.current&&safeBlogHtml(editor.current.innerHTML||'')!==(value||'')){editor.current.innerHTML=safeBlogHtml(value||'');setSelectedImageIndex(-1)}if(editor.current)editor.current.querySelectorAll('img').forEach(image=>{image.draggable=true})},[value])
 function commit(){
   if(!editor.current)return
   editor.current.querySelectorAll('img').forEach(image=>{image.draggable=true})
   onChange(safeBlogHtml(editor.current.innerHTML))
 }
 function preserveSelection(){
   const selection=window.getSelection()
   if(selection?.rangeCount&&editor.current?.contains(selection.anchorNode))savedRange.current=selection.getRangeAt(0).cloneRange()
 }
 function restoreSelection(){
   editor.current?.focus()
   if(savedRange.current){const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(savedRange.current);savedRange.current=null}
 }
 function command(cmd,arg){restoreSelection();editor.current?.focus();if(cmd==='foreColor'||cmd==='hiliteColor')document.execCommand('styleWithCSS',false,true);document.execCommand(cmd,false,arg);commit()}
 async function addLink(){
   const url=await prompt('Add a link','','Enter a secure https:// address.')
   if(!url)return
   command('createLink',url)
   const selection=window.getSelection()
   const anchor=selection?.anchorNode?.parentElement?.closest('a')
   if(anchor){anchor.target='_blank';anchor.rel='noopener noreferrer';commit()}
 }
 function handleImage(file){
   if(!file)return
   onImage(file,url=>{
     restoreSelection()
     document.execCommand('insertHTML',false,`<p><img src="${url}" alt="Article image" draggable="true" /></p><p><br></p>`)
     const images=editor.current?.querySelectorAll('img')||[]
     setSelectedImageIndex(images.length-1)
     commit()
   })
 }
 function insertDroppedImage(event){
   const file=Array.from(event.dataTransfer?.files||[]).find(item=>item.type.startsWith('image/'))
   if(!file)return
   event.preventDefault()
   const range=document.caretRangeFromPoint?.(event.clientX,event.clientY)
   if(range){const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range)}
   preserveSelection()
   handleImage(file)
 }
 function resizeSelectedImage(percent){
   const images=editor.current?.querySelectorAll('img')||[]
   const selected=images[selectedImageIndex]
   if(!selected||!editor.current)return
   selected.style.width=`${Math.round(percent*100)}%`
   selected.style.maxWidth='100%'
   selected.style.height='auto'
   setImageSize(Math.round(percent*100))
   commit()
 }
 function selectImage(event){
   const images=Array.from(editor.current?.querySelectorAll('img')||[])
   const index=event.target.tagName==='IMG'?images.indexOf(event.target):-1
   setSelectedImageIndex(index)
   setImageAlt(index>=0?images[index].alt||'':'')
   setImageAlign(index>=0?images[index].getAttribute('align')||'center':'center')
   if(index>=0){const styleSize=images[index].style.width;setImageSize(styleSize.endsWith('%')?Number.parseInt(styleSize,10):Math.round(images[index].getBoundingClientRect().width/(editor.current.clientWidth||720)*100))}
   images.forEach((image,imageIndex)=>image.classList.toggle('editor-image-selected',imageIndex===index))
 }
 function applyImageProperties(){
   const image=editor.current?.querySelectorAll('img')[selectedImageIndex]
   if(!image)return
   image.alt=imageAlt.trim()
   commit()
 }
 function alignImage(alignment){
   const image=editor.current?.querySelectorAll('img')[selectedImageIndex]
   if(!image)return
   image.setAttribute('align',alignment)
   setImageAlign(alignment)
   commit()
 }
 return <div className="rich-editor">
   <div className="rich-toolbar" role="toolbar" aria-label="Article formatting">
     <button type="button" title="Bold" aria-label="Bold" onMouseDown={event=>event.preventDefault()} onClick={()=>command('bold')}><Bold size={16}/></button>
     <button type="button" title="Italic" aria-label="Italic" onMouseDown={event=>event.preventDefault()} onClick={()=>command('italic')}><Italic size={16}/></button>
     <button type="button" title="Underline" aria-label="Underline" onMouseDown={event=>event.preventDefault()} onClick={()=>command('underline')}><u>U</u></button>
     <button type="button" title="Heading" aria-label="Heading" onMouseDown={event=>event.preventDefault()} onClick={()=>command('formatBlock','h2')}><Heading2 size={17}/></button>
     <button type="button" title="Subheading" aria-label="Subheading" onMouseDown={event=>event.preventDefault()} onClick={()=>command('formatBlock','h3')}><Heading3 size={17}/></button>
     <button type="button" title="Paragraph" aria-label="Paragraph" onMouseDown={event=>event.preventDefault()} onClick={()=>command('formatBlock','p')}><AlignLeft size={16}/></button>
     <button type="button" title="Bulleted list" aria-label="Bulleted list" onMouseDown={event=>event.preventDefault()} onClick={()=>command('insertUnorderedList')}><List size={17}/></button>
     <button type="button" title="Numbered list" aria-label="Numbered list" onMouseDown={event=>event.preventDefault()} onClick={()=>command('insertOrderedList')}><ListOrdered size={17}/></button>
     <button type="button" title="Quote" aria-label="Quote" onMouseDown={event=>event.preventDefault()} onClick={()=>command('formatBlock','blockquote')}><Quote size={16}/></button>
     <button type="button" title="Add link (opens in a new tab)" aria-label="Add link" onMouseDown={event=>event.preventDefault()} onClick={addLink}><Link2 size={16}/></button>
     <label className="editor-color-control" title="Text color"><b>A</b><input type="color" aria-label="Text color" onMouseDown={preserveSelection} onChange={event=>command('foreColor',event.target.value)}/></label>
     <label className="editor-color-control highlight-color" title="Text background color"><Highlighter size={16}/><input type="color" aria-label="Text background color" onMouseDown={preserveSelection} onChange={event=>command('hiliteColor',event.target.value)}/></label>
     <button type="button" title="Remove formatting" aria-label="Remove formatting" onMouseDown={event=>event.preventDefault()} onClick={()=>command('removeFormat')}><RemoveFormatting size={16}/></button>
     <label className="editor-image-upload" title="Upload or drop an image" onMouseDown={preserveSelection}><ImageIcon size={16}/><span>Image</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>{handleImage(event.target.files?.[0]);event.target.value=''}}/></label>
   </div>
   <div className="editor-image-tools"><b>Image properties</b><span>{selectedImageIndex>=0?'Set width and alt text':'Select an image in the article'}</span><input className="editor-image-size" type="range" min="25" max="100" step="5" value={imageSize} aria-label="Selected image width" disabled={selectedImageIndex<0} onMouseDown={event=>event.preventDefault()} onChange={event=>resizeSelectedImage(Number(event.target.value)/100)}/><output>{imageSize}%</output><input className="editor-image-alt" value={imageAlt} aria-label="Image alternative text" placeholder="Image description" disabled={selectedImageIndex<0} onChange={event=>setImageAlt(event.target.value)} onBlur={applyImageProperties}/><select aria-label="Image alignment" value={imageAlign} disabled={selectedImageIndex<0} onChange={event=>alignImage(event.target.value)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
   <div ref={editor} className="rich-editor-area" contentEditable suppressContentEditableWarning onInput={commit} onClick={selectImage} onDragStart={event=>{if(event.target.tagName==='IMG'){event.dataTransfer.effectAllowed='move';selectImage(event)}}} onDragOver={event=>{if(Array.from(event.dataTransfer?.types||[]).includes('Files'))event.preventDefault()}} onDrop={insertDroppedImage} data-placeholder="Write your article. Use headings to make it easy to scan. Drag images into the editor or use Image."/>
 </div>
}

function safeBlogHtml(html){return typeof window==='undefined'?(html||''):DOMPurify.sanitize(html||'')}

function dateTimeLocalValue(value){
  const date=value?new Date(value):new Date()
  if(!Number.isFinite(date.getTime()))return ''
  const pad=part=>String(part).padStart(2,'0')
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function adScheduleStatus(ad){
  const now=Date.now()
  if(new Date(ad.starts_at).getTime()>now)return 'Scheduled'
  if(new Date(ad.ends_at).getTime()<=now)return 'Ended'
  return 'Live'
}

function AdminAdsPanel({ads,onChange}){
  const {confirm}=useBrandedDialog()
  const emptyForm=()=>({title:'',description:'',image_url:'',image_path:'',affiliate_url:'',starts_at:dateTimeLocalValue(Date.now()+5*60_000),ends_at:dateTimeLocalValue(Date.now()+24*60*60_000)})
  const [form,setForm]=useState(emptyForm)
  const [editing,setEditing]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  function startEdit(ad){
    setEditing(ad?.id||'')
    setForm(ad?{title:ad.title,description:ad.description||'',image_url:ad.image_url,image_path:ad.image_path,affiliate_url:ad.affiliate_url,starts_at:dateTimeLocalValue(ad.starts_at),ends_at:dateTimeLocalValue(ad.ends_at)}:emptyForm())
    setError('');setNotice('')
  }
  async function uploadImage(file){
    if(!file)return
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){setError('Choose a JPG, PNG, or WebP image up to 8 MB.');return}
    setBusy(true);setError('');setNotice('')
    try{const image=await api.admin.uploadAdImage(file);setForm(current=>({...current,image_url:image.image_url,image_path:image.image_path}));setNotice('Ad image uploaded.')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not upload the ad image.')}
    finally{setBusy(false)}
  }
  async function save(event){
    event.preventDefault();setBusy(true);setError('');setNotice('')
    try{
      const payload={...form,starts_at:new Date(form.starts_at).toISOString(),ends_at:new Date(form.ends_at).toISOString()}
      const saved=editing?await api.admin.updateAd(editing,payload):await api.admin.createAd(payload)
      onChange(current=>editing?current.map(ad=>ad.id===saved.id?saved:ad):[saved,...current])
      startEdit(null);setNotice(editing?'Advertisement updated.':'Advertisement scheduled.')
    }catch(requestError){setError(requestError.response?.data?.error||'Could not save this advertisement.')}
    finally{setBusy(false)}
  }
  async function remove(ad){
    if(!await confirm(`Delete the advertisement “${ad.title}”?`,'This advertisement will be removed immediately.'))return
    setBusy(true);setError('')
    try{await api.admin.deleteAd(ad.id);onChange(current=>current.filter(item=>item.id!==ad.id));if(editing===ad.id)startEdit(null);setNotice('Advertisement deleted.')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not delete this advertisement.')}
    finally{setBusy(false)}
  }
  return <div className="admin-columns admin-ad-columns">
    <section className="admin-panel"><div className="admin-panel-head"><div><h2>{editing?'Edit advertisement':'New advertisement'}</h2><p>Choose what appears on the home page and when it runs.</p></div>{editing&&<button className="icon-button" title="Create a new advertisement" onClick={()=>startEdit(null)}><Plus size={17}/></button>}</div>
      <form className="admin-form" onSubmit={save}>
        <label className="field-label">Title<input className="text-input" required maxLength={120} value={form.title} onChange={event=>setForm({...form,title:event.target.value})} placeholder="A clear, catchy headline"/></label>
        <label className="field-label">Description<textarea className="text-input" rows="3" required maxLength={500} value={form.description} onChange={event=>setForm({...form,description:event.target.value})} placeholder="A short description for visitors"/></label>
        <label className="field-label">Advertisement image <span className="upload-control"><ImageIcon size={17}/><span>{form.image_url?'Replace image':'Upload image'}</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>{uploadImage(event.target.files?.[0]);event.target.value=''}}/></span>{form.image_url&&<img className="ad-admin-preview" src={form.image_url} alt="Advertisement preview"/>}</label>
        <label className="field-label">Affiliate link<input className="text-input" type="url" required pattern="https://.*" value={form.affiliate_url} onChange={event=>setForm({...form,affiliate_url:event.target.value})} placeholder="https://example.com/offer"/><small>Must start with https://</small></label>
        <div className="ad-schedule-fields"><label className="field-label">Starts<input className="text-input" type="datetime-local" required value={form.starts_at} onChange={event=>setForm({...form,starts_at:event.target.value})}/></label><label className="field-label">Ends<input className="text-input" type="datetime-local" required value={form.ends_at} onChange={event=>setForm({...form,ends_at:event.target.value})}/></label></div>
        {error&&<div className="alert alert-error" role="alert">{error}</div>}{notice&&<div className="alert alert-success" role="status">{notice}</div>}
        <button className="button button-primary" disabled={busy||!form.image_url||!form.image_path}>{busy?<LoaderCircle className="spin"/>:<CalendarDays size={16}/>} {editing?'Save advertisement':'Schedule advertisement'}</button>
      </form>
    </section>
    <section className="admin-panel"><div className="admin-panel-head"><div><h2>Campaigns</h2><p>{ads.length} total · ads show only during their scheduled period</p></div></div>
      {ads.length?ads.map(ad=><article className="admin-ad-row" key={ad.id}><img src={ad.image_url} alt=""/><div className="admin-ad-copy"><b>{ad.title}</b><small>{adScheduleStatus(ad)} · {new Date(ad.starts_at).toLocaleString()} – {new Date(ad.ends_at).toLocaleString()}</small><span>{ad.affiliate_url}</span></div><button className="icon-button" title="Edit advertisement" onClick={()=>startEdit(ad)}><Pencil size={15}/></button><button className="icon-button danger" title="Delete advertisement" onClick={()=>remove(ad)} disabled={busy}><Trash2 size={15}/></button></article>):<div className="empty-state"><ImageIcon/><p>No ads yet. Create a campaign to feature it on the home page.</p></div>}
    </section>
  </div>
}

function AdminDashboard({session}){
  const {confirm}=useBrandedDialog()
  usePageMeta({title:'Administration — Toolify',description:'Manage Toolify accounts and published content.',path:'/admin',indexable:false})
  const [authorized,setAuthorized]=useState(false);const [loading,setLoading]=useState(true);const [tab,setTab]=useState('posts');const [users,setUsers]=useState([]);const [posts,setPosts]=useState([]);const [comments,setComments]=useState([]);const [ads,setAds]=useState([]);const [error,setError]=useState('');const [notice,setNotice]=useState('');const [saving,setSaving]=useState(false);const [editing,setEditing]=useState(null);const [form,setForm]=useState({title:'',slug:'',excerpt:'',content:'',thumbnail_url:'',tags:'',status:'draft'});const [editingUser,setEditingUser]=useState(null);const [userForm,setUserForm]=useState({display_name:'',bio:''});const [userSaving,setUserSaving]=useState(false)
  async function load(){
    if(!session){setLoading(false);return}
    try{
      const result=await api.admin.load()
      setAuthorized(true);setUsers(result.users||[]);setPosts(result.posts||[]);setComments(result.comments||[]);setAds(result.ads||[])
    }catch(requestError){
      setAuthorized(false)
      if(requestError.response?.status!==403)setError(requestError.response?.data?.error||'Could not load admin data.')
    }finally{setLoading(false)}
  }
  useEffect(()=>{load()},[session?.user?.id])
  function startEdit(post){setEditing(post?.id||null);setForm(post?{title:post.title,slug:post.slug,excerpt:post.excerpt||'',content:post.content,thumbnail_url:post.thumbnail_url||'',tags:(post.tags||[]).join(', '),status:post.status}:{title:'',slug:'',excerpt:'',content:'',thumbnail_url:'',tags:'',status:'draft'});setNotice('');setError('')}
  async function savePost(event){
    event.preventDefault();setSaving(true);setError('');setNotice('')
    const payload={...form,tags:form.tags.split(',').map(tag=>tag.trim()).filter(Boolean),thumbnail_url:form.thumbnail_url||'',slug:form.slug.trim().toLowerCase()}
    try{
      if(editing)await api.admin.updatePost(editing,payload)
      else await api.admin.createPost(payload)
      startEdit(null);setNotice('Post saved.');await load()
    }catch(requestError){setError(requestError.response?.data?.error||'Could not save the post. Check the title, slug, and content.')}
    finally{setSaving(false)}
  }
  async function uploadBlogImage(file){
    if(!file)return
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){setError('Choose a JPG, PNG, or WebP image up to 8 MB.');return}
    setSaving(true);setError('')
    try{const url=await api.admin.uploadImage(file);setForm(current=>({...current,thumbnail_url:url}));setNotice('Thumbnail uploaded. Save the post to keep it.')}
    catch(requestError){setError(requestError.response?.data?.error||'Image upload failed.')}
    finally{setSaving(false)}
  }  async function uploadInlineBlogImage(file,insert){
    if(!file)return
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){setError('Choose a JPG, PNG, or WebP image up to 8 MB.');return}
    try{insert(await api.admin.uploadImage(file))}
    catch(requestError){setError(requestError.response?.data?.error||'Image upload failed.')}
  }  async function deletePost(id){
    if(!await confirm('Delete this blog post permanently?','This action cannot be undone.'))return
    try{await api.admin.deletePost(id);setPosts(current=>current.filter(post=>post.id!==id));setNotice('Post deleted.')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not delete this post.')}
  }  function startEditUser(user){
    setEditingUser(user.id);setUserForm({display_name:user.display_name||'',bio:user.bio||''});setError('');setNotice('')
  }  async function saveUser(event){
    event.preventDefault();if(!editingUser)return
    setUserSaving(true);setError('');setNotice('')
    try{const updated=await api.admin.updateUser(editingUser,userForm);setUsers(current=>current.map(item=>item.id===updated.id?updated:item));setEditingUser(null);setNotice('Account profile updated.')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not update this account profile.')}
    finally{setUserSaving(false)}
  }  async function deleteUser(user){
    if(user.id===session.user.id)return setError('You cannot delete the account you are currently using.')
    if(!await confirm(`Permanently delete ${user.email||'this account'} and its saved files?`,'This action cannot be undone.'))return
    setError('');setNotice('')
    try{await api.admin.deleteUser(user.id);setUsers(current=>current.filter(item=>item.id!==user.id));setComments(current=>current.filter(item=>item.user_id!==user.id));if(editingUser===user.id)setEditingUser(null);setNotice('Account and saved files deleted.')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not delete this account.')}
  }  async function moderateComment(comment,approved){
    try{await api.admin.moderateComment(comment.id,approved);setComments(current=>current.map(item=>item.id===comment.id?{...item,approved}:item))}
    catch(requestError){setError(requestError.response?.data?.error||'Could not update comment moderation.')}
  }  if(loading)return <div className="page-wrap"><BrandedLoader label="Loading administration"/></div>
  if(!authorized)return <div className="page-wrap admin-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>Administration</div><div className="info-card"><div className="section-kicker">RESTRICTED AREA</div><h1>Admin access required</h1><p>Sign in with an administrator account to manage users and posts.</p><Link className="button button-primary" to="/login">Sign in <ArrowRight size={16}/></Link></div></div>
  return <div className="page-wrap admin-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>Administration</div><div className="admin-heading"><div><div className="section-kicker">TOOLIFY CONTROL ROOM</div><h1>Administration</h1><p>Manage account roles and published content.</p></div><span className="admin-count"><Users size={17}/>{users.length} accounts</span></div><div className="admin-overview" aria-label="Content overview"><div><span><BookOpen size={17}/></span><small>Published posts</small><b>{posts.filter(post=>post.status==='published').length}</b></div><div><span><MessageCircle size={17}/></span><small>Pending comments</small><b>{comments.filter(comment=>!comment.approved).length}</b></div><div><span><Users size={17}/></span><small>Total accounts</small><b>{users.length}</b></div></div><div className="admin-tabs"><button className={tab==='posts'?'active':''} onClick={()=>setTab('posts')}><BookOpen size={16}/> Blog posts</button><button className={tab==='ads'?'active':''} onClick={()=>setTab('ads')}><ImageIcon size={16}/> Advertisements</button><button className={tab==='comments'?'active':''} onClick={()=>setTab('comments')}><MessageCircle size={16}/> Comments</button><button className={tab==='users'?'active':''} onClick={()=>setTab('users')}><Users size={16}/> Users</button></div>{error&&<div className="alert alert-error">{error}</div>}{notice&&<div className="alert alert-success">{notice}</div>}
  {tab==='ads'?<AdminAdsPanel ads={ads} onChange={setAds}/>:tab==='posts'?<div className="admin-columns"><section className="admin-panel"><div className="admin-panel-head"><div><h2>{editing?'Edit post':'New post'}</h2><p>Public posts use the custom slug as their URL.</p></div>{editing&&<button className="icon-button" title="Create a new post" onClick={()=>startEdit(null)}><Plus size={17}/></button>}</div><form className="admin-form" onSubmit={savePost}><label className="field-label">Title<input className="text-input" required maxLength={160} value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/></label><label className="field-label">Custom URL slug<input className="text-input" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={120} value={form.slug} onChange={e=>setForm({...form,slug:e.target.value.toLowerCase().replace(/[^a-z0-9-]/g,'')})} placeholder="my-first-post"/><small>{(import.meta.env.VITE_SITE_URL||window.location.origin)+'/blog/'+(form.slug||'your-slug')}</small></label><label className="field-label">Short summary<textarea className="text-input" rows="2" maxLength={300} value={form.excerpt} onChange={e=>setForm({...form,excerpt:e.target.value})}/></label><div className="field-label">Article content<RichBlogEditor value={form.content} onChange={content=>setForm({...form,content})} onImage={uploadInlineBlogImage}/></div><label className="field-label">Post thumbnail <span className="upload-control"><ImageIcon size={17}/><span>Upload thumbnail</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>uploadBlogImage(e.target.files?.[0])}/></span>{form.thumbnail_url&&<img className="blog-thumb-preview" src={form.thumbnail_url} alt="Thumbnail preview"/>}</label><label className="field-label">Tags, comma separated<input className="text-input" value={form.tags} onChange={e=>setForm({...form,tags:e.target.value})} placeholder="guides, pdf"/></label><label className="field-label">Visibility<select className="text-input" value={form.status} onChange={e=>setForm({...form,status:e.target.value})}><option value="draft">Draft</option><option value="published">Published</option></select></label><button className="button button-primary" disabled={saving}>{saving?<LoaderCircle className="spin"/>:<Check size={16}/>} {editing?'Save changes':'Save post'}</button></form></section><section className="admin-panel"><div className="admin-panel-head"><div><h2>Posts</h2><p>{posts.length} total</p></div></div>{posts.length?posts.map(p=><div className="admin-row" key={p.id}><span className={`status-dot ${p.status}`}/><span className="admin-row-copy"><b>{p.title}</b><small>/blog/{p.slug} · {p.status}</small></span>{p.status==='published'&&<Link className="icon-button" title="View post" to={`/blog/${p.slug}`}><ArrowRight size={16}/></Link>}<button className="icon-button" title="Edit post" onClick={()=>startEdit(p)}><Pencil size={15}/></button><button className="icon-button danger" title="Delete post" onClick={()=>deletePost(p.id)}><Trash2 size={15}/></button></div>):<div className="empty-state"><BookOpen/><p>No posts have been created.</p></div>}</section></div>:tab==='comments'?<section className="admin-panel user-panel"><div className="admin-panel-head"><div><h2>Comment moderation</h2><p>Review reader comments before publication.</p></div></div>{comments.length?comments.map(c=><article className="admin-comment-card" key={c.id}><div className="admin-comment-author"><ProfileAvatar user={{display_name:c.author_name,avatar_url:c.avatar_url}} size={34}/><div><b>{c.author_name||'Reader'}</b><small>On {posts.find(p=>p.id===c.post_id)?.title||'a post'}</small></div><span className={c.approved?'status-dot published':'status-dot'} title={c.approved?'Published':'Pending review'}/><button className="icon-button" onClick={()=>moderateComment(c,!c.approved)} title={c.approved?'Hide comment':'Approve comment'}>{c.approved?<X size={16}/>:<Check size={16}/>}</button><button className="icon-button danger" onClick={()=>api.admin.deleteComment(c.id).then(()=>setComments(current=>current.filter(item=>item.id!==c.id))).catch(()=>setError('Could not delete comment.'))} title="Delete comment"><Trash2 size={15}/></button></div><p className="admin-comment-body">{c.body}</p></article>):<div className="empty-state"><MessageCircle/><p>No comments yet.</p></div>}</section>:<section className="admin-panel user-panel"><div className="admin-panel-head"><div><h2>Accounts</h2><p>Edit profile details or remove an account. Roles are read-only here.</p></div></div>{users.map(user=><article className="admin-user-card" key={user.id}><div className="admin-user-row"><ProfileAvatar user={user} size={42}/><div className="admin-user-details"><b>{user.display_name||user.email||'Toolify user'}</b><small>{user.email||'Email unavailable'} · Joined {new Date(user.created_at).toLocaleDateString()}</small><span className="role-badge">{user.role}</span></div><div className="admin-user-actions"><button className="icon-button" title="Edit profile" aria-label={`Edit ${user.email}`} onClick={()=>startEditUser(user)}><Pencil size={15}/></button><button className="icon-button danger" title="Delete account" aria-label={`Delete ${user.email}`} onClick={()=>deleteUser(user)} disabled={user.id===session.user.id}><Trash2 size={15}/></button></div></div>{editingUser===user.id&&<form className="admin-user-edit" onSubmit={saveUser}><label className="field-label">Display name<input className="text-input" maxLength={80} value={userForm.display_name} onChange={event=>setUserForm({...userForm,display_name:event.target.value})}/></label><label className="field-label">Bio<textarea className="text-input" rows="3" maxLength={500} value={userForm.bio} onChange={event=>setUserForm({...userForm,bio:event.target.value})}/></label><div className="admin-user-edit-actions"><button className="button button-outline" type="button" onClick={()=>setEditingUser(null)}>Cancel</button><button className="button button-primary" disabled={userSaving}>{userSaving?'Saving…':'Save profile'}</button></div></form>}</article>)}</section>}</div>
}

function Dashboard({session,socket}) {
  const {prompt,confirm}=useBrandedDialog()
  const [jobs,setJobs]=useState([])
  const [shareUrls,setShareUrls]=useState({})
  const [shareBusy,setShareBusy]=useState({})
  const [storageUsedBytes,setStorageUsedBytes]=useState(0)
  const [storageLimitBytes,setStorageLimitBytes]=useState(100*1024*1024)
  const [storageAnalytics,setStorageAnalytics]=useState(null)
  const [driveConnection,setDriveConnection]=useState(null)
  const [page,setPage]=useState(1)
  const [pagination,setPagination]=useState({page:1,pages:1,total:0})
  const [search,setSearch]=useState('')
  const [provider,setProvider]=useState('')
  const [sort,setSort]=useState('created_at')
  const [renaming,setRenaming]=useState('')
  const [opening,setOpening]=useState('')
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  usePageMeta({title:'My Saved PDF Files — Toolify',description:'Manage and download your recently saved PDF files.',path:'/dashboard',indexable:false})

  useEffect(()=>{
    let active=true
    if(!session){setLoading(false);return()=>{active=false}}
    setLoading(true)
    const timer=window.setTimeout(()=>api.jobs.list({page,limit:50,q:search,provider,sort,direction:'desc'}).then(result=>{if(active){setJobs(result.jobs||[]);setStorageUsedBytes(result.storage_used_bytes||0);setStorageLimitBytes(result.storage_limit_bytes||100*1024*1024);setStorageAnalytics(result.storage||null);setDriveConnection(result.drive_connection||null);setPagination(result.pagination||{page:1,pages:1,total:0})}}).catch(requestError=>{
      if(active)setError(requestError.response?.data?.error||'Could not load your recent files.')
    }).finally(()=>{if(active)setLoading(false)}),search?250:0)
    return()=>{active=false;window.clearTimeout(timer)}
  },[session?.user?.id,page,search,provider,sort])

  useEffect(()=>{
    if(!socket)return
    const update=({token,click_count})=>setJobs(current=>current.map(job=>job.share?.token===token?{...job,share:{...job.share,click_count}}:job))
    socket.on('share:click',update)
    return()=>socket.off('share:click',update)
  },[socket])

  async function download(job){
    setError('');setOpening(job.id)
    try{await api.jobs.download(job)}
    catch(requestError){setError(requestError.response?.data?.error||'Could not download this saved file.')}
    finally{setOpening('')}
  }
  async function rename(job){const name=await prompt('Rename file',job.output_name,'Choose a new name for this saved file.');if(!name||name.trim()===job.output_name)return;setRenaming(job.id);setError('');try{const updated=await api.jobs.rename(job.id,name.trim());setJobs(current=>current.map(item=>item.id===job.id?{...item,...updated}:item));toast.success('File renamed')}catch(requestError){setError(requestError.response?.data?.error||'Could not rename this file.')}finally{setRenaming('')}}
  async function createShare(job){
    setError('');setShareBusy(current=>({...current,[job.id]:true}))
    try{const result=await api.jobs.createShare(job.id);setShareUrls(current=>({...current,[job.id]:result.url}));setJobs(current=>current.map(item=>item.id===job.id?{...item,share:result}:item));await copyToClipboard(result.url,'Share link copied')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not create a share link.');toast.error(requestError.response?.data?.error||'Could not create a share link.')}
    finally{setShareBusy(current=>({...current,[job.id]:false}))}
  }
  async function deleteShare(job){
    if(!await confirm('Remove this public share link?','Anyone using the link will lose access.'))return
    setShareBusy(current=>({...current,[job.id]:true}))
    try{await api.jobs.deleteShare(job.id);setShareUrls(current=>{const next={...current};delete next[job.id];return next});setJobs(current=>current.map(item=>item.id===job.id?{...item,share:null}:item));toast.success('Share link removed')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not remove this share link.')}
    finally{setShareBusy(current=>({...current,[job.id]:false}))}
  }
  async function remove(job){
    if(!await confirm('Delete this saved file?',`“${job.output_name}” and its share link will be permanently removed.`))return
    setError('')
    try{await api.jobs.remove(job.id);setJobs(current=>current.filter(item=>item.id!==job.id));if(job.storage_provider!=='google_drive')setStorageUsedBytes(current=>Math.max(0,current-Number(job.output_bytes||0)));setStorageAnalytics(current=>current?({...current,local_used_bytes:Math.max(0,Number(current.local_used_bytes||0)-(job.storage_provider==='google_drive'?0:Number(job.output_bytes||0))),local_file_count:Math.max(0,Number(current.local_file_count||0)-(job.storage_provider==='google_drive'?0:1)),google_drive_file_count:Math.max(0,Number(current.google_drive_file_count||0)-(job.storage_provider==='google_drive'?1:0)),combined_file_count:Math.max(0,Number(current.combined_file_count||0)-1),combined_managed_bytes:Math.max(0,Number(current.combined_managed_bytes||0)-Number(job.output_bytes||0))}):current);toast.success('Saved file deleted')}
    catch(requestError){setError(requestError.response?.data?.error||'Could not delete this saved file.');toast.error(requestError.response?.data?.error||'Could not delete this saved file.')}
  }
  if(!session)return <div className="page-wrap account-page"><PageMeta title="My Saved PDF Files — Toolify" description="Manage and download your recently saved PDF files." path="/dashboard" indexable={false}/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>My files</div><div className="account-hero"><span className="tool-icon violet"><LockKeyhole/></span><div className="section-kicker">OPTIONAL ACCOUNT</div><h1>Keep your recent work close.</h1><p>Sign in to save finished files privately and see recent jobs.</p><Link className="button button-primary" to="/login">Sign in <ArrowRight size={16}/></Link></div></div>
  return <div className="page-wrap account-page"><PageMeta title="My Saved PDF Files — Toolify" description="Manage and download your recently saved PDF files." path="/dashboard" indexable={false}/><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>My files</div><div className="account-heading"><div style={{alignItems:'center',display:'flex',gap:16}}><ProfileAvatar user={session.user} size={56}/><div><div className="section-kicker">YOUR WORKSPACE</div><h1>Your recent files.</h1><p>{session.user.email}</p></div></div><Link className="button button-primary" to="/all-tools">Choose a tool <ArrowRight size={16}/></Link></div><div className="storage-usage"><div><b>Saved storage</b><span>{formatBytes(storageUsedBytes)} of {formatBytes(storageLimitBytes)}</span></div><div className="storage-track" role="progressbar" aria-label="Saved storage used" aria-valuemin="0" aria-valuemax={storageLimitBytes} aria-valuenow={storageUsedBytes}><span style={{width:Math.min(100,storageUsedBytes/storageLimitBytes*100)+"%"}}/></div><small>{formatBytes(Math.max(0,storageLimitBytes-storageUsedBytes))} remaining locally. Files and share links stay available until you delete them.</small></div>{storageAnalytics&&<div className="storage-summary"><span>{storageAnalytics.local_file_count||0} local files</span><span>{storageAnalytics.google_drive_file_count||0} Drive files</span><span>{formatBytes(Number(storageAnalytics.combined_managed_bytes||0))} managed total</span><span>Drive {driveConnection?`connected · ${driveConnection.google_email}`:"not connected"}</span></div>}{error&&<div className="alert alert-error">{error}</div>}<div className="jobs-card"><div className="jobs-head"><b>Saved outputs</b><span>{pagination.total||jobs.length} files</span></div><div className="file-filters"><input aria-label="Search saved files" className="text-input" placeholder="Search files" value={search} onChange={event=>{setPage(1);setSearch(event.target.value)}}/><select aria-label="Filter by storage" className="text-input" value={provider} onChange={event=>{setPage(1);setProvider(event.target.value)}}><option value="">All storage</option><option value="local">Toolify storage</option><option value="google_drive">Google Drive</option></select><select aria-label="Sort files" className="text-input" value={sort} onChange={event=>setSort(event.target.value)}><option value="created_at">Newest first</option><option value="name">Name</option><option value="size">File size</option></select><span className="page-indicator">{page} / {pagination.pages||1}</span><button type="button" className="button button-outline button-small" disabled={page<=1} onClick={()=>setPage(value=>Math.max(1,value-1))}>‹</button><button type="button" className="button button-outline button-small" disabled={page>=(pagination.pages||1)} onClick={()=>setPage(value=>Math.min(pagination.pages,value+1))}>›</button></div>{loading?<div className="empty-state"><LoaderCircle className="spin"/><p>Loading your files…</p></div>:!jobs.length&&(storageAnalytics?.combined_file_count||0)>0?<div className="empty-state"><Search/><h3>No matching files</h3><p>Try a different name or storage filter.</p></div>:!jobs.length?<div className="empty-state"><Files/><h3>Nothing saved yet</h3><p>After processing, choose “Save to my files” to keep an output here.</p><Link className="text-link" to="/all-tools">Browse available tools <ArrowRight size={15}/></Link></div>:<div>{jobs.map(job=><div className="job-row" key={job.id}><span className="file-type"><FileText size={18}/></span><span className="file-info"><b>{job.output_name}</b><small>{job.output_mime?.split('/').pop()?.toUpperCase()} | {formatBytes(Number(job.output_bytes))} | Saved {new Date(job.created_at).toLocaleDateString()} | <span className="provider-badge">{job.storage_provider==='google_drive'?'Google Drive':'Toolify storage'}</span></small></span><button className="button button-outline button-small" onClick={()=>download(job)} disabled={opening===job.id}>{opening===job.id?<LoaderCircle className="spin" size={14}/>:<ArrowDown size={14}/>} {opening===job.id?'Opening…':'Download'}</button><button className="icon-button" title="Rename file" aria-label={'Rename '+job.output_name} disabled={renaming===job.id} onClick={()=>rename(job)}><Pencil size={14}/></button><div className="job-share">{!job.share&&<button className="button button-outline button-small" onClick={()=>createShare(job)} disabled={shareBusy[job.id]}><Share2 size={14}/>{shareBusy[job.id]?"Creating...":"Create share link"}</button>}{(shareUrls[job.id]||job.share)&&<><a href={shareUrls[job.id]||window.location.origin+"/share/"+job.share.token} target="_blank" rel="noreferrer">Open share page · {job.share?.click_count||0} clicks</a><button className="text-link" onClick={()=>copyToClipboard(shareUrls[job.id]||window.location.origin+"/share/"+job.share.token,"Share link copied")}>Copy link</button><button className="text-link revoke-share-link" disabled={shareBusy[job.id]} onClick={()=>deleteShare(job)}>Remove link</button></>}</div><button className="remove-file" aria-label={'Delete '+job.output_name} title='Delete file' onClick={()=>remove(job)}><Trash2 size={16}/></button></div>)}</div>}</div><p className="account-retention"><Clock3 size={14}/> Saved files remain private. Share links stay active until you remove them or delete the file.</p></div>
}
function InfoPage({title,text}){
  const location=useLocation()
  usePageMeta({title:title+' — Toolify',description:text.slice(0,155),path:location.pathname,indexable:!['Page not found','Article not found','Tool not found'].includes(title)})
  return <div className="page-wrap info-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>{title}</div><div className="info-card"><div className="section-kicker">TOOLIFY</div><h1>{title}</h1><p>{text}</p><Link className="button button-primary" to="/all-tools">Explore available tools <ArrowRight size={16}/></Link></div></div>
}
function Footer(){return <footer className="footer"><div className="footer-main"><div className="footer-brand"><Link className="brand" to="/"><span className="brand-mark"><FileText size={20}/></span><span>toolify<span className="brand-dot">.</span></span></Link><p>Little PDF jobs, a little easier.</p><Link className="footer-explore" to="/all-tools"><Sparkles size={15}/> Find your next tool <ArrowRight size={14}/></Link></div><div className="footer-links"><div><b><LayoutGrid size={14}/> THE TOOLS</b><Link to="/all-tools">All tools</Link><Link to="/ai-pdf">AI PDF assistant</Link><Link to="/merge-pdf">Merge PDF</Link><Link to="/split-pdf">Split PDF</Link><Link to="/jpg-to-pdf">JPG to PDF</Link></div><div><b><BookOpen size={14}/> THE DETAILS</b><Link to="/blog">Journal</Link><Link to="/about">About</Link><Link to="/privacy-policy">Privacy</Link><Link to="/security">Security</Link></div></div></div><div className="footer-bottom"><span>© {new Date().getFullYear()} Toolify. Made for your everyday PDF tasks.</span><span><LockKeyhole size={13}/> Files are processed securely by the Toolify server.</span></div></footer>}
function move(list,from,to){if(to<0||to>=list.length)return list;const copy=[...list];const [item]=copy.splice(from,1);copy.splice(to,0,item);return copy}
function parsePageSelection(value,total){const pages=new Set();if(!value||!total)return pages;for(const part of value.split(',')){const match=part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);if(!match)continue;const start=Number(match[1]);const end=Number(match[2]||match[1]);if(start<1||end<start||end>total)continue;for(let page=start;page<=end;page++)pages.add(page)}return pages}
function formatBytes(bytes){if(!bytes)return '0 B';const units=['B','KB','MB','GB'];const exp=Math.min(Math.floor(Math.log(bytes)/Math.log(1024)),units.length-1);return `${(bytes/1024**exp).toFixed(exp?1:0)} ${units[exp]}`}
function formatCount(value){const count=Number(value)||0;if(count<1000)return String(count);const compact=count/1000;return `${compact<10?compact.toFixed(2).replace(/0+$/,'').replace(/\.$/,''):compact.toFixed(1).replace(/\.0$/,'')}K`}
function labelTool(slug){return tools.find(t=>t.slug===slug)?.name||slug}
