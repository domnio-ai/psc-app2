import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { baseline, loadProductionMigrationPlan, migrationSources, unwrapTransaction } from '../src/production-migration-plan.js'

test('production migration manifest matches its pinned PostgreSQL 17 audit sources', async () => {
  const plan = await loadProductionMigrationPlan()
  const actualBaselineLf = createHash('sha256').update(plan.baselineSql, 'utf8').digest('hex').toUpperCase()
  const actualBaselineCrlf = createHash('sha256').update(plan.baselineSql.replace(/\n/g, '\r\n'), 'utf8').digest('hex').toUpperCase()

  assert.ok([actualBaselineLf, actualBaselineCrlf].includes(baseline.sha256), 'baseline pin must match an LF or CRLF representation')
  assert.equal(plan.migrations.length, migrationSources.length + 1)
  const migrationIds = plan.migrations.map(({ id }) => id)
  assert.equal(new Set(migrationIds).size, migrationIds.length, 'production migration IDs must be unique')
  assert.equal(migrationIds.filter((id) => id === 'migration:20261125_03_meeting_action_task_links.sql').length, 1)
  assert.deepEqual(
    plan.migrations.map(({ id }) => id),
    [...migrationSources.map(({ id }) => id), 'migration:meetings-v2-live-conference'],
  )
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261125_01_leave_request_attachments.sql'))
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261125_02_notice_audience_acknowledgements.sql'))
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261125_03_meeting_action_task_links.sql'))
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261125_04_public_holiday_calendar.sql'))
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261121_01_auth_rate_limit_buckets.sql'))
  assert.ok(plan.migrations.some(({ id }) => id === 'migration:20261201_01_psc_gold_theme.sql'))
  assert.ok(plan.migrations.every(({ sql }) => sql.trim().length > 0))
})

test('production migration envelope is removed only when balanced at file boundaries', () => {
  assert.equal(unwrapTransaction('BEGIN;\nSELECT 1;\nCOMMIT;'), 'SELECT 1;')
  assert.throws(() => unwrapTransaction('SELECT 1;\nCOMMIT;'), /unsupported transaction wrapper/)
  assert.equal(unwrapTransaction('DO $$ BEGIN PERFORM 1; END $$;'), 'DO $$ BEGIN PERFORM 1; END $$;')
})

test('production migration runner loads the verified baseline SQL before applying migrations',()=>{
  const runner=readFileSync(new URL('../src/migrate-production.js',import.meta.url),'utf8')
  assert.match(runner,/const \{ baselineSql, migrations \} = await loadProductionMigrationPlan\(\)/)
  assert.match(runner,/await client\.query\(baselineSql\)/)
})

test('production migration runner explicitly loads and executes the verified baseline', async () => {
  const runner = await readFile(new URL('../src/migrate-production.js', import.meta.url), 'utf8')
  assert.match(runner, /const \{ baselineSql, migrations \} = await loadProductionMigrationPlan\(\)/)
  assert.match(runner, /await client\.query\(baselineSql\)/)
  assert.match(runner, /baseline\.sha256/)
})
