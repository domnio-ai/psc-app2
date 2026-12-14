// Task reports written before live documents become live documents (Task 11).
//
//   npm run migrate:task-reports              dry run: converts and checks, writes nothing
//   npm run migrate:task-reports -- --apply   creates the documents
//
// Safe to run again: a task that already has a live document is skipped. Problems (text that
// differs after conversion, images the editor cannot hold, failures) are listed in
// backend/diagnostics/task-report-migration-<timestamp>.json; those documents are still created,
// and their first version (the original stored HTML) carries a migration_flag note.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from '../src/db.js'
import { runTaskReportMigration } from '../src/live-documents/task-report-migration.js'

const args = process.argv.slice(2)
const unknown = args.filter((arg) => !['--apply', '--dry-run'].includes(arg))
if (unknown.length || (args.includes('--apply') && args.includes('--dry-run'))) {
  console.error('Usage: migrate-task-reports-to-live-documents.js [--dry-run | --apply]')
  process.exit(2)
}
const apply = args.includes('--apply')
const diagnosticsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'diagnostics')

try {
  let done = 0
  const result = await runTaskReportMigration({
    apply,
    diagnosticsDir,
    log: () => {
      done += 1
      if (done % 50 === 0) console.log(`  ${done} tasks…`)
    },
  })
  console.log(`Task report migration (${result.mode})`)
  console.log(`  tasks with report content and no live document: ${result.candidates}`)
  console.log(`  ${apply ? 'documents created' : 'documents that would be created'}: ${apply ? result.created : result.candidates - result.skipped.length - result.failed.length}`)
  console.log(`  images moved to assets: ${result.assets}`)
  console.log(`  flagged (see the diagnostics file): ${result.flagged.length}`)
  console.log(`  skipped (no owner): ${result.skipped.length}`)
  console.log(`  failed: ${result.failed.length}`)
  if (result.existed) console.log(`  created meanwhile by someone opening the report: ${result.existed}`)
  if (result.diagnosticsFile) console.log(`  diagnostics: ${result.diagnosticsFile}`)
  process.exitCode = result.failed.length ? 1 : 0
} finally {
  await db.end()
}
