// Image assets of live report documents: allowed types, where their bytes are kept, writing them.
// Shared by the upload route and the task report migration.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256_PATTERN = /^[0-9a-f]{64}$/

export const ASSET_MAX_BYTES = 25 * 1024 * 1024

/** The allowed image types and the leading bytes each must start with. */
export const IMAGE_SIGNATURES = {
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/gif': (bytes) => ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1')),
  'image/webp': (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
}
export const ASSET_TYPES = Object.keys(IMAGE_SIGNATURES)

export const assetUrl = (documentId, assetId) => `/api/documents/${documentId}/assets/${assetId}`

/** Path of a stored asset. Built only from a database UUID and a hex sha256, never from request input. */
export const assetPath = (documentId, sha256) => {
  if (!UUID_PATTERN.test(documentId) || !SHA256_PATTERN.test(sha256)) throw new Error('Invalid asset location.')
  return path.resolve(config.uploadDir, 'documents', documentId.toLowerCase(), sha256)
}

export const sha256Of = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

/** Keeps the bytes under the document (once per content); returns their sha256. */
export async function writeAssetFile(documentId, bytes) {
  const sha256 = sha256Of(bytes)
  const file = assetPath(documentId, sha256)
  if (!(await fs.stat(file).catch(() => null))?.isFile()) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temporary = `${file}.${crypto.randomUUID()}.tmp`
    await fs.writeFile(temporary, bytes, { flag: 'wx' })
    await fs.rename(temporary, file)
  }
  return sha256
}
