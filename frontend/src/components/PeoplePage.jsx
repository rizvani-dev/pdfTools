import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, MessageCircle, Search, Send, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { api, getAuthSession } from '../lib/api.js'
import { ProfileAvatar } from './ProfileAvatar.jsx'

export default function PeoplePage({ session, socket }) {
  const [query, setQuery] = useState(''), [profiles, setProfiles] = useState([]), [busy, setBusy] = useState(false)
  const [conversations, setConversations] = useState([]), [chat, setChat] = useState(null), [presence, setPresence] = useState({})
  const [fileRequests, setFileRequests] = useState([]), [jobs, setJobs] = useState([]), [jobChoice, setJobChoice] = useState({})
  const [showGroup, setShowGroup] = useState(false), [groupName, setGroupName] = useState(''), [groupUsers, setGroupUsers] = useState(''), [groupBusy, setGroupBusy] = useState(false)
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
    Promise.all([api.social.conversations(), api.social.fileRequests(), api.jobs.list()]).then(([items, requests, saved]) => { if (active) { setConversations(items); setFileRequests(requests); setJobs(saved.jobs || []) } }).catch(() => {})
    return () => { active = false }
  }, [session?.user?.id])
  useEffect(() => {
    if (!socket) return
    const update = ({ user_id, online }) => setPresence(current => ({ ...current, [user_id]: online }))
    const snapshot = userIds => setPresence(Object.fromEntries(userIds.map(userId => [userId, true])))
    socket.on('presence:update', update)
    socket.on('presence:snapshot', snapshot)
    return () => { socket.off('presence:update', update); socket.off('presence:snapshot', snapshot) }
  }, [socket])
  async function openChat(profile) {
    if (!session) { toast.error('Sign in to start a chat.'); return }
    try { const id = await api.social.direct(profile.username); const rows = await api.social.conversations(); setConversations(rows); const conversation = rows.find(item => item.id === id); if (conversation?.kind === 'direct' && conversation.members?.some(member => member.status !== 'active')) { toast.success('Message request sent. Chat opens after they accept.'); return } setChat({ id, peer: profile }) }
    catch (error) { toast.error(error.response?.data?.error || 'Could not open this chat.') }
  }
  async function accept(conversation) {
    try { await api.social.approve(conversation.id); setConversations(await api.social.conversations()); toast.success('Invitation accepted.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not accept this invitation.') }
  }
  async function reject(conversation) {
    try { await api.social.reject(conversation.id); setConversations(await api.social.conversations()); toast.success('Invitation declined.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not decline this invitation.') }
  }
  async function requestFile(profile) {
    if (!session) { toast.error('Sign in to request a file.'); return }
    const message = window.prompt(`What file would you like to request from @${profile.username}?`, '')
    if (message === null) return
    try { await api.social.requestFile(profile.username, message); toast.success('File request sent.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not send the file request.') }
  }
  async function respondFile(request, status) {
    const job_id = status === 'approved' ? jobChoice[request.id] : undefined
    if (status === 'approved' && !job_id) { toast.error('Choose one of your saved files first.'); return }
    try { await api.social.respondFileRequest(request.id, status, job_id); setFileRequests(await api.social.fileRequests()); toast.success(status === 'approved' ? 'File shared securely.' : 'Request declined.') }
    catch (error) { toast.error(error.response?.data?.error || 'Could not update the file request.') }
  }
  async function createGroup(event) {
    event.preventDefault(); setGroupBusy(true)
    try {
      const id = await api.social.createGroup(groupName, groupUsers.split(/[\s,]+/).map(item => item.trim()).filter(Boolean))
      setConversations(await api.social.conversations()); setChat({ id, peer: { display_name: groupName, username: 'group' } })
      setGroupName(''); setGroupUsers(''); setShowGroup(false); toast.success('Group created. Members must accept before joining.')
    } catch (error) { toast.error(error.response?.data?.error || 'Could not create the group.') }
    finally { setGroupBusy(false) }
  }
  return <div className="page-wrap people-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span>People</div>
    <div className="page-heading"><div className="section-kicker">TOOLIFY COMMUNITY</div><h1>Find people.</h1><p>Search usernames, send a message request, or start a group conversation.</p></div>
    {session && <section className="people-inbox"><div className="people-inbox-head"><span><b>Your conversations</b><small>Invitations require approval before chatting.</small></span><button className="button button-outline button-small" onClick={() => setShowGroup(value => !value)}><Users size={15}/> New group</button></div>
      {conversations.length ? conversations.map(item => { const pending = item.membership?.status === 'pending'; const peer = item.members?.find(member => member.user_id !== session.user.id)?.profile || { display_name: item.name || 'Group conversation', username: item.kind === 'group' ? 'group' : 'member' }; return <div className="conversation-row" key={item.id}><ProfileAvatar user={peer} size={38}/><span><b>{peer.display_name || peer.username}</b><small>{pending ? 'Invitation pending approval' : item.kind === 'group' ? 'Group conversation' : 'Direct conversation'}</small></span>{pending ? <><button className="button button-primary button-small" onClick={() => accept(item)}>Accept</button><button className="button button-outline button-small" onClick={() => reject(item)}>Decline</button></> : <button className="button button-outline button-small" onClick={() => setChat({ id: item.id, peer })}>Open</button>}</div> }) : <p className="people-help">Your conversations and invitations will appear here.</p>}
    </section>}
    {session && <section className="people-inbox"><div className="people-inbox-head"><span><b>File requests and shared files</b><small>Only files you own can be shared.</small></span></div>{fileRequests.length ? fileRequests.map(request => { const incoming = request.recipient_id === session.user.id; return <div className="file-request-row" key={request.id}><ProfileAvatar user={incoming ? request.requester : request.recipient} size={36}/><span><b>{incoming ? `${request.requester?.display_name || request.requester?.username} requested a file` : `Request to ${request.recipient?.display_name || request.recipient?.username}`}</b><small>{request.message || request.file?.output_name || request.status}</small></span>{incoming && request.status === 'pending' ? <><select className="text-input file-choice" aria-label="Choose a file to share" value={jobChoice[request.id] || ''} onChange={event => setJobChoice(current => ({ ...current, [request.id]: event.target.value }))}><option value="">Choose saved file…</option>{jobs.map(job => <option key={job.id} value={job.id}>{job.output_name}</option>)}</select><button className="button button-primary button-small" onClick={() => respondFile(request, 'approved')}>Share</button><button className="button button-outline button-small" onClick={() => respondFile(request, 'rejected')}>Decline</button></> : !incoming && request.status === 'approved' ? <button className="button button-primary button-small" onClick={() => api.social.downloadSharedFile(request.id).catch(error => toast.error(error.message || 'Download failed.'))}>Download</button> : <small className="request-status">{request.status}</small>}</div> }) : <p className="people-help">No file requests yet.</p>}</section>}
    {showGroup && <form className="group-create-form" onSubmit={createGroup}><label className="field-label">Group name<input className="text-input" value={groupName} onChange={event => setGroupName(event.target.value)} required minLength={2} maxLength={80}/></label><label className="field-label">Invite usernames<input className="text-input" value={groupUsers} onChange={event => setGroupUsers(event.target.value)} placeholder="alex, sam"/><small>Separate usernames with commas. Each member must accept first.</small></label><button className="button button-primary" disabled={groupBusy}>{groupBusy ? 'Creating…' : 'Create group'}</button></form>}
    <label className="directory-search"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search usernames" aria-label="Search usernames"/></label>
    {busy && <p className="people-help">Searching…</p>}{query.trim().length < 2 ? <p className="people-help">Enter at least 2 characters.</p> : !busy && !profiles.length ? <div className="empty-state"><Users/><h3>No profiles found</h3><p>Try another username.</p></div> : <div className="people-grid">{profiles.map(profile => <div className="person-card" key={profile.username}><Link className="person-card-profile" to={'/u/' + profile.username}><span className={'presence-dot ' + (presence[profile.id] ? 'online' : 'offline')}/><ProfileAvatar user={profile} size={54}/><span><b>{profile.display_name || profile.username}</b><small>@{profile.username} · {presence[profile.id] ? 'Online' : 'Offline'}</small></span></Link><button className="button button-outline button-small" onClick={() => openChat(profile)}><MessageCircle size={15}/> Message</button><button className="button button-outline button-small" onClick={() => requestFile(profile)}>Request file</button></div>)}</div>}
    {chat && <ChatModal conversation={chat} socket={socket} online={Boolean(presence[chat.peer.id])} onClose={() => setChat(null)}/>}
  </div>
}

