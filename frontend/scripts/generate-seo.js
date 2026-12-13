import React from 'react'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const viteConfig = fileURLToPath(new URL('../vite.config.js', import.meta.url))
const configuredSite = process.env.VITE_SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
if (process.env.NODE_ENV === 'production' && !configuredSite) {
  throw new Error('Set VITE_SITE_URL or VERCEL_PROJECT_PRODUCTION_URL for production SEO output.')
}
const site = (configuredSite ? (/^https?:\/\//i.test(configuredSite) ? configuredSite : `https://${configuredSite}`) : 'http://localhost:5173').replace(/\/$/, '')
const apiUrl = process.env.VITE_API_URL
const staticRoutes = [
  ['/', 'Free Online PDF Tools | Merge, Split & Convert PDFs — Toolify', 'Merge, split, rotate, compress, and convert PDF files online with Toolify. Free tools, clear file limits, and secure server processing.'],
  ['/all-tools', 'All Free PDF Tools — Toolify', 'Browse free online PDF tools to merge, split, rotate, compress, protect, and convert your documents.'],
  ['/qr-code', 'QR Code Generator | Toolify', 'Create customizable link, text, Wi-Fi, and image QR codes. Download PNG or SVG, with scan tracking for saved link codes.'],
  ['/ai-pdf', 'AI PDF Assistant: Summarize and Ask Questions | Toolify', 'Upload a PDF for an AI summary, plain-language explanation, study quiz, or document-grounded answers.'],
  ['/merge-pdf', 'Merge PDF Online — Free PDF Merger | Toolify', 'Combine multiple PDF files into one document in the order you choose.'],
  ['/split-pdf', 'Split PDF Online — Extract PDF Pages | Toolify', 'Extract selected pages from a PDF and save them as a new document.'],
  ['/rotate-pdf', 'Rotate PDF Pages Online — Toolify', 'Rotate every page in a PDF by 90, 180, or 270 degrees.'],
  ['/jpg-to-pdf', 'JPG to PDF Converter Online — Toolify', 'Convert JPG and JPEG images into a downloadable PDF document.'],
  ['/compress-pdf', 'Compress PDF Online — Reduce PDF File Size | Toolify', 'Compress a PDF online and choose a target file size before downloading the result.'],
  ['/pdf-to-jpg', 'PDF to JPG Converter Online — Toolify', 'Convert PDF pages into JPG images and download the page images as a ZIP file.'],
  ['/pdf-to-png', 'PDF to PNG Converter Online — Toolify', 'Convert PDF pages into PNG images and download the page images as a ZIP file.'],
  ['/word-to-pdf', 'Word to PDF Converter Online — Toolify', 'Convert a DOCX document to PDF online. Text is converted; page layout, images, and tables are not preserved.'],
  ['/pdf-to-word', 'PDF to Word Converter Online — Toolify', 'Extract selectable PDF text into a DOCX document. Page layout, images, and tables are not preserved.'],
  ['/watermark-pdf', 'Add a Watermark to a PDF Online — Toolify', 'Add a text watermark to PDF pages and download the updated document.'],
  ['/page-numbers', 'Add Page Numbers to a PDF Online — Toolify', 'Add page numbers to a PDF and choose where the numbers appear.'],
  ['/protect-pdf', 'Protect a PDF with a Password Online — Toolify', 'Set an opening password for a PDF file and download the protected document.'],
  ['/unlock-pdf', 'Unlock a PDF Online — Toolify', 'Remove PDF password protection when you know the current password.'],
  ['/extract-pdf-pages', 'Extract PDF Pages Online — Toolify', 'Select page numbers or ranges and save them as a separate PDF.'],
  ['/delete-pdf-pages', 'Delete PDF Pages Online — Toolify', 'Remove selected pages from a PDF and download the updated file.'],
  ['/organize-pdf', 'Reorder PDF Pages Online — Toolify', 'Arrange PDF pages in a new order and save the reorganized document.'],
  ['/pdf-to-text', 'Extract Text from a PDF Online — Toolify', 'Extract selectable text from a PDF and download it as a text file.'],
  ['/images-to-pdf', 'Images to PDF Converter Online — Toolify', 'Combine JPG and PNG images into one PDF document.'],
  ['/blog', 'Toolify Journal — PDF Guides and Tips', 'Read practical guides and updates to help you work with PDF files.'],
  ['/about', 'About Toolify — Simple PDF Tools', 'Learn about Toolify and its free online PDF tools.'],
  ['/privacy-policy', 'Privacy Policy — Toolify', 'Learn how Toolify processes files and protects account data.'],
  ['/security', 'Security and File Handling — Toolify', 'Learn about Toolify server validation, file handling, and account security.'],
]

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const xmlEscape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const outputRoutes = [...staticRoutes]
const seoOverrides = {
  '/': ['Free Online PDF Tools | Merge, Convert & Edit PDFs | Toolify', "Merge PDF files, convert PNG to PDF or PDF to PNG, protect documents with a password, and organize pages with Toolify's free online tools."],
  '/images-to-pdf': ['PNG to PDF Converter | Convert PNG Images to PDF | Toolify', 'Convert PNG to PDF online with Toolify. Combine PNG or JPG images into one PDF, arrange their order, and download the result.'],
  '/pdf-to-png': ['PDF to PNG Converter Online | Convert PDF Pages | Toolify', 'Convert PDF pages to PNG images online with Toolify. Download the rendered page images together in a ZIP archive.'],
  '/merge-pdf': ['Merge PDF Online | Free PDF Merger | Toolify', 'Merge PDF files in your chosen order. Add multiple PDFs, arrange the list, and download one combined document with Toolify.'],
  '/protect-pdf': ['Password Protect a PDF Online | Toolify', 'Password protect a PDF by setting an opening password. Toolify requires at least 8 characters; keep it to reopen your file.'],
  '/watermark-pdf': ['Add a Watermark to a PDF Online | Toolify', 'Add centered, angled text to every page of a PDF. Enter up to 120 characters and download the watermarked document.'],
  '/unlock-pdf': ['Unlock PDF Online with a Known Password | Toolify', 'Unlock a PDF when you know its current password. Process the document and download an unlocked copy; unknown passwords are not bypassed.'],
  '/delete-pdf-pages': ['Delete Pages from a PDF Online | Toolify', 'Delete selected pages from a PDF by entering page numbers or ranges. Keep at least one page and download the updated file.'],
  '/organize-pdf': ['Organize PDF Pages Online | Reorder a PDF | Toolify', 'Reorder PDF pages by entering a complete page sequence. Download a new PDF with pages arranged as specified.'],
  '/all-tools': ['Free PDF Tools | Merge, Convert, Protect & Organize | Toolify', 'Find a PDF tool for merging, conversion, page edits, password protection, and more. Check file formats and limits before processing.'],
  '/split-pdf': ['Split PDF Online | Extract PDF Pages | Toolify', 'Split a PDF by selecting page numbers or ranges. Download the selected pages as a separate PDF with Toolify.'],
  '/rotate-pdf': ['Rotate PDF Pages Online | Toolify', 'Rotate every page in a PDF by 90, 180, or 270 degrees, then download a new copy with the corrected orientation.'],
  '/jpg-to-pdf': ['JPG to PDF Converter Online | Toolify', 'Convert JPG or PNG images into one PDF. Arrange multiple pictures in order and download the resulting document.'],
  '/compress-pdf': ['Compress PDF Online | Reduce PDF File Size | Toolify', 'Try to reduce a PDF file size online. Set a target, review whether it was reached, and download the best output.'],
  '/pdf-to-jpg': ['PDF to JPG Converter Online | Toolify', 'Convert PDF pages to JPG images online and download them together in a ZIP file.'],
  '/word-to-pdf': ['Word to PDF Converter | Convert DOCX to PDF | Toolify', 'Convert a DOCX Word document to PDF. Text is extracted; original layout, images, and tables are not preserved.'],
  '/pdf-to-word': ['PDF to Word Converter | Extract Text to DOCX | Toolify', 'Convert selectable text from a PDF to DOCX. Original layout, images, tables, and scanned-page OCR are not preserved.'],
  '/page-numbers': ['Add Page Numbers to a PDF Online | Toolify', 'Add sequential page numbers to PDF pages and choose a corner or centered position. Download a numbered PDF.'],
  '/extract-pdf-pages': ['Extract Pages from a PDF Online | Toolify', 'Choose PDF page numbers or ranges and save only those pages in a separate PDF document.'],
  '/pdf-to-text': ['Extract Text from a PDF Online | Toolify', 'Extract selectable PDF text and download it as a plain text file. Scanned image pages are not OCR processed.'],
}
for (const route of outputRoutes) {
  const override = seoOverrides[route[0]]
  if (override) { route[1] = override[0]; route[2] = override[1] }
}
let posts = []

if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}/blog`, { signal: AbortSignal.timeout(7000) })
    if (response.ok) posts = (await response.json()).posts || []
  } catch (error) {
    console.warn(`SEO build could not load blog posts: ${error.message}`)
  }
}

const articlePages = []
for (let offset = 0; offset < posts.length; offset += 8) {
  const batch = await Promise.all(posts.slice(offset, offset + 8).map(async item => {
    try {
      const response = await fetch(`${apiUrl.replace(/\/$/, '')}/blog/${encodeURIComponent(item.slug)}`, { signal: AbortSignal.timeout(7000) })
      if (response.ok) return await response.json()
    } catch (error) {
      console.warn(`SEO build could not load article ${item.slug}: ${error.message}`)
    }
    return { post: item, posts }
  }))
  articlePages.push(...batch)
}

for (const article of articlePages) {
  const slug = article.post?.slug
  if (slug) outputRoutes.push(['/blog/' + slug, article.post.title + ' — Toolify Journal', article.post.excerpt || 'Practical PDF guides and updates from Toolify.', article])
}

const server = await createServer({
  configFile: viteConfig,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true },
})

try {
  const { default: App } = await server.ssrLoadModule('/src/App.jsx')
  const sourceHtml = await readFile(path.join(dist, 'index.html'), 'utf8')
  const sitemapRows = outputRoutes.map(([route, , , article]) => {
    const date = article?.post?.published_at || article?.post?.created_at
    const lastmod = date ? `<lastmod>${new Date(date).toISOString()}</lastmod>` : ''
    return `  <url><loc>${xmlEscape(site + route)}</loc>${lastmod}</url>`
  })
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapRows.join('\n')}\n</urlset>\n`
  const robots = `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /dashboard\nDisallow: /login\nDisallow: /register\nDisallow: /profile\nDisallow: /auth/\nDisallow: /reset-password\nDisallow: /forgot-password\nDisallow: /q/\n\nSitemap: ${site}/sitemap.xml\n`
  await Promise.all([writeFile(path.join(dist, 'sitemap.xml'), sitemap), writeFile(path.join(dist, 'robots.txt'), robots)])

  for (const [route, title, description, article] of outputRoutes) {
    globalThis.__TOOLIFY_PRERENDER_DATA__ = article || (route === '/blog' ? { posts } : null)
    const tree = React.createElement(MemoryRouter, { initialEntries: [route] }, React.createElement(App))
    const markup = renderToString(tree)
    const canonical = site + route
    let html = sourceHtml
      .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escapeHtml(description.slice(0, 160))}" />`)
      .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escapeHtml(title)}" />`)
      .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escapeHtml(description.slice(0, 200))}" />`)
      .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${escapeHtml(canonical)}" />`)
      .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
      .replaceAll('__SITE_URL__', site)
    if (article?.post?.thumbnail_url) html = html.replace('</head>', `    <meta property="og:image" content="${escapeHtml(article.post.thumbnail_url)}" />\n  </head>`)
    if (article?.post) {
      const articleSchema = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: article.post.title,
        description: article.post.excerpt || description,
        datePublished: article.post.published_at || article.post.created_at,
        image: article.post.thumbnail_url || undefined,
        mainEntityOfPage: canonical,
        publisher: { '@type': 'Organization', name: 'Toolify' },
      }).replace(/</g, '\\u003c')
      html = html.replace('</head>', `    <script type="application/ld+json">${articleSchema}</script>\n  </head>`)
    }
    if (route === '/') html = html.replace('<div id="root"></div>', `<div id="root">${markup}</div>`)
    else html = html.replace('<div id="root"></div>', `<div id="root">${markup}</div>`)
    const target = route === '/' ? dist : path.join(dist, route.slice(1))
    await mkdir(target, { recursive: true })
    await writeFile(path.join(target, 'index.html'), html)
  }
} finally {
  delete globalThis.__TOOLIFY_PRERENDER_DATA__
  await server.close()
}

console.log(`Pre-rendered ${outputRoutes.length} public pages for ${site}.`)
