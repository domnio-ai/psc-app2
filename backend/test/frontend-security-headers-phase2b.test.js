import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const here=path.dirname(fileURLToPath(import.meta.url))

test('Nginx reports compatible security headers and keeps HSTS at the HTTPS edge',async()=>{
  const nginx=await fs.readFile(path.join(here,'..','..','nginx.conf'),'utf8')
  assert.match(nginx,/add_header X-Content-Type-Options "nosniff" always;/)
  assert.match(nginx,/add_header Referrer-Policy "strict-origin-when-cross-origin" always;/)
  assert.match(nginx,/add_header Permissions-Policy "camera=\*, microphone=\*, display-capture=\*, fullscreen=\*, autoplay=\*, geolocation=\(\), payment=\(\), usb=\(\), browsing-topics=\(\)" always;/)
  assert.match(nginx,/add_header X-Frame-Options "DENY" always;/)
  const policy=nginx.match(/add_header Content-Security-Policy-Report-Only "([^"]+)" always;/)?.[1]
  assert.ok(policy,'CSP starts in report-only mode pending review of browser violation reports')
  for(const directive of ["default-src 'self'","object-src 'none'","frame-ancestors 'none'","style-src 'self' 'unsafe-inline' https://fonts.googleapis.com","img-src 'self' data: blob:","font-src 'self' data: https://fonts.gstatic.com","connect-src 'self' https: wss:","worker-src 'self' blob:","frame-src 'self' https: blob:"]){assert.ok(policy.includes(directive),`missing compatible CSP directive: ${directive}`)}
  assert.doesNotMatch(nginx,/Strict-Transport-Security/,'this Nginx listener is HTTP; HSTS belongs at the confirmed HTTPS edge')
  const html=await fs.readFile(path.join(here,'..','..','index.html'),'utf8')
  const dockerfile=await fs.readFile(path.join(here,'..','..','Dockerfile'),'utf8')
  const source=await fs.readFile(path.join(here,'..','..','src','DocumentReader.tsx'),'utf8')
  assert.match(html,/fonts\.googleapis\.com/)
  assert.match(policy,/https:\/\/fonts\.googleapis\.com/)
  assert.match(policy,/https:\/\/fonts\.gstatic\.com/)
  assert.match(dockerfile,/ARG VITE_API_URL=\/api/)
  assert.match(policy,/connect-src 'self' https: wss:/)
  assert.match(source,/URL\.createObjectURL|srcDoc/)
  assert.match(policy,/worker-src 'self' blob:/)
})
