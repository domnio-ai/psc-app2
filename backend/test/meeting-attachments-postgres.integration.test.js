import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const databaseUrl=process.env.APP2_INTEGRATION_DATABASE_URL

if(!databaseUrl){
  test('meeting attachment PostgreSQL authorization integration coverage',{skip:'Set APP2_INTEGRATION_DATABASE_URL to an isolated disposable PostgreSQL test database.'},()=>{})
}else{
  const parsed=new URL(databaseUrl)
  if(parsed.hostname!=='127.0.0.1'||!/^\/app2_phase1_it_[a-f0-9]{16}$/.test(parsed.pathname)||!/^app2_phase1_it_[a-f0-9]{8}$/.test(decodeURIComponent(parsed.username))||process.env.DATABASE_URL!==databaseUrl){
    throw new Error('Meeting attachment integration tests require the dedicated loopback-only disposable PostgreSQL database.')
  }

  process.env.NODE_ENV='production'
  process.env.TRUST_PROXY_HOPS='0'
  process.env.JWT_SECRET='phase-two-b-meeting-integration-only-secret-not-for-production-001'
  process.env.FRONTEND_ORIGIN='https://integration.invalid'
  process.env.SMTP_ENABLED='false'
  process.env.SMTP_HOST=''
  process.env.SMTP_USER=''
  process.env.SMTP_PASSWORD=''
  process.env.SMTP_FROM=''
  process.env.MEETING_UPLOAD_DIR=await fs.mkdtemp(path.join(os.tmpdir(),'app2-meeting-attachments-it-'))

  const [{default:app},{db},{createToken}]=await Promise.all([
    import('../src/app.js'),import('../src/db.js'),import('../src/auth.js'),
  ])

  test('meeting document upload and download enforce authorization and safe headers',async t=>{
    const tag=randomBytes(8).toString('hex')
    const userIds=[]
    let meetingId=null
    let server
    let baseUrl
    try{
      await db.query('SELECT 1')
      const table=(await db.query("SELECT to_regclass('public.meeting_attachments') AS name")).rows[0].name
      assert.ok(table,'the isolated database must already have the meeting attachment migration applied')
      const insertUser=async(role,label)=>{
        const row=(await db.query(`INSERT INTO users(name,email,password_hash,role,division,active,token_version,must_change_password)
          VALUES($1,$2,'disposable-test-hash',$3,'Phase2B Integration',TRUE,0,FALSE) RETURNING id,name,email,role,token_version`,[
          `Phase 2B ${label} ${tag}`,`phase2b-${label}-${tag}@example.invalid`,role,
        ])).rows[0]
        userIds.push(row.id)
        return row
      }
      const owner=await insertUser('System Admin','owner')
      const participant=await insertUser('Researcher','participant')
      const outsider=await insertUser('Researcher','outsider')
      meetingId=(await db.query(`INSERT INTO meetings(title,start_at,created_by) VALUES($1,NOW()+INTERVAL '1 day',$2) RETURNING id`,[`Phase 2B attachment ${tag}`,owner.id])).rows[0].id
      await db.query(`INSERT INTO meeting_participants(meeting_id,user_id,participant_role) VALUES($1,$2,'Member')`,[meetingId,participant.id])
      const tokens=new Map([[owner.id,createToken(owner)],[participant.id,createToken(participant)],[outsider.id,createToken(outsider)]])
      server=app.listen(0,'127.0.0.1')
      await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject)})
      baseUrl=`http://127.0.0.1:${server.address().port}`

      const upload=async(token,name,mime,bytes)=>fetch(`${baseUrl}/api/meetings/${meetingId}/attachments`,{
        method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(name),'X-File-Type':mime},body:bytes,
      })
      await t.test('a meeting participant without management rights cannot upload',async()=>{
        const response=await upload(tokens.get(participant.id),'forbidden.pdf','application/pdf',Buffer.from('%PDF-1.7\n'))
        assert.equal(response.status,403)
      })
      await t.test('invalid content is rejected before storage',async()=>{
        const response=await upload(tokens.get(owner.id),'spoofed.pdf','application/pdf',Buffer.from('MZ executable'))
        assert.equal(response.status,415)
        const count=(await db.query('SELECT COUNT(*)::int AS count FROM meeting_attachments WHERE meeting_id=$1',[meetingId])).rows[0].count
        assert.equal(count,0)
      })

      const uploaded=await upload(tokens.get(owner.id),'..\\private\\agenda.pdf','application/pdf',Buffer.from('%PDF-1.7\nMeeting agenda\n%%EOF'))
      assert.equal(uploaded.status,201)
      const attachment=await uploaded.json()
      assert.equal(attachment.original_filename,'agenda.pdf')
      const persisted=(await db.query('SELECT stored_path,mime_type FROM meeting_attachments WHERE id=$1',[attachment.id])).rows[0]
      assert.ok(persisted.stored_path.startsWith(process.env.MEETING_UPLOAD_DIR))
      assert.equal(persisted.mime_type,'application/pdf')

      await t.test('an unrelated user cannot download a meeting attachment',async()=>{
        const response=await fetch(`${baseUrl}/api/meetings/${meetingId}/attachments/${attachment.id}/download`,{headers:{Authorization:`Bearer ${tokens.get(outsider.id)}`}})
        assert.equal(response.status,403)
      })
      await t.test('an authorised participant receives a safe attachment response',async()=>{
        const response=await fetch(`${baseUrl}/api/meetings/${meetingId}/attachments/${attachment.id}/download`,{headers:{Authorization:`Bearer ${tokens.get(participant.id)}`}})
        assert.equal(response.status,200)
        assert.match(response.headers.get('content-type')||'',/^application\/pdf/)
        assert.equal(response.headers.get('x-content-type-options'),'nosniff')
        assert.match(response.headers.get('content-disposition')||'',/filename="agenda\.pdf"/)
        assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from('%PDF-1.7\nMeeting agenda\n%%EOF'))
      })

      await t.test('oversized meeting supporting documents are rejected by the route parser',async()=>{
        const bytes=Buffer.alloc(18*1024*1024+1,0x41)
        const response=await upload(tokens.get(owner.id),'large.txt','text/plain',bytes)
        assert.equal(response.status,413)
      })
    }finally{
      if(server)await new Promise(resolve=>server.close(resolve))
      if(meetingId){
        await db.query('DELETE FROM audit_logs WHERE entity_id=$1',[meetingId]).catch(()=>{})
        await db.query('DELETE FROM meetings WHERE id=$1',[meetingId]).catch(()=>{})
      }
      if(userIds.length){
        await db.query('DELETE FROM audit_logs WHERE user_id=ANY($1::uuid[]) OR entity_id=ANY($2::text[])',[userIds,userIds]).catch(()=>{})
        await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[userIds]).catch(()=>{})
      }
      await db.end()
      const tempRoot=process.env.MEETING_UPLOAD_DIR
      if(tempRoot&&path.dirname(tempRoot)===os.tmpdir()&&path.basename(tempRoot).startsWith('app2-meeting-attachments-it-'))await fs.rm(tempRoot,{recursive:true,force:true})
    }
  })
}
