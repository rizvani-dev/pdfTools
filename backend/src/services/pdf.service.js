import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import { Document, Packer, Paragraph } from 'docx'
import { randomBytes } from 'node:crypto'

const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_FILES = 20
export const supportedTools = new Set([
  'merge-pdf', 'split-pdf', 'rotate-pdf', 'jpg-to-pdf', 'images-to-pdf',
  'compress-pdf', 'watermark-pdf', 'page-numbers', 'extract-pdf-pages',
  'delete-pdf-pages', 'organize-pdf',
  'pdf-to-text', 'pdf-to-jpg', 'pdf-to-png', 'pdf-to-word', 'word-to-pdf',
  'protect-pdf', 'unlock-pdf',
])

function fail(message, status = 400) {
  const error = new Error(message)
  error.status = status
  throw error
}

function validate(files, { multiple = false, images = false } = {}) {
  if (!files?.length) fail('Choose a file to continue.')
  if (!multiple && files.length !== 1) fail('Choose exactly one file.')
  if (files.length > MAX_FILES) fail(`Choose ${MAX_FILES} files or fewer.`)
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) fail(`${file.originalname} is larger than the 50 MB limit.`)
    const isImage = /^image\/(jpeg|jpg|png)$/i.test(file.mimetype) || /\.(jpe?g|png)$/i.test(file.originalname)
    const isPdf = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname)
    if (images ? !isImage : !isPdf) fail(`${file.originalname}: only ${images ? 'JPG, JPEG, or PNG images' : 'PDF files'} are supported.`)
  }
}

async function loadPdf(file, options = {}) {
  try { return await PDFDocument.load(file.buffer, options) }
  catch { fail(`Could not read ${file.originalname}. It may be damaged or password protected.`) }
}

export async function inspectPdf(file) {
  validate([file])
  const document = await loadPdf(file, { updateMetadata: false })
  return { pageCount: document.getPageCount() }
}

function ranges(text, total, { preserveOrder = false } = {}) {
  if (!text?.trim()) fail('Enter one or more page numbers or ranges, such as 1, 3-5.')
  const pages = new Set()
  for (const part of text.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!match) fail('Use a format like 1, 3-5, 8.')
    const start = Number(match[1]); const end = Number(match[2] || match[1])
    if (start < 1 || end < start || end > total) fail(`Page ranges must be between 1 and ${total}.`)
    for (let page = start; page <= end; page += 1) pages.add(page - 1)
  }
  const result = [...pages]
  return preserveOrder ? result : result.sort((a, b) => a - b)
}

async function loadWithPdfJs(buffer) {
  let task
  try {
    task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true })
    return { document: await task.promise, destroy: () => task.destroy() }
  } catch {
    await task?.destroy().catch(() => {})
    fail('Could not read this PDF. It may be damaged or password protected.')
  }
}

async function extractText(buffer) {
  const { document, destroy } = await loadWithPdfJs(buffer)
  try {
    const paragraphs = []
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const line = content.items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ').trim()
      paragraphs.push(line)
      page.cleanup()
    }
    return paragraphs.join('\n\n').trim()
  } finally { await destroy() }
}

function wrapText(text, font, size, maxWidth) {
  const lines = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word
      if (line && font.widthOfTextAtSize(candidate, size) > maxWidth) { lines.push(line); line = word }
      else line = candidate
    }
    lines.push(line)
  }
  return lines
}

async function pdfToImages(buffer, format) {
  const { document, destroy } = await loadWithPdfJs(buffer)
  const zip = new JSZip()
  try {
    if (document.numPages > 60) fail('Image export is limited to 60 pages per file.')
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(2, Math.sqrt(8_000_000 / (base.width * base.height)))
      const viewport = page.getViewport({ scale })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise
      zip.file(`page-${String(pageNumber).padStart(3, '0')}.${format}`, canvas.toBuffer(`image/${format}`, format === 'jpeg' ? 85 : undefined))
      page.cleanup()
    }
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 5 } })
    if (bytes.length > 100 * 1024 * 1024) fail('The image export is too large. Try a PDF with fewer pages.')
    return { bytes, filename: `pdf-pages-${format}.zip`, contentType: 'application/zip' }
  } finally { await destroy() }
}

