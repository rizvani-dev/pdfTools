import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) })

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before running retention cleanup.')
  process.exitCode = 1
} else {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const expiredAt = new Date().toISOString()
    const { data: jobs, error } = await supabase.from('jobs').select('id,storage_path')
      .lt('expires_at', expiredAt).limit(500)
    if (error) throw error

    for (let index = 0; index < (jobs || []).length; index += 100) {
      const batch = jobs.slice(index, index + 100)
      const paths = batch.map(job => job.storage_path).filter(Boolean)
      if (paths.length) {
        const { error: storageError } = await supabase.storage.from('pdf-files').remove(paths)
        if (storageError) throw storageError
      }
      const { error: deleteError } = await supabase.from('jobs').delete().in('id', batch.map(job => job.id))
      if (deleteError) throw deleteError
    }
    console.log(`Expired ${jobs?.length || 0} saved file record(s).`)
  } catch (error) {
    console.error('Retention cleanup failed:', error.message)
    process.exitCode = 1
  }
}
