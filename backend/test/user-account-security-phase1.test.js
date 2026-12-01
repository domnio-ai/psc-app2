import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {officialEmailSchema,assertUniqueAccountEmail} from '../src/users/user-email.js'
import {canManageUserInScope} from '../src/scope.js'

const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8')
const ui=readFileSync(new URL('../../src/App.tsx',import.meta.url),'utf8')
const api=readFileSync(new URL('../../src/api.ts',import.meta.url),'utf8')

test('official account email is validated, trimmed and normalized to lowercase',()=>{
  assert.equal(officialEmailSchema.parse('  PERSON@Example.GOV  '),'person@example.gov')
  assert.equal(officialEmailSchema.safeParse('not-an-email').success,false)
})

test('duplicate account email is rejected with a useful conflict and update can exclude its own account',async()=>{
  const calls=[]
  const client={async query(sql,values){calls.push({sql,values});return {rowCount:values[1]?'0':1}}}
  await assert.rejects(assertUniqueAccountEmail(client,'person@example.gov'),error=>error.code==='USER_EMAIL_CONFLICT'&&error.statusCode===409&&/already exists/.test(error.message))
  await assert.doesNotReject(assertUniqueAccountEmail(client,'person@example.gov','11111111-1111-4111-8111-111111111111'))
  assert.deepEqual(calls.map(call=>call.values[1]),[null,'11111111-1111-4111-8111-111111111111'])
})

test('user list API never selects a password hash or plaintext password',()=>{
  const start=app.indexOf("app.get('/api/users'")
  const end=app.indexOf("app.post('/api/users'",start)
  const route=app.slice(start,end)
  assert.match(route,/SELECT u\.id,u\.name,u\.email,u\.role/)
  assert.doesNotMatch(route,/password_hash|temporary_password|temporaryPassword/)
})

test('email editing is ID-targeted, scoped, normalized, duplicate checked, and audited transactionally',()=>{
  const start=app.indexOf("app.patch('/api/users/:id'")
  const end=app.indexOf("app.patch('/api/users/:id/role'",start)
  const route=app.slice(start,end)
  assert.match(route,/canManageUser\(req\.user,req\.params\.id\)/)
  assert.match(route,/email:officialEmailSchema/)
  assert.match(route,/await transaction\(async client=>/)
  assert.match(route,/assertUniqueAccountEmail\(client,req\.validated\.email,req\.params\.id\)/)
  assert.match(route,/WHERE id=\$8/)
  assert.match(route,/req\.params\.id\]\)/)
  assert.match(route,/USER_UPDATED'[\s\S]*previousEmail:current\.email,email:row\.email/)
  assert.match(route,/error\.code==='23505'\|\|error\.code==='USER_EMAIL_CONFLICT'/)
})

test('email edit access is limited to management roles and their target scope',()=>{
  const start=app.indexOf("app.patch('/api/users/:id'")
  const end=app.indexOf("app.patch('/api/users/:id/role'",start)
  const route=app.slice(start,end)
  assert.match(route,/authorize\('System Admin','Director','Deputy Director','Assistant Director'\)/)
  assert.match(route,/canManageUser\(req\.user,req\.params\.id\)/)
  assert.match(route,/if\(!await canManageUser[\s\S]*return res\.status\(403\)/)
})

test('scoped managers can update a subordinate email but cannot update an out-of-scope account',()=>{
  const deputy={id:'deputy',role:'Deputy Director'}
  const assistant={id:'assistant',role:'Assistant Director'}
  assert.equal(canManageUserInScope(deputy,'researcher',['deputy','researcher']),true)
  assert.equal(canManageUserInScope(deputy,'other-team-user',['deputy','researcher']),false)
  assert.equal(canManageUserInScope(assistant,'researcher',['assistant','researcher']),true)
  assert.equal(canManageUserInScope(assistant,'other-team-user',['assistant','researcher']),false)
  assert.equal(canManageUserInScope({id:'researcher',role:'Researcher'},'other-user',['researcher']),false)
})

test('email update stays aligned across user list, login lookup, API refresh, and displayed account rows',()=>{
  assert.match(app,/WHERE lower\(u\.email\)=lower\(\$1\)/)
  assert.match(app,/SELECT u\.id,u\.name,u\.email,u\.role,u\.division/)
  assert.match(app,/email:officialEmailSchema/)
  assert.match(ui,/setUserRows\(await api\.users\(token\)\)/)
  assert.match(ui,/member\.email/)
  assert.match(api,/updateUser:[\s\S]*`\/users\/\$\{id\}`/)
})