async function transformPdfWithQpdf(input, args) {
  let qpdf
  try {
    const { default: createQpdf } = await import('@soulehshaikh99/qpdf-wasm')
    qpdf = await createQpdf({ thisProgram: 'qpdf' })
    qpdf.FS.writeFile('/toolify-input.pdf', new Uint8Array(input))
    const exitCode = qpdf.callMain([...args, '/toolify-input.pdf', '/toolify-output.pdf'])
    if (exitCode !== 0 && exitCode !== 3) fail('The PDF security operation failed. Check the file and password, then try again.')
    return Buffer.from(qpdf.FS.readFile('/toolify-output.pdf'))
  } catch (error) {
    if (error.status) throw error
    fail('The PDF security operation failed. Check the file and password, then try again.')
  } finally {
    try { qpdf?.FS.unlink('/toolify-input.pdf') } catch {}
    try { qpdf?.FS.unlink('/toolify-output.pdf') } catch {}
  }
}

export async function processPdf(tool, files, options = {}) {
  if (!supportedTools.has(tool)) fail('This tool is not available yet.', 404)
  const output = await PDFDocument.create()
  let filename
  if (tool === 'merge-pdf') {
    validate(files, { multiple: true })
    for (const file of files) { const source = await loadPdf(file); const copied = await output.copyPages(source, source.getPageIndices()); copied.forEach(page => output.addPage(page)) }
    filename = 'merged.pdf'
  } else if (tool === 'split-pdf') {
    validate(files); const source = await loadPdf(files[0])
    for (const index of ranges(options.ranges, source.getPageCount())) { const [page] = await output.copyPages(source, [index]); output.addPage(page) }
    filename = 'split-pages.pdf'
  } else if (tool === 'rotate-pdf') {
    validate(files); const source = await loadPdf(files[0]); const angle = Number(options.angle)
    if (![90, 180, 270].includes(angle)) fail('Select a rotation of 90, 180, or 270 degrees.')
    source.getPages().forEach(page => page.setRotation(degrees((page.getRotation().angle + angle) % 360)))
    return { bytes: Buffer.from(await source.save()), filename: 'rotated.pdf' }
  } else if (tool === 'jpg-to-pdf' || tool === 'images-to-pdf') {
    validate(files, { multiple: true, images: true })
    for (const file of files) {
      const isPng = file.mimetype === 'image/png' || /\.png$/i.test(file.originalname)
      let image
      try { image = isPng ? await output.embedPng(file.buffer) : await output.embedJpg(file.buffer) }
      catch { fail(`${file.originalname}: the image could not be decoded.`) }
      const page = output.addPage([image.width, image.height])
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
    }
    filename = 'images.pdf'
  } else if (tool === 'compress-pdf') {
    validate(files)
    const targetKb = options.target_kb == null ? Math.max(1, Math.floor(files[0].size / 1024 * 0.8)) : Number(options.target_kb)
    if (!Number.isInteger(targetKb) || targetKb < 1 || targetKb > 51200) fail('Choose a target size between 1 and 51200 KB.')
    const targetBytes = targetKb * 1024
    if (files[0].size <= targetBytes) return { bytes: files[0].buffer, filename: 'compressed.pdf', targetKb, targetMet: true }
    let smallest = files[0].buffer
    for (const level of [1, 3, 6, 9]) {
      const compressed = await transformPdfWithQpdf(files[0].buffer, ['--object-streams=generate', '--recompress-flate', `--compression-level=${level}`])
      if (compressed.length < smallest.length) smallest = compressed
      if (smallest.length <= targetBytes) break
    }
    return { bytes: smallest, filename: 'compressed.pdf', targetKb, targetMet: smallest.length <= targetBytes }
  } else if (tool === 'protect-pdf') {
    validate(files)
    const password = String(options.password || '')
    if (password.length < 8 || password.length > 128) fail('Choose a password between 8 and 128 characters.')
    if (/[\u0000-\u001f\u007f]/.test(password)) fail('The password cannot contain control characters.')
    const ownerPassword = randomBytes(32).toString('hex')
    const bytes = await transformPdfWithQpdf(files[0].buffer, ['--encrypt', `--user-password=${password}`, `--owner-password=${ownerPassword}`, '--bits=256', '--'])
    return { bytes, filename: 'protected.pdf' }
  } else if (tool === 'unlock-pdf') {
    validate(files)
    const password = String(options.password || '')
    if (!password || password.length > 128) fail('Enter the PDF password (up to 128 characters).')
    if (/[\u0000-\u001f\u007f]/.test(password)) fail('The password cannot contain control characters.')
    const bytes = await transformPdfWithQpdf(files[0].buffer, [`--password=${password}`, '--decrypt'])
    return { bytes, filename: 'unlocked.pdf' }
  } else if (tool === 'pdf-to-text') {
    validate(files)
    return { bytes: Buffer.from(await extractText(files[0].buffer), 'utf8'), filename: 'extracted-text.txt', contentType: 'text/plain; charset=utf-8' }
  } else if (tool === 'pdf-to-jpg' || tool === 'pdf-to-png') {
    validate(files)
    return await pdfToImages(files[0].buffer, tool === 'pdf-to-jpg' ? 'jpeg' : 'png')
  } else if (tool === 'pdf-to-word') {
    validate(files)
    const text = await extractText(files[0].buffer)
    const paragraphs = text.split(/\r?\n/).map(line => new Paragraph({ text: line }))
    const document = new Document({ sections: [{ children: paragraphs.length ? paragraphs : [new Paragraph('')] }] })
    return { bytes: await Packer.toBuffer(document), filename: 'converted.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  } else if (tool === 'word-to-pdf') {
    const file = files?.[0]
    if (!file) fail('Choose a DOCX file to continue.')
    if (files.length !== 1 || (!/\.docx$/i.test(file.originalname) && file.mimetype !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) fail('Choose one Microsoft Word DOCX file.')
    if (file.size > 20 * 1024 * 1024) fail('DOCX files must be 20 MB or smaller.')
    let text
    try { text = (await mammoth.extractRawText({ buffer: file.buffer })).value }
    catch { fail('Could not read this DOCX file. Save it as a standard .docx document and try again.') }
    if (text.length > 2_000_000) fail('This document contains too much text to convert in one request.')
    const normalizedText = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-')
      .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?')
    const pdf = await PDFDocument.create()
    const font = await pdf.embedFont(StandardFonts.Helvetica)
    const fontSize = 11; const lineHeight = 15; const margin = 48
    let page = pdf.addPage([612, 792]); let y = 792 - margin
    for (const line of wrapText(normalizedText, font, fontSize, 612 - margin * 2)) {
      if (y < margin) { page = pdf.addPage([612, 792]); y = 792 - margin }
      if (line) page.drawText(line, { x: margin, y, size: fontSize, font })
      y -= lineHeight
    }
    return { bytes: Buffer.from(await pdf.save()), filename: 'converted.pdf' }
  } else {
    validate(files)
    const source = await loadPdf(files[0])
    const total = source.getPageCount()
    let selected
    if (tool === 'extract-pdf-pages' || tool === 'split-pdf') selected = ranges(options.ranges, total)
    else if (tool === 'delete-pdf-pages') {
      const remove = new Set(ranges(options.ranges, total))
      if (remove.size >= total) fail('At least one page must remain in the PDF.')
      selected = source.getPageIndices().filter(index => !remove.has(index))
    } else if (tool === 'organize-pdf') {
      const order = ranges(options.ranges, total, { preserveOrder: true })
      if (order.length !== total || new Set(order).size !== total) fail(`Enter every page once, in the order you want, from 1 to ${total}.`)
      selected = order
    } else if (tool === 'watermark-pdf') {
      const text = String(options.text || '').trim().slice(0, 120)
      if (!text) fail('Enter watermark text (up to 120 characters).')
      const font = await source.embedFont(StandardFonts.Helvetica)
      const opacity = Math.min(0.5, Math.max(0.05, Number(options.opacity) || 0.18))
      for (const page of source.getPages()) {
        const { width, height } = page.getSize()
        const size = Math.max(18, Math.min(64, Math.min(width, height) / 6))
        const textWidth = font.widthOfTextAtSize(text, size)
        page.drawText(text, { x: Math.max(12, (width - textWidth) / 2), y: height / 2, size, font, color: rgb(0.45, 0.45, 0.48), opacity, rotate: degrees(-35) })
      }
      return { bytes: Buffer.from(await source.save()), filename: 'watermarked.pdf' }
    } else if (tool === 'page-numbers') {
      const font = await source.embedFont(StandardFonts.Helvetica)
      const position = ['bottom-left', 'bottom-right', 'top-left', 'top-right'].includes(options.position) ? options.position : 'bottom-center'
      const size = 11
      source.getPages().forEach((page, index) => {
        const { width, height } = page.getSize()
        const label = String(index + 1)
        const textWidth = font.widthOfTextAtSize(label, size)
        const x = position.endsWith('left') ? 24 : position.endsWith('right') ? width - textWidth - 24 : (width - textWidth) / 2
        const y = position.startsWith('top') ? height - 28 : 18
        page.drawText(label, { x, y, size, font, color: rgb(0.25, 0.25, 0.28) })
      })
      return { bytes: Buffer.from(await source.save()), filename: 'numbered.pdf' }
    }
    const copiedPages = await output.copyPages(source, selected)
    copiedPages.forEach(page => output.addPage(page))
    filename = tool === 'extract-pdf-pages' || tool === 'split-pdf' ? 'extracted-pages.pdf' : tool === 'delete-pdf-pages' ? 'pages-removed.pdf' : 'reordered.pdf'
  }
  return { bytes: Buffer.from(await output.save()), filename }
}
