import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const baseline = {
  id: 'baseline:src/schema.sql',
  file: 'src/schema.sql',
  sha256: '7BD3DD034674D4693E343184087609DBA7424A6C4F2451204B7B8A9BDC2F346F',
}

export const migrationSources = [
  ['005_direct_task_reports.sql', 'F911B2FFD6E393CEDC5C968DD66B4507D8B635EE2A7626502BE49F3EE22E1316'],
  ['007_document_provenance.sql', '8E7C5548887E0D294CFC3021606D43811C900FEDB61D945E84FC1C4A40C7DE21'],
  ['017_assignment_report_sources.sql', '74228E48FF23F15D575FC9519A79A0FF12F5B85B069AEB6C361661673F13ABDA'],
  ['018_assignment_report_imports.sql', 'A855A8712EBF51209B238243CD4AE93D91B1E6C307612B62D2E86B59E794E52B'],
  ['019_research_reviewers_assignments.sql', '8B810D0715099070FFC3C3FB63B95324C92D39FE7C67D5750C0339A5A80667DF'],
  ['020_external_research_imports.sql', 'CA915FBE1005238DC874B9738F68AC733E2D422FC3194C7702680BE7B925B511'],
  ['037_notification_priority_email_reminders.sql', '4D473544EFA05034A7A506CF6ABCD30A662F17B2AB9BA53F5C049627DAD98CB3'],
  ['038_notification_smart_accuracy_population.sql', 'F4892334790545D36735A3DAE5D5419AEC620F83AEFD7EBEFD1E014E35CE5413'],
  ['039_task_request_notification_review_category.sql', '9AE62F1A463582164DF59C226D38ED6F95EB8DBD2238CA0D8659474C1378F025'],
  ['044_users_leave_management.sql', '6E4107342F6B850CFF6C48E3710E386141754888A079175B7CB1DB4FAAF1B6B1'],
  ['20261125_01_leave_request_attachments.sql', 'CBBC60FF680586EB2C2EC5B0C61DB1FCC317CF3332C1A06D3CE011EB48ED632D'],
  ['20260915_task_report_blank_content_v1092.sql', 'B64A3C5D47F17D5894EE1FBC447E2061A680CA84A8F4946698E281389CA3B91B'],
  ['20260916_meeting_schedule_approval_r1.sql', '943AA9587D833863BBE61A40EB15FF62B2BA653A3102DE8AD75FC36A8287D581'],
  ['20261125_02_notice_audience_acknowledgements.sql', '13642CD5D6128BD1823BC76A548898E83843D721921B4DE6D6A1B2280A264887'],
  ['20261125_03_meeting_action_task_links.sql', '3B5A47B576194371927A67AB43D4F21C756F52E326F3BFED462E1251D06C67AF'],
  ['20261125_04_public_holiday_calendar.sql', 'C77F2DBD5E9A44DD3C3A94B09AE5963A36EC5128BECFE09B093C0818A96A5499'],
  ['20261126_research_milestone_task_links.sql', '7D8CA2A95F4A7AF8064340BB23A463C23F552753A72F2CE31B4B72087440C9B4'],
  ['20261121_01_auth_rate_limit_buckets.sql', 'E6541486E9A1B17103128D8AE456E36393D7ED43B17CC6E805E1A680C7D80DF7'],
  ['20261202_01_report_recommendations.sql', '0398D354E74F3FD8E25110E3EBC7A0175AF6A77056EDD9C39D661AC4AFA0CC16'],
  ['20261202_02_research_proposals.sql', 'F8F73C217D2C42FAA411FCF407399082400426576BC2C5DE5763CFE0B9D5C2AD'],
  ['20261202_03_report_comments.sql', 'B766F2E64F9E4E8DC481734EEB47AED246FA650350432F2729C115121908746D'],
  ['20261202_04_research_requests.sql', '3E312FA3ACA93F746148FD60175A8633F46DF3CDDEDFD8C1F1240941A7EE230A'],
  ['20261202_05_work_plan_targets.sql', 'E64F9D15A75B2A4DEFFAFAE46CD21C489EBA591BBEC1860A8A2DF0ED459D124D'],
  ['20261202_06_reference_library.sql', 'B5B22405694DBC0C98C79AC476A6B72A5FC67EC7574FCD817CBE5EB2A9D64A49'],
  ['20261203_01_research_instruments.sql', '3DB92B583CF97CEE5C4AB24B947FE548F0F7EFDF21544F5D1CC43929514E8A50'],
  ['20261203_02_project_budgets.sql', '25B491DF075B1A42AF76A085090226E71E4D402B0206B21E95B95979432BC58A'],
  ['20261203_03_staff_training.sql', '11A26A35634C352E0E6AB8E68E3DBB7F493D088D8D648A25E6E2906C58174CA9'],
  ['20261207_01_psc_uwazi_theme.sql', '10DF3A65D0B8915822971F12FDB1BB657E7B4C04DF8275F8FD2AB619AFD0B69D'],
  ['20261207_01_live_documents.sql', 'F91892B27401B1B364A8FF45C21314B791C6766978F49A9DF1D2B337D400F9C8'],
  ['20261208_01_snapshot_template.sql', '38245B4D8373977B7B53DB81B558F0165E3ED131DB4B5E3FCCCA1D467603147D'],
  ['20261208_02_snapshot_note.sql', '627B53C0DD7474B84084F148D9674B930F5ABAA4AA73A50C0368BF8556639A26'],
  ['20261208_10_psc_uwazi_default.sql', '71BE069B6AB340A7A53889CE3CA7EA71D52CE74216A934DA6A9DB792D42A79F4'],
  ['20261209_01_assignment_report_documents.sql', '209541ED4AFAA7F94D5F6A34A6B3FCC4D5ECE0CB30A8ED470E8E880A3F3A0851'],
  ['20261209_01_report_recall.sql', '6760CE6420517ED0A20DA1E119D41AA07ECDA786FC3C3892BF2AD4CEA2CBAD19'],
  ['20261209_02_research_report_documents.sql', 'C0C1A3ED34D6D531572103CDE6A11A191F8F7F2C06F9E4F45451DB2B06547B2A'],
  ['20261209_03_meeting_minutes_documents.sql', 'E034167C88CF4F2724E8F9F37F1D0694DC1E7FAC4141FA2FB7AAAC15C3BB977B'],
  ['20261209_04_memos.sql', '3C2660EAD384E5257617F238CD117E33321B7B006E744917E0EBEF7622B5D23D'],
  ['20261209_05_document_review_workflow.sql', '7E9DFB3F09A3B8F66BD4E2551F57F9EA89E2BFF8A8E00314FB61C862DF767075'],
  ['20261209_06_notification_brief.sql', '811784234017C8063D4D5FFA9FA62B19AD06A8D60C8BD3520BDE86BBF8E129AF'],
  ['20261212_01_generated_document_rejected_status.sql', '7CA60F134A9CA1180DF6A15554F1EADDF7FCAB7BB012B0316585E3C7C137250B'],
  ['20261212_02_research_oversight.sql', 'F5F50062CF6E2FB480D2CB63596A352B5EDE6EF05E43E72C3FA3081C626D6AD8'],
  ['20261212_03_research_source_values.sql', '16A25F48360DB4E7156757B051B7D5013B141EB6FE10A0673701492C52E89233'],
  ['20261212_04_live_report_draft_sync.sql', '70260C066E56B3D11642F2A0E9AA4DB9EA26A22F9224484C1139879E30AF613B'],
  ['20261212_05_template_editing.sql', 'D81EE2F497D6EBDF2DF48263815163E7BC3C6F07620AD800A45C8F9CCC01D7F4'],
  ['20261212_06_public_research_submissions.sql', 'B4280CAFD492E7610E8F83BE60CC6E0889DCBF3F2FF1001AB5BDC97FC91E3AF2'],
  ['20261212_07_section_word_count.sql', '9C51E332F5BAAEE630CB43567054B3FF6E7086E6BF098639A854676F9D945D2C'],
  ['20261213_01_public_feedback.sql', '0BCA3F8C2F341C358D90E6F836B75A48E65865F5D7BDA6CD4CDB068139853523'],
  ['20261213_02_public_feedback_handling.sql', 'F64FC218DA8BF17360C0523E171A99429621DB8D02A0A52539C38A0E14E18D77'],
  ['20261213_03_onboarding.sql', 'EFE7898BDC30BA696E8BB6D26897532F88378BE31F41F8C377E7E0D3CB879475'],
  ['20261213_04_public_feedback_handler.sql', 'D7F3D9592F874F9F42ECCBC0531B73CFF49744B89A459D39F018437FE906DEC6'],
  ['20261213_05_anonymous_feedback.sql', '93C0D2DA56F6D02A813B43128D995A704C2CC3A429F252E2A1AF3061025F29AE'],
  ['20261213_06_handles_public_feedback.sql', '87548A7F3FE9D1F4C7BE1D1698AC706E05742B486DCA59BDBDF8B040959F505D'],
  ['20261214_01_public_tracking_code.sql', '8D09ED62476E48693E7E87120977BE1339DCEB7E94FA3D0B120120B67C1DAD94'],
].map(([file, sha256]) => ({ id: `migration:${file}`, file: `migrations/${file}`, sha256 }))

