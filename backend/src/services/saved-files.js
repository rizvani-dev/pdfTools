import { supabaseAdmin } from '../lib/supabase.js'
import { downloadDriveFile } from './google-drive.js'

export async function downloadSavedFile(userId, file) {
  if (file.storage_provider === 'google_drive') {
    if (!file.google_drive_file_id) throw Object.assign(new Error('This file is no longer available.'), { status: 404 })
    return downloadDriveFile(userId, file.google_drive_file_id)
  }
  if (!file.storage_path) throw Object.assign(new Error('This file is no longer available.'), { status: 404 })
  const { data, error } = await supabaseAdmin.storage.from('pdf-files').download(file.storage_path)
  if (error) throw error
  return Buffer.from(await data.arrayBuffer())
}
