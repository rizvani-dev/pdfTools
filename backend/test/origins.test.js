import assert from 'node:assert/strict'
import test from 'node:test'
import { getAllowedOrigins } from '../src/lib/origins.js'

const originalClientOrigin = process.env.CLIENT_ORIGIN
const originalNodeEnv = process.env.NODE_ENV

test.after(() => {
  if (originalClientOrigin === undefined) delete process.env.CLIENT_ORIGIN
  else process.env.CLIENT_ORIGIN = originalClientOrigin
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
})

test('allows the production site by default and localhost outside production', () => {
  delete process.env.CLIENT_ORIGIN
  process.env.NODE_ENV = 'production'
  assert.deepEqual(getAllowedOrigins(), ['https://toolify-pdf.vercel.app'])

  process.env.NODE_ENV = 'development'
  assert.deepEqual(getAllowedOrigins(), ['http://localhost:5173', 'https://toolify-pdf.vercel.app'])
})

test('normalizes exact origins from comma- and newline-separated configuration', () => {
  process.env.CLIENT_ORIGIN = 'https://custom.example/, http://localhost:4173\nhttps://custom.example'
  assert.deepEqual(getAllowedOrigins(), [
    'https://toolify-pdf.vercel.app',
    'https://custom.example',
    'http://localhost:4173',
  ])
})

test('rejects wildcard and path-based origins', () => {
  for (const origin of ['*', 'https://custom.example/path']) {
    process.env.CLIENT_ORIGIN = origin
    assert.throws(getAllowedOrigins, /exact http\(s\) origins/)
  }
})