export const embeddedMeetingMigration = {
  id: 'migration:meetings-v2-live-conference',
  file: 'src/meetings/migrate-v2.js',
  sha256: 'EDAAD63685F2C6B304CDCF5003650A36A287931661E25661969D23329C56FC9E',
}

async function readPinnedSource(entry, root) {
  const original = await fs.readFile(path.join(root, entry.file), 'utf8')
  const source = original.replace(/\r\n/g, '\n')
  const actualLf = createHash('sha256').update(source, 'utf8').digest('hex').toUpperCase()
  const actualCrlf = createHash('sha256').update(source.replace(/\n/g, '\r\n'), 'utf8').digest('hex').toUpperCase()
  if (actualLf !== entry.sha256 && actualCrlf !== entry.sha256) {
    throw new Error(`Pinned migration source changed: ${entry.file}`)
  }
  return source
}

export function unwrapTransaction(sql) {
  const lines = sql.split(/\r?\n/)
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines.at(-1).trim()) lines.pop()
  const controls = []
  lines.forEach((line, index) => {
    if (/^\s*(BEGIN|COMMIT);\s*$/i.test(line)) controls.push({ index, command: line.trim().toUpperCase() })
  })
  if (controls.length === 0) return sql
  if (controls.length !== 2 || controls[0].index !== 0 || controls[0].command !== 'BEGIN;'
    || controls[1].index !== lines.length - 1 || controls[1].command !== 'COMMIT;') {
    throw new Error('Migration contains an unsupported transaction wrapper.')
  }
  lines.splice(controls[1].index, 1)
  lines.splice(controls[0].index, 1)
  return lines.join('\n')
}

export async function loadProductionMigrationPlan(root = backendRoot) {
  const baselineSql = await readPinnedSource(baseline, root)
  const migrations = []
  for (const entry of migrationSources) {
    migrations.push({ ...entry, sql: unwrapTransaction(await readPinnedSource(entry, root)) })
  }

  const embeddedSource = await readPinnedSource(embeddedMeetingMigration, root)
  const sqlMatch = embeddedSource.match(/const sql=`([\s\S]*?)`\s*\ntry\s*\{/)
  if (!sqlMatch) throw new Error('Pinned meeting migration SQL could not be extracted.')
  migrations.push({ ...embeddedMeetingMigration, sql: unwrapTransaction(sqlMatch[1]) })

  return { baselineSql, migrations }
}
