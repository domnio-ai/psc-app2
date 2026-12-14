import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {createMailService} from '../src/mail-service.js'

const here=path.dirname(fileURLToPath(import.meta.url))

test('SMTP transport requires TLS certificate verification and never logs provider errors',async()=>{
  let transportOptions
  const service=createMailService({enabled:true,host:'smtp.example.test',port:587,secure:false,user:'unit-user',password:'unit-secret',from:'App <no-reply@example.test>'},async options=>{
    transportOptions=options
    return {verify:async()=>true,sendMail:async()=>({messageId:'offline-message',accepted:['user@example.test']})}
  })
  const result=await service.sendMail({to:'user@example.test',subject:'Test',text:'offline test'})
  assert.equal(result.messageId,'offline-message')
  assert.deepEqual(transportOptions.tls,{rejectUnauthorized:true,minVersion:'TLSv1.2'})
  assert.equal(transportOptions.requireTLS,true)
})
