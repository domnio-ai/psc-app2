import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import JSZip from 'jszip'
import {protectedRawUploadPaths,installProtectedRawUploadHandling} from '../src/protected-upload-body.js'
import {resolveMeetingAttachmentPath,sanitizeMeetingAttachmentFilename,validateMeetingAttachment} from '../src/meeting-attachment-validation.js'

const here=path.dirname(fileURLToPath(import.meta.url))
const id='12345678-1234-4234-8234-123456789abc'
const makeZip=async part=>{
  const zip=new JSZip()
  zip.file('[Content_Types].xml','<Types/>')
  zip.file(part,'<Document/>')
  return zip.generateAsync({type:'nodebuffer'})
}
const legacyOffice=()=>{
  const bytes=Buffer.alloc(512)
  Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]).copy(bytes)
  bytes.writeUInt16LE(3,26);bytes.writeUInt16LE(0xfffe,28);bytes.writeUInt16LE(9,30)
  return bytes
}

test('meeting attachments accept valid supported formats using format-specific checks',async()=>{
  const valid=[
    [Buffer.from('%PDF-1.7\n%%EOF'),'agenda.pdf','application/pdf'],
    [await makeZip('word/document.xml'),'minutes.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    [await makeZip('xl/workbook.xml'),'budget.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    [await makeZip('ppt/presentation.xml'),'briefing.pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    [legacyOffice(),'memo.doc','application/msword'],
    [legacyOffice(),'ledger.xls','application/vnd.ms-excel'],
    [legacyOffice(),'slides.ppt','application/vnd.ms-powerpoint'],
    [Buffer.from('{\\rtf1\\ansi Agenda}'),'agenda.rtf','application/rtf'],
    [Buffer.from('Agenda text\nSecond line\n','utf8'),'agenda.txt','text/plain'],
  ]
  for(const [bytes,name,mime] of valid){
    const result=validateMeetingAttachment(bytes,name,mime,1024*1024)
    assert.equal(result.extension,path.extname(name))
    assert.equal(result.filename,name)
  }
})

test('meeting attachments reject spoofed MIME types, mismatched signatures and malformed Office packages',async()=>{
  const xlsx=await makeZip('xl/workbook.xml')
  const traversalZip=new JSZip()
  traversalZip.file('[Content_Types].xml','<Types/>')
  traversalZip.file('word/document.xml','<Document/>')
  traversalZip.file('../payload.exe','MZ')
  const unsafePackage=await traversalZip.generateAsync({type:'nodebuffer'})
  assert.throws(()=>validateMeetingAttachment(Buffer.from('MZ executable'),'invoice.pdf','application/pdf',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(Buffer.from('%PDF-1.7'),'invoice.pdf','text/plain',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(Buffer.from('%PDF-1.7'),'invoice.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(xlsx,'invoice.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(unsafePackage,'invoice.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(Buffer.from('not a package'),'invoice.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(Buffer.from('{\\rtf1 text}'),'invoice.rtf','application/pdf',1024),{statusCode:415})
  assert.throws(()=>validateMeetingAttachment(Buffer.from([0xff,0x00,0x01]),'notes.txt','text/plain',1024),{statusCode:415})
})

test('meeting attachment validation enforces size and sanitizes path-like filenames',()=>{
  assert.throws(()=>validateMeetingAttachment(Buffer.from('%PDF-1.7xx'),'large.pdf','application/pdf',5),{statusCode:413})
  assert.equal(sanitizeMeetingAttachmentFilename('..\\..\\secret\u0000.pdf'),'secret_.pdf')
  const sanitized=sanitizeMeetingAttachmentFilename('C:\\private\\minutes.pdf')
  assert.equal(sanitized,'minutes.pdf')
  assert.ok(!sanitized.includes('/')&&!sanitized.includes('\\'))
})

test('meeting attachment stored paths must remain inside the matching meeting directory',()=>{
  const root=path.resolve('isolated-uploads')
  const safe=path.join(root,id,'attachments','one.pdf')
  assert.equal(resolveMeetingAttachmentPath(root,id,safe),safe)
  assert.throws(()=>resolveMeetingAttachmentPath(root,id,path.join(root,'..','outside.pdf')),{statusCode:400})
  assert.throws(()=>resolveMeetingAttachmentPath(root,'..',safe),{statusCode:400})
})

test('meeting upload auth gates run before parsers and attachment routes retain access checks',async()=>{
  const calls=[]
  const app={use:(routePath,middleware)=>calls.push({routePath,middleware})}
  const authenticate=()=>{}
  const genericParser=()=>{}
  const meetingParser=()=>{}
  installProtectedRawUploadHandling(app,{authenticate,parser:genericParser,parserByPath:{'/api/meetings/:id/attachments':meetingParser}})
  const authCount=protectedRawUploadPaths.length
  assert.ok(calls.slice(0,authCount).every(call=>call.middleware===authenticate))
  const meetingParserUse=calls.find(call=>call.routePath==='/api/meetings/:id/attachments'&&call.middleware===meetingParser)
  assert.ok(meetingParserUse)
  const routes=await fs.readFile(path.join(here,'..','src','meetings','meetings-routes.js'),'utf8')
  assert.match(routes,/app\.post\('\/api\/meetings\/:id\/attachments',authenticate,async\(req,res,next\)=>\{let storedPath=null;try\{\s*await requireManage\(req,req\.params\.id\)/)
  assert.match(routes,/app\.get\('\/api\/meetings\/:id\/attachments\/:attachmentId\/download',authenticate,async\(req,res,next\)=>\{try\{\s*await requireAccess\(req,req\.params\.id\)/)
  assert.match(routes,/app\.delete\('\/api\/meetings\/:id\/attachments\/:attachmentId',authenticate,async\(req,res,next\)=>\{try\{\s*await requireManage\(req,req\.params\.id\)/)
})
