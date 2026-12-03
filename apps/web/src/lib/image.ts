import { PHOTO_MAX_DATA_URL_LENGTH, PHOTO_MAX_EDGE_PX } from '@team-fridays/shared'

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("Couldn't read that image — try a JPG or PNG"))
    }
    img.src = url
  })
}

/**
 * Downsizes a picked image to a small JPEG data URL so it fits comfortably in a
 * socket message and in the room's memory. Browsers apply EXIF orientation when
 * drawing, so phone photos come out the right way up.
 */
export async function fileToPhotoDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Please pick an image file')
  const img = await loadImage(file)
  const scale = Math.min(1, PHOTO_MAX_EDGE_PX / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not process the image')
  ctx.fillStyle = '#ffffff' // flatten transparency (PNG) onto white before JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // Step the quality down until the payload fits the server's limit.
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality)
    if (dataUrl.length <= PHOTO_MAX_DATA_URL_LENGTH) return dataUrl
  }
  throw new Error('That photo is too detailed to shrink — try a smaller one')
}
