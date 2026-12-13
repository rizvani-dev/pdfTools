import { createCanvas, loadImage } from '@napi-rs/canvas'

export async function optimizeBlogImage(buffer, maxDimension = 1200, quality = 78) {
  const image = await loadImage(buffer)
  const scale = Math.min(1, maxDimension / image.width, maxDimension / image.height)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = createCanvas(width, height)
  canvas.getContext('2d').drawImage(image, 0, 0, width, height)
  return { bytes: canvas.toBuffer('image/webp', quality), width, height }
}
