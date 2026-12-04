import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) })

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before cleaning storage reservations.')
  process.exitCode = 1
} else {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const staleBefore = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()
    const { data: reservations, error } = await supabase.from('storage_reservations').select('id')
      .lt('created_at', staleBefore).limit(1000)
    if (error) throw error
    if (reservations?.length) {
      const { error: deleteError } = await supabase.from('storage_reservations').delete().in('id', reservations.map(item => item.id))
      if (deleteError) throw deleteError
    }
    console.log(`Cleared ${reservations?.length || 0} stale storage reservation(s).`)
  } catch (error) {
    console.error('Storage reservation cleanup failed:', error.message)
    process.exitCode = 1
  }
}
