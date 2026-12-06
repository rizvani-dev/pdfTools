import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Check } from 'lucide-react'
import { api } from '../lib/api.js'

export default function NotificationsPage({ session }) {
  const [items, setItems] = useState([]), [loading, setLoading] = useState(Boolean(session)), [error, setError] = useState('')
  useEffect(() => {
    let active = true
    if (!session?.user?.id) { setLoading(false); return () => { active = false } }
    api.social.notifications().then(value => { if (active) setItems(value) }).catch(() => { if (active) setError('Notifications could not be loaded.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [session?.user?.id])
  async function markRead(item) {
    try { await api.social.markRead({ id: item.id }); setItems(current => current.map(value => value.id === item.id ? { ...value, read_at: new Date().toISOString() } : value)) }
    catch { setError('Could not update this notification.') }
  }
  async function markAllRead() {
    try { await api.social.markRead({ all: true }); setItems(current => current.map(item => ({ ...item, read_at: item.read_at || new Date().toISOString() }))) }
    catch { setError('Could not update notifications.') }
  }
  return <div className="page-wrap account-page notifications-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>Notifications</div><div className="account-heading"><div><div className="section-kicker">YOUR ACTIVITY</div><h1>Notifications</h1><p>Requests, messages, and updates from Toolify.</p></div>{session && <button className="button button-outline button-small" onClick={markAllRead} disabled={!items.some(item => !item.read_at)}><Check size={14}/> Mark all read</button>}</div>{!session ? <div className="empty-state"><Bell/><h3>Sign in to view notifications</h3><Link className="button button-primary" to="/login">Sign in</Link></div> : loading ? <div className="empty-state">Loading notifications…</div> : error ? <div className="alert alert-error">{error}</div> : <section className="notifications-history">{items.length ? items.map(item => <Link to={item.href || '/people'} className={'notification-history-row' + (!item.read_at ? ' unread' : '')} key={item.id} onClick={() => { if (!item.read_at) markRead(item) }}><span className="notification-history-icon"><Bell size={16}/></span><span><b>{item.title}</b><small>{item.body}</small><time>{new Date(item.created_at).toLocaleString()}</time></span>{!item.read_at && <i aria-label="Unread"/>}</Link>) : <div className="empty-state"><Bell/><h3>You’re all caught up</h3><p>New activity will show here.</p></div>}</section>}</div>
}
