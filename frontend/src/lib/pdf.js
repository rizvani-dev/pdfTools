export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_FILES = 20
export function validateFiles(files, { multiple = false, images = false } = {}) {
  if (!files.length) throw new Error('Choose a file to continue.')
  if (!multiple && files.length !== 1) throw new Error('Choose exactly one file.')
  if (files.length > MAX_FILES) throw new Error(`Choose ${MAX_FILES} files or fewer.`)
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than the 50 MB limit.`)
    const ok = images ? /^image\/(jpeg|jpg)$/i.test(file.type) : file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (!ok) throw new Error(`${file.name}: ${images ? 'Only JPG/JPEG images' : 'Only PDF files'} are supported.`)
  }
}
async function readPdf(file, PDFDocument) {
  try { return await PDFDocument.load(await file.arrayBuffer()) }
  catch { throw new Error(`Could not read ${file.name}. It may be damaged or password protected.`) }
}
export async function processPdf(tool, files, options = {}) {
  const { PDFDocument, degrees } = await import('pdf-lib')
  if (tool === 'merge-pdf') {
    validateFiles(files, { multiple: true })
    const out = await PDFDocument.create()
    for (const file of files) { const doc = await readPdf(file, PDFDocument); const pages = await out.copyPages(doc, doc.getPageIndices()); pages.forEach(p => out.addPage(p)) }
    return { bytes: await out.save(), filename: 'merged.pdf' }
  }
  if (tool === 'split-pdf') {
    validateFiles(files); const source = await readPdf(files[0], PDFDocument); const total = source.getPageCount()
    const pages = parseRanges(options.ranges, total)
    const out = await PDFDocument.create()
    for (const pageIndex of pages) { const [page] = await out.copyPages(source, [pageIndex]); out.addPage(page) }
    return { bytes: await out.save(), filename: 'split-pages.pdf' }
  }
  if (tool === 'rotate-pdf') {
    validateFiles(files); const doc = await readPdf(files[0], PDFDocument); const angle = Number(options.angle)
    if (![90, 180, 270].includes(angle)) throw new Error('Select a rotation of 90, 180, or 270 degrees.')
    doc.getPages().forEach(page => page.setRotation(degrees((page.getRotation().angle + angle) % 360)))
    return { bytes: await doc.save(), filename: 'rotated.pdf' }
  }
  if (tool === 'jpg-to-pdf') {
    validateFiles(files, { multiple: true, images: true }); const doc = await PDFDocument.create()
    for (const file of files) { const image = await doc.embedJpg(await file.arrayBuffer()); const page = doc.addPage([image.width, image.height]); page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height }) }
    return { bytes: await doc.save(), filename: 'images.pdf' }
  }
  throw new Error('This tool is not available yet.')
}
export function parseRanges(text, total) {
  const raw = text.trim()
  if (!raw) throw new Error('Enter one or more page numbers or ranges, such as 1, 3-5.')
  const selected = new Set()
  for (const part of raw.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!match) throw new Error('Use a format like 1, 3-5, 8.')
    const start = Number(match[1]); const end = Number(match[2] || match[1])
    if (start < 1 || end < start || end > total) throw new Error(`Page ranges must be between 1 and ${total}.`)
    for (let n = start; n <= end; n++) selected.add(n - 1)
  }
  return [...selected].sort((a, b) => a - b)
}
