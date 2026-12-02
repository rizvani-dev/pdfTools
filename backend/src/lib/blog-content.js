import sanitizeHtml from 'sanitize-html'
import { normalizePublicMediaUrl } from './supabase.js'

const blogHtmlOptions = {
  allowedTags: ['p', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'blockquote', 'a', 'img', 'br', 'span'],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'decoding', 'style', 'align'],
    span: ['style'],
  },
  allowedSchemes: ['https', 'http'],
  allowProtocolRelative: false,
  allowedStyles: {
    span: {
      color: [/^#[0-9a-f]{3,8}$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
      'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
    },
    img: {
      width: [/^(?:\d{1,4}px|\d{1,3}%)$/],
      height: [/^auto$/],
      'max-width': [/^100%$/],
    },
  },
  transformTags: {
    a: (_tagName, attribs) => ({
      tagName: 'a',
      attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' },
    }),
    img: (_tagName, attribs) => ({
      tagName: 'img',
      attribs: { ...attribs, src: normalizePublicMediaUrl(attribs.src), loading: 'lazy', decoding: 'async' },
    }),
  },
}

export function cleanBlogHtml(value = '') {
  return sanitizeHtml(String(value), blogHtmlOptions)
}
