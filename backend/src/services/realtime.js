let io

export function setRealtimeServer(server) { io = server }
export function userRoom(userId) { return `user:${userId}` }

export async function notifyUser(supabase, userId, { type, title, body = '', href = '' }) {
  const { data, error } = await supabase.from('notifications')
    .insert({ user_id: userId, type, title, body, href })
    .select('id,type,title,body,href,created_at,read_at').single()
  if (error) throw error
  io?.to(userRoom(userId)).emit('notification:new', data)
  return data
}

export function emitUser(userId, event, payload) { io?.to(userRoom(userId)).emit(event, payload) }
export function emitConversation(conversationId, event, payload) { io?.to(`conversation:${conversationId}`).emit(event, payload) }
