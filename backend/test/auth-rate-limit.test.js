import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Behavioural limiter coverage lives in auth-security-phase2a.test.js (PostgreSQL-backed store).
test('Docker Nginx proxy hops are explicitly trusted for client IP rate limiting', async () => {
  const [app, config, trainingCompose, productionCompose] = await Promise.all([
    readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/config.js', import.meta.url), 'utf8'),
    readFile(new URL('../../docker-compose.yml', import.meta.url), 'utf8'),
    readFile(new URL('../../docker-compose.production.yml', import.meta.url), 'utf8'),
  ])
  assert.match(config, /TRUST_PROXY_HOPS\|\|0/)
  assert.match(config, /TRUST_PROXY_HOPS must be an integer/)
  assert.match(app, /if\(config\.trustProxyHops>0\)app\.set\('trust proxy',config\.trustProxyHops\)/)
  assert.match(trainingCompose, /TRUST_PROXY_HOPS: "1"/)
  assert.match(productionCompose, /TRUST_PROXY_HOPS: "1"/)
})
