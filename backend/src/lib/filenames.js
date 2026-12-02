import { randomUUID } from 'node:crypto'

export function toolifyFilename(value, { unique = false } = {}) {
  const leaf = String(value || 'output.pdf').split(/[\\/]/).pop()
  const match = leaf.match(/\.([a-z0-9]{1,10})$/i)
  const extension = match ? `.${match[1].toLowerCase()}` : '.pdf'
  const rawStem = match ? leaf.slice(0, -match[0].length) : leaf
  const stem = rawStem.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 72) || 'output'
  const prefix = /^toolify_/i.test(stem) ? '' : 'Toolify_'
  const uniqueSuffix = unique ? `_${randomUUID().slice(0, 8)}` : ''
  return `${prefix}${stem}${uniqueSuffix}${extension}`
}
