import path from 'node:path'

const formats = new Map([
  ['.pdf', { mimeTypes: ['application/pdf'], validate: isPdf }],
  ['.docx', { mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], validate: bytes => hasOfficePackageParts(bytes, 'word/document.xml') }],
  ['.xlsx', { mimeTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], validate: bytes => hasOfficePackageParts(bytes, 'xl/workbook.xml') }],
  ['.pptx', { mimeTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'], validate: bytes => hasOfficePackageParts(bytes, 'ppt/presentation.xml') }],
  ['.doc', { mimeTypes: ['application/msword'], validate: isLegacyOfficeFile }],
  ['.xls', { mimeTypes: ['application/vnd.ms-excel'], validate: isLegacyOfficeFile }],
  ['.ppt', { mimeTypes: ['application/vnd.ms-powerpoint'], validate: isLegacyOfficeFile }],
  ['.rtf', { mimeTypes: ['application/rtf', 'text/rtf'], validate: isRtf }],
  ['.txt', { mimeTypes: ['text/plain'], validate: isUtf8Text }],
])

function isPdf(bytes) {
  const header = bytes.subarray(0, Math.min(bytes.length, 1024)).toString('latin1')
  return /%PDF-[0-9]\.[0-9]/.test(header)
}

function isLegacyOfficeFile(bytes) {
  const signature = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
  if (bytes.length < 512 || !bytes.subarray(0, 8).equals(signature)) return false
  const majorVersion = bytes.readUInt16LE(26)
  const byteOrder = bytes.readUInt16LE(28)
  const sectorShift = bytes.readUInt16LE(30)
  const sectorSize = sectorShift === 9 ? 512 : sectorShift === 12 ? 4096 : 0
  return byteOrder === 0xfffe && [3, 4].includes(majorVersion) && sectorSize > 0 && bytes.length >= sectorSize && bytes.length % sectorSize === 0
}

function isRtf(bytes) {
  return /^\{\\rtf[1-9]/.test(bytes.subarray(0, 32).toString('ascii'))
}

function isUtf8Text(bytes) {
  if (bytes.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

// Read ZIP central-directory names only. No Office document is decompressed or parsed.
function hasOfficePackageParts(bytes, requiredPart) {
  const minimumEndRecordSize = 22
  const maxCommentLength = 0xffff
  const searchFrom = Math.max(0, bytes.length - minimumEndRecordSize - maxCommentLength)
  let endRecord = -1
  for (let offset = bytes.length - minimumEndRecordSize; offset >= searchFrom; offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      const commentLength = bytes.readUInt16LE(offset + 20)
      if (offset + minimumEndRecordSize + commentLength === bytes.length) {
        endRecord = offset
        break
      }
    }
  }
  if (endRecord < 0) return false

  const diskNumber = bytes.readUInt16LE(endRecord + 4)
  const centralDirectoryDisk = bytes.readUInt16LE(endRecord + 6)
  const entriesOnDisk = bytes.readUInt16LE(endRecord + 8)
  const entryCount = bytes.readUInt16LE(endRecord + 10)
  const directorySize = bytes.readUInt32LE(endRecord + 12)
  const directoryOffset = bytes.readUInt32LE(endRecord + 16)
  if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== entryCount || entryCount === 0xffff
    || directorySize === 0xffffffff || directoryOffset === 0xffffffff
    || directoryOffset + directorySize > endRecord) return false

  const names = new Set()
  let cursor = directoryOffset
  const directoryEnd = directoryOffset + directorySize
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > directoryEnd || bytes.readUInt32LE(cursor) !== 0x02014b50) return false
    const flags = bytes.readUInt16LE(cursor + 8)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const extraLength = bytes.readUInt16LE(cursor + 30)
    const commentLength = bytes.readUInt16LE(cursor + 32)
    const compressedSize = bytes.readUInt32LE(cursor + 20)
    const uncompressedSize = bytes.readUInt32LE(cursor + 24)
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42)
    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (next > directoryEnd || flags & 1 || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) return false
    let name
    try {
      name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'ascii', { fatal: true }).decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    } catch {
      return false
    }
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) return false
    names.add(name)
    cursor = next
  }
  return cursor === directoryEnd && names.has('[Content_Types].xml') && names.has(requiredPart)
}

export function sanitizeMeetingAttachmentFilename(value) {
  const basename = String(value || '').replace(/\\/g, '/').split('/').pop() || ''
  const normalized = basename.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim()
  const filename = normalized.slice(0, 180)
  return filename && filename !== '.' && filename !== '..' ? filename : 'supporting-document'
}

export function validateMeetingAttachment(bytes, originalName, suppliedMimeType, maxBytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw Object.assign(new Error('Choose a non-empty supporting document.'), { statusCode: 400 })
  if (bytes.length > maxBytes) throw Object.assign(new Error('Supporting document exceeds the allowed upload size.'), { statusCode: 413 })

  const filename = sanitizeMeetingAttachmentFilename(originalName)
  const extension = path.extname(filename).toLowerCase()
  const format = formats.get(extension)
  if (!format) throw Object.assign(new Error('Supporting documents must be PDF, Word, Excel, PowerPoint, RTF or TXT files.'), { statusCode: 415 })

  const mimeType = String(suppliedMimeType || '').toLowerCase().split(';')[0].trim()
  if (!format.mimeTypes.includes(mimeType)) throw Object.assign(new Error('The supplied MIME type does not match the file extension.'), { statusCode: 415 })
  if (!format.validate(bytes)) throw Object.assign(new Error(`The file contents do not match the ${extension} format.`), { statusCode: 415 })

  return { filename, extension, mimeType: extension === '.rtf' ? 'application/rtf' : mimeType }
}

export function resolveMeetingAttachmentPath(root, meetingId, storedPath) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(meetingId))) {
    throw Object.assign(new Error('Invalid meeting attachment location.'), { statusCode: 400 })
  }
  const meetingRoot = path.resolve(root, meetingId)
  const target = path.resolve(storedPath)
  const relative = path.relative(meetingRoot, target)
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw Object.assign(new Error('Invalid meeting attachment location.'), { statusCode: 400 })
  }
  return target
}