function ChatModal({ conversation, socket, online, onClose }) {
  const [messages, setMessages] = useState([]), [body, setBody] = useState(''), [busy, setBusy] = useState(true), [typing, setTyping] = useState(false)
  const listRef = useRef(null), timerRef = useRef(null)
  useEffect(() => {
    let active = true
    api.social.messages(conversation.id).then(items => { if (active) setMessages(items) }).catch(error => toast.error(error.response?.data?.error || 'Could not load messages.')).finally(() => { if (active) setBusy(false) })
    if (!socket) return () => { active = false }
    socket.emit('conversation:join', conversation.id)
    const onMessage = message => { if (message.conversation_id === conversation.id) setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message]) }
    const onTyping = event => { if (event.conversation_id === conversation.id && event.user_id !== getAuthSession()?.user?.id) setTyping(Boolean(event.typing)) }
    socket.on('message:new', onMessage); socket.on('typing', onTyping)
    return () => { active = false; socket.off('message:new', onMessage); socket.off('typing', onTyping); socket.emit('conversation:leave', conversation.id); window.clearTimeout(timerRef.current) }
  }, [conversation.id, socket])
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight }, [messages, typing])
  function updateBody(value) { setBody(value); if (!socket) return; socket.emit('typing', { conversation_id: conversation.id, typing: Boolean(value.trim()) }); window.clearTimeout(timerRef.current); timerRef.current = window.setTimeout(() => socket.emit('typing', { conversation_id: conversation.id, typing: false }), 1200) }
  async function send(event) { event.preventDefault(); const value = body.trim(); if (!value) return; setBody(''); socket?.emit('typing', { conversation_id: conversation.id, typing: false }); try { const message = await api.social.send(conversation.id, value); setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message]) } catch (error) { setBody(value); toast.error(error.response?.data?.error || 'Could not send this message.') } }
  function linkify(value) { return value.split(/(https?:\/\/[^\s]+)/g).map((part, index) => { if (!/^https?:\/\//i.test(part)) return part; try { const url = new URL(part); return <a key={index} href={part} target="_blank" rel="noopener noreferrer" className="chat-link-preview"><span>{url.hostname}</span><b>{part}</b></a> } catch { return part } }) }
  return <div className="chat-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="chat-modal" role="dialog" aria-modal="true" aria-label={`Chat with ${conversation.peer.display_name || conversation.peer.username}`}><header className="chat-head"><ProfileAvatar user={conversation.peer} size={42}/><span><b>{conversation.peer.display_name || conversation.peer.username}</b><small><i className={'presence-dot '+(online?'online':'offline')}/> {conversation.peer.username === 'group' ? 'Group conversation' : online ? 'Online' : 'Offline'}</small></span><button className="icon-button" onClick={onClose} aria-label="Close chat"><X size={18}/></button></header><div className="chat-messages" ref={listRef}>{busy ? <p className="people-help">Loading messages…</p> : messages.length ? messages.map(message => <article key={message.id} className={'chat-message' + (message.sender_id === getAuthSession()?.user?.id ? ' mine' : '')}>{conversation.peer.username==='group'&&<b className="chat-message-sender">{message.sender?.display_name||message.sender?.username||'Member'}</b>}<p>{linkify(message.body)}</p><time>{new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></article>) : <div className="empty-state"><MessageCircle/><h3>Start the conversation</h3><p>Send a note or share a link.</p></div>}{typing && <p className="typing-indicator">{conversation.peer.display_name || conversation.peer.username} is typing…</p>}</div><form className="chat-compose" onSubmit={send}><input value={body} onChange={event => updateBody(event.target.value)} placeholder="Write a message…" maxLength={4000} aria-label="Message"/><button className="button button-primary" disabled={!body.trim()} aria-label="Send message"><Send size={16}/></button></form></section></div>
}
