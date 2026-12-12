// Board demonstration data for APP2 (local and test databases only).
//
//   npm run demo:reset -- --yes      delete all work, then create the demonstration data
//   npm run demo:reset -- --seed     add the demonstration data without deleting anything
//
// Kept: staff accounts (and their passwords), report templates and reference settings.
// Deleted: every assignment, task, report, research project, meeting, memo, message, notification,
// repository document, uploaded file and audit entry.
//
// The data is created through the running API (default http://127.0.0.1:8000/api), acting as
// each member of staff, so every record passes the same checks and workflow as real use. Report
// text is written straight into each live document, as if typed, and credited to its authors.
// Stop the collab server first, or restart it afterwards, so no editor holds an older copy.
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../src/config.js'
import { db, query, transaction } from '../src/db.js'
import { createToken } from '../src/auth.js'
import { htmlToJson, jsonToYdocState } from '../src/live-documents/render.js'
import { sectionHtml } from '../src/live-documents/task-report-migration.js'
import {
  getOrCreateAssignmentReportDocument,
  getOrCreateResearchReportDocument,
  insertTaskReportDocument,
  overwriteDocumentState,
  storeDocumentState,
} from '../src/live-documents/document-service.js'

const args = new Set(process.argv.slice(2))
const wipe = args.has('--yes')
const seedOnly = args.has('--seed')
const API = (process.env.DEMO_API_URL || 'http://127.0.0.1:8000/api').replace(/\/$/, '')

if (!wipe && !seedOnly) {
  console.error('Usage: npm run demo:reset -- --yes   (delete all work, then seed)\n       npm run demo:reset -- --seed  (seed only)')
  process.exit(2)
}
const dbHost = new URL(config.databaseUrl).hostname
if (config.environment === 'production' || !['localhost', '127.0.0.1', '::1', 'db', 'postgres'].includes(dbHost)) {
  console.error(`Refusing to run against ${dbHost} (${config.environment}): demo data is for local and test databases only.`)
  process.exit(2)
}

// ---------------------------------------------------------------------------------------------
// 1. Delete all work
// ---------------------------------------------------------------------------------------------
const KEEP = new Set([
  'users', 'user_preferences',
  'document_templates', 'document_categories', 'leave_types', 'repository_retention_schedules',
  'system_settings', 'repository_record_sequences',
])

async function deleteAllWork() {
  const tables = (await query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1",
  )).rows.map((row) => row.table_name).filter((name) => !KEEP.has(name) && !/^users_role_backup_/.test(name))
  // No CASCADE: if a kept table ever points at a cleared one, this fails instead of emptying it.
  await query(`TRUNCATE ${tables.map((name) => `"${name}"`).join(', ')} RESTART IDENTITY`)
  await query('UPDATE repository_record_sequences SET last_value=0').catch(() => {})
  const uploads = path.resolve(config.uploadDir)
  let files = 0
  if (fs.existsSync(uploads)) {
    for (const entry of fs.readdirSync(uploads)) {
      fs.rmSync(path.join(uploads, entry), { recursive: true, force: true })
      files += 1
    }
  }
  console.log(`Deleted the work in ${tables.length} tables and ${files} upload entries; kept ${[...KEEP].join(', ')}.`)
}

// ---------------------------------------------------------------------------------------------
// 2. Helpers
// ---------------------------------------------------------------------------------------------
const people = new Map()
async function person(name) {
  if (people.has(name)) return people.get(name)
  const row = (await query(
    'SELECT * FROM users WHERE name=$1 AND active ORDER BY supervisor_id IS NULL, created_at LIMIT 1', [name],
  )).rows[0]
  if (!row) throw new Error(`No active account named ${name}.`)
  people.set(name, row)
  return row
}

async function api(user, method, url, body) {
  const response = await fetch(`${API}${url}`, {
    method,
    headers: { Authorization: `Bearer ${createToken(user, '15m')}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? (() => { try { return JSON.parse(text) } catch { return text } })() : null
  if (!response.ok) throw new Error(`${user.name}: ${method} ${url} -> ${response.status} ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 400)}`)
  return data
}

const day = (offset) => {
  const date = new Date(Date.now() + offset * 86400000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}
const isoDay = (value) => (value ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value)) : null)
const p = (...paragraphs) => paragraphs.map((text) => `<p>${text}</p>`).join('')
const ul = (...items) => `<ul>${items.map((text) => `<li>${text}</li>`).join('')}</ul>`
const NOTE = '<p><em>Illustrative content prepared to demonstrate APP2; figures are not official statistics.</em></p>'
const stateFrom = (sections) => jsonToYdocState(htmlToJson(sections.map(([title, body]) => sectionHtml(title, body)).join('')))

async function template(key) {
  const row = (await query('SELECT id FROM document_templates WHERE template_key=$1 AND active', [key])).rows[0]
  if (!row) throw new Error(`Template ${key} is missing.`)
  return row.id
}

/**
 * Writes a live document as people do: the author writes the opening sections and each co-author
 * adds the next one, so every co-author's edit changes the text and is credited (Co-author).
 */
async function writeTogether(documentId, sections, author, coAuthors = []) {
  const authorShare = Math.max(1, sections.length - coAuthors.length)
  const writers = [author, ...coAuthors]
  for (const [index, writer] of writers.entries()) {
    // Each state built here is a separate document, and a store merges it with what is saved,
    // which would repeat the sections. So the text is replaced with the longer version, then the
    // saved state is stored once more under the writer, which changes nothing but records the
    // writer's edit for the report credit, as the collab server does for typed edits.
    await overwriteDocumentState(documentId, stateFrom(sections.slice(0, authorShare + index)), writer.id)
    const saved = (await query('SELECT ydoc FROM document_state WHERE document_id=$1', [documentId])).rows[0]?.ydoc
    await storeDocumentState(documentId, saved, [writer.id])
  }
}

/** Starts a task report on the task-report template and writes it (see writeTogether). */
async function writeTaskReport(taskId, owner, sections, coAuthors = []) {
  const templateId = await template('task-standard-report')
  const { document } = await transaction((client) => insertTaskReportDocument(client, taskId, { templateId, createdBy: owner.id, state: stateFrom(sections.slice(0, 1)) }))
  await writeTogether(document.id, sections, owner, coAuthors)
  return document.id
}

const steps = []
async function step(label, work) {
  try {
    const result = await work()
    steps.push(`  ok   ${label}`)
    return result
  } catch (error) {
    steps.push(`  FAIL ${label}: ${error.message}`)
    return null
  }
}

// ---------------------------------------------------------------------------------------------
// 3. The demonstration
// ---------------------------------------------------------------------------------------------
async function seed() {
  const director = await person('Dr. Kiprono Philemon')
  const deputy = await person('Mr. Samuel Wokuti')
  const ad = await person('Ms. Stephanie Ndiku')
  const ali = await person('Mr. Ali Bonea')
  const emily = await person('Ms. Emily Kerubo')
  const korir = await person('Mr. Dennis Korir')
  const joy = await person('Ms. Joy Wairumbi')
  const joshua = await person('Mr. Joshua Mutinda')
  const rukia = await person('Ms. Rukia Yakub')
  const simon = await person('Mr. Simon Kiprop')
  const salome = await person('Ms. Salome Jemurgor')
  const nicholas = await person('Mr. Nicholas Awitty')
  const kipsigei = await person('Mr. Dennis Kipsigei')
  const juma = await person('Mr. Juma Said')
  const bokayo = await person('Ms. Bokayo Hoko')
  void director

  const newAssignment = (body, members) => api(ad, 'POST', '/assignments', {
    division: 'Research Department', priority: 'Normal', startDate: day(0), expectedOutput: 'Final Assignment Report',
    ...body, memberIds: members.map((member) => member.id),
  })
  // Every task is created with its brief (purpose and description of the work), as the server requires.
  const TASK_BRIEFS = {
    'Map the Manual against current legislation and circulars': ['Show which provisions are out of date.', 'Compare each chapter of the Manual with current law and the HR circulars issued since 2016.'],
    'Survey HR officers on how the Manual is used': ['Understand where officers find the Manual unclear.', 'Run an online questionnaire for HR officers in ministries and state departments and summarise the results.'],
    'Benchmark against two comparable public services': ['Learn from how comparable public services organise their HR manuals.', 'Review the published HR manuals of two comparable public services and compare structure and coverage.'],
    'Analyse the compliance returns': ['Measure how far institutions comply with the values and principles.', 'Analyse the compliance returns submitted by institutions and summarise the scores by value and principle.'],
    'Verify a sample of returns through field visits': ['Check that what institutions report matches practice.', 'Visit a sample of institutions and verify the evidence behind their compliance returns.'],
    'Tracer study of former interns': ['Find out what happened to former interns after the programme.', 'Trace a sample of former interns and record their employment outcomes and views of the programme.'],
    'Inventory of recruitment systems in use': ['Know which recruitment systems institutions already use.', 'List the recruitment and selection systems in use across institutions, with what each one covers.'],
    'Review data protection requirements for online recruitment': ['Make sure online recruitment meets data protection law.', 'Review the Data Protection Act, 2019 and Commission procedures for what online recruitment must provide.'],
  }
  const newTask = (assignmentId, owner, body) => {
    const [purpose, description] = TASK_BRIEFS[body.title] || []
    return api(ad, 'POST', `/assignments/${assignmentId}/tasks`, {
      ownerId: owner.id, reviewerId: ad.id, startDate: day(0), priority: 'Normal',
      taskPurpose: purpose, description, ...body,
    })
  }
  const start = (assignmentId, taskId, owner) => api(owner, 'PATCH', `/assignments/${assignmentId}/tasks/${taskId}`, {
    ...TASK_KEEP, status: 'In Progress', progress: 40,
  })
  let TASK_KEEP = {}
  const loadTask = async (taskId) => (await query('SELECT * FROM assignment_tasks WHERE id=$1', [taskId])).rows[0]
  const keepFields = (task) => ({
    title: task.title, description: task.description || '', ownerId: task.owner_id, priority: task.priority,
    startDate: isoDay(task.start_date), dueDate: isoDay(task.due_date), expectedContribution: task.expected_contribution || '', taskPurpose: task.task_purpose || '',
    specificInstructions: task.specific_instructions || '', expectedOutput: task.expected_output || 'Task Report', reviewerId: task.reviewer_id,
  })
  const submit = (assignmentId, taskId, owner) => api(owner, 'PATCH', `/assignments/${assignmentId}/tasks/${taskId}/contribution`, {
    contributionStatus: 'Ready for Integration',
  })
  const approve = (assignmentId, taskId, comments) => api(ad, 'POST', `/assignments/${assignmentId}/tasks/${taskId}/contribution-review`, {
    decision: 'Approved', comments,
  })
  const finalize = (assignmentId, taskId) => api(ad, 'POST', `/assignments/${assignmentId}/tasks/${taskId}/contribution-finalize`)
  async function workTask(assignmentId, owner, body, { sections, coAuthors = [], outcome }) {
    const task = await newTask(assignmentId, owner, body)
    const taskId = task.id || task.task?.id
    TASK_KEEP = keepFields(await loadTask(taskId))
    await start(assignmentId, taskId, owner)
    if (sections) await writeTaskReport(taskId, owner, sections, coAuthors)
    if (outcome === 'draft') return taskId
    await submit(assignmentId, taskId, owner)
    if (outcome === 'submitted') return taskId
    if (outcome === 'changes') {
      await api(ad, 'POST', `/assignments/${assignmentId}/tasks/${taskId}/contribution-review`, {
        decision: 'Changes Requested',
        comments: 'Good start. Please add the county-level breakdown and cite the circular for each finding.',
      })
      return taskId
    }
    await approve(assignmentId, taskId, 'Clear, well evidenced and ready to inform the assignment report.')
    await finalize(assignmentId, taskId)
    return taskId
  }

  // A1: in the Tasks step, with one approved, one awaiting review and one in progress.
  await step('Assignment 1: HR Policies and Procedures Manual review (Tasks step)', async () => {
    const a = await newAssignment({
      title: 'Review of the Human Resource Policies and Procedures Manual for the Public Service',
      description: 'Review the 2016 Manual against current law, practice and the needs of ministries, departments and agencies.',
      objective: 'Identify provisions that need revision and propose updated policy statements for the Commission.',
      scope: 'National Government ministries, state departments and agencies; county public services are out of scope.',
      instructions: 'Work from the Manual, the Public Service Commission Act, 2017 and HR circulars issued since 2016.',
      dueDate: day(45), priority: 'High', leadId: ali.id,
    }, [ali, emily, korir, joy])
    await workTask(a.id, emily, {
      title: 'Map the Manual against current legislation and circulars', dueDate: day(10),
      taskPurpose: 'Show which provisions are out of date.', expectedContribution: 'A provision-by-provision gap table.',
    }, {
      coAuthors: [joy], outcome: 'approved',
      sections: [
        ['Output Title', p('Legislative gap analysis of the HR Policies and Procedures Manual')],
        ['Work Completed', NOTE + p('All 21 chapters of the Manual were compared with the Public Service Commission Act, 2017, the Employment Act and 34 HR circulars issued since 2016.')],
        ['Evidence Reviewed', ul('HR Policies and Procedures Manual for the Public Service (2016)', 'Public Service Commission Act, 2017', 'HR circulars, 2016 to date')],
        ['Key Findings', p('Chapters on recruitment, leave and discipline contain provisions overtaken by later circulars. Remote and flexible work, and the use of digital records, are not covered.')],
        ['Recommendations', ul('Consolidate the circulars into the revised Manual', 'Add a chapter on flexible work arrangements', 'Align the discipline chapter with the 2017 Act')],
        ['Challenges or Limitations', p('Some circulars were available only as scanned copies, which slowed the review.')],
        ['Next Actions', p('Share the gap table with the HR officers survey team for validation.')],
      ],
    })
    await workTask(a.id, korir, {
      title: 'Survey HR officers on how the Manual is used', dueDate: day(14),
      taskPurpose: 'Understand where officers find the Manual unclear.',
    }, {
      outcome: 'submitted',
      sections: [
        ['Output Title', p('How HR officers use the Manual: survey results')],
        ['Work Completed', NOTE + p('An online questionnaire was completed by HR officers in 38 ministries and state departments.')],
        ['Key Findings', p('Most officers consult the Manual weekly. The sections they find hardest to apply are acting appointments, secondment and the computation of leave.')],
        ['Recommendations', p('Publish worked examples alongside each procedure and an online, searchable edition.')],
      ],
    })
    await workTask(a.id, joy, {
      title: 'Benchmark against two comparable public services', dueDate: day(20),
    }, {
      outcome: 'draft',
      sections: [
        ['Output Title', p('Benchmarking HR manuals: two comparable public services')],
        ['Work Completed', NOTE + p('Desk review of two published public service HR manuals is under way.')],
      ],
    })
  })

  // A2: report written from two approved task reports, submitted to the Assistant Director.
  await step('Assignment 2: Values and Principles compliance (Review step)', async () => {
    const a = await newAssignment({
      title: 'Status of Compliance with the Values and Principles in Articles 10 and 232',
      description: 'Prepare the annual evaluation report on the extent to which the public service complies with the national values and the values and principles of public service.',
      objective: 'Report to the President and Parliament as required under Article 234 of the Constitution.',
      scope: 'All ministries, state departments and state corporations that submitted compliance returns.',
      dueDate: day(30), priority: 'Critical', leadId: joshua.id,
    }, [joshua, rukia, simon])
    const t1 = await workTask(a.id, rukia, { title: 'Analyse the compliance returns', dueDate: day(7) }, {
      outcome: 'approved',
      sections: [
        ['Output Title', p('Analysis of institutional compliance returns')],
        ['Work Completed', NOTE + p('Returns from 312 institutions were validated and scored against the compliance indicators.')],
        ['Key Findings', p('Reporting improved on the previous year. Gaps remain in representation of persons with disabilities and in the timeliness of service delivery charters.')],
        ['Recommendations', p('Target support to institutions that have not reviewed their service charters in three years.')],
      ],
    })
    const t2 = await workTask(a.id, simon, { title: 'Verify a sample of returns through field visits', dueDate: day(9) }, {
      coAuthors: [rukia], outcome: 'approved',
      sections: [
        ['Output Title', p('Verification visits to a sample of institutions')],
        ['Work Completed', NOTE + p('Twenty institutions were visited to verify the evidence behind their returns.')],
        ['Key Findings', p('Evidence matched the returns in most cases; three institutions over-reported staff training.')],
      ],
    })
    const report = await api(joshua, 'POST', `/assignments/${a.id}/reports/compile`, {
      templateId: await template('assignment-final-report'), title: 'Status of Compliance with Values and Principles: Evaluation Report',
      taskIds: [t1, t2], reportType: 'Final',
    })
    const reportId = report.id || report.document?.id
    const doc = await getOrCreateAssignmentReportDocument(joshua, reportId)
    await writeTogether(doc.id, [
      ['Executive Summary', NOTE + p('Compliance with the values and principles improved across the public service, with the strongest gains in transparency and the weakest in inclusiveness.')],
      ['Background and Assignment Mandate', p('Article 234(2)(h) requires the Commission to evaluate and report on the extent to which the values and principles in Articles 10 and 232 are complied with.')],
      ['Objectives and Scope', p('The evaluation covered ministries, state departments and state corporations that submitted returns for the year.')],
      ['Approach and Work Undertaken', p('Returns were analysed and a sample verified through field visits, as set out in the two task reports.')],
      ['Key Findings', ul('Reporting coverage rose to 312 institutions', 'Service charters are out of date in a quarter of institutions', 'Representation of persons with disabilities remains below target')],
      ['Conclusions', p('Institutions are reporting more fully, but inclusiveness requires deliberate action.')],
      ['Recommendations', ul('Issue guidance on reviewing service charters', 'Require disability inclusion plans from institutions below target')],
    ], joshua, [rukia])
    await api(joshua, 'POST', `/assignment-reports/${reportId}/submit`, { reviewerId: ad.id, comments: 'Ready for your review.' })
  })

  // A3: completed end to end: approved and published to the repository.
  await step('Assignment 3: Internship Programme evaluation (Closed)', async () => {
    const a = await newAssignment({
      title: 'Evaluation of the Public Service Internship Programme',
      description: 'Evaluate the effectiveness of the Public Service Internship Programme in preparing graduates for employment.',
      objective: 'Recommend improvements to placement, mentorship and transition to employment.',
      dueDate: day(20), leadId: salome.id,
    }, [salome, nicholas])
    const t1 = await workTask(a.id, nicholas, { title: 'Tracer study of former interns', dueDate: day(5) }, {
      outcome: 'approved',
      sections: [
        ['Output Title', p('Tracer study of former interns')],
        ['Work Completed', NOTE + p('A tracer survey reached former interns from the last two cohorts.')],
        ['Key Findings', p('Most former interns found employment within a year; mentorship quality was the strongest predictor of a positive experience.')],
      ],
    })
    const report = await api(salome, 'POST', `/assignments/${a.id}/reports/compile`, {
      templateId: await template('assignment-final-report'), title: 'Public Service Internship Programme: Evaluation Report',
      taskIds: [t1], reportType: 'Final',
    })
    const reportId = report.id || report.document?.id
    const doc = await getOrCreateAssignmentReportDocument(salome, reportId)
    await writeTogether(doc.id, [
      ['Executive Summary', NOTE + p('The Internship Programme is meeting its purpose. Structured mentorship would raise its value further.')],
      ['Key Findings', p('Placement matched interns’ fields of study in most cases; mentorship varied widely between institutions.')],
      ['Recommendations', ul('Adopt a standard mentorship framework', 'Track interns’ employment outcomes every year')],
    ], salome, [nicholas])
    await api(salome, 'POST', `/assignment-reports/${reportId}/submit`, { reviewerId: ad.id })
    await api(ad, 'POST', `/assignment-reports/${reportId}/review`, { decision: 'Approved', comments: 'Approved for publication.' })
    await api(ad, 'POST', `/assignment-reports/${reportId}/finalize`)
  })

  // A4: just created, in the Brief step.
  await step('Assignment 4: County boards succession management (Brief step)', async () => {
    await newAssignment({
      title: 'Succession Management in County Public Service Boards',
      description: 'Assess how county public service boards plan for succession in critical positions.',
      objective: 'Find out whether county boards have succession plans for critical positions and recommend a common approach.',
      dueDate: day(90), leadId: kipsigei.id,
    }, [kipsigei])
  })

  // A5: an overdue task and a task returned with changes requested.
  await step('Assignment 5: Recruitment digitisation readiness (overdue and returned work)', async () => {
    const a = await newAssignment({
      title: 'Readiness Assessment for Digitising Public Service Recruitment',
      description: 'Assess the readiness of institutions to move recruitment and selection fully online.',
      objective: 'Establish what systems, skills and safeguards institutions need before recruitment moves fully online.',
      dueDate: day(25), priority: 'High', leadId: juma.id,
    }, [juma, bokayo])
    const late = await newTask(a.id, juma, { title: 'Inventory of recruitment systems in use', dueDate: day(3) })
    await query("UPDATE assignment_tasks SET start_date=CURRENT_DATE-14, due_date=CURRENT_DATE-4 WHERE id=$1", [late.id || late.task?.id])
    await workTask(a.id, bokayo, { title: 'Review data protection requirements for online recruitment', dueDate: day(8) }, {
      outcome: 'changes',
      sections: [
        ['Output Title', p('Data protection requirements for online recruitment')],
        ['Work Completed', NOTE + p('The Data Protection Act, 2019 and the Commission’s data handling procedures were reviewed.')],
        ['Key Findings', p('Applicant consent and retention periods need to be stated on every online application form.')],
      ],
    })
  })

  // Research.
  await step('Research 1: Staff turnover in technical cadres (report in progress)', async () => {
    const project = await api(ad, 'POST', '/research', {
      title: 'Drivers of Staff Turnover in Technical Cadres of the Public Service',
      leadId: emily.id,
      summary: 'A mixed-methods study of why engineers, ICT and health professionals leave the public service.',
      researchQuestion: 'What factors most influence the decision of technical staff to leave the public service?',
      objectives: 'Measure turnover in selected technical cadres, identify its drivers and propose retention measures.',
      methodology: 'Analysis of exit records, an online survey of serving officers and focus group discussions.',
      startDate: day(0), endDate: day(120), collaboratorIds: [joy.id], reviewerIds: [ad.id],
    })
    const projectId = project.id || project.project?.id
    // Evidence and a plan, so the project reads as under way: two sources and two milestones.
    for (const source of [
      { sourceType: 'Institutional Report', title: 'Public Service Commission annual report on the status of the public service', publisher: 'Public Service Commission', notes: 'Turnover figures by cadre for the last three years.' },
      { sourceType: 'Dataset', title: 'Exit records of technical officers, last three financial years', publisher: 'Human resource records', notes: 'Anonymised extract used for the turnover analysis.' },
    ]) await api(emily, 'POST', `/research/${projectId}/sources`, { ...source, provenance: 'Internal', quality: 'High', relevance: 'Core' })
    for (const milestone of [
      { title: 'Complete analysis of exit records', dueDate: day(30), priority: 'High' },
      { title: 'Run the survey of serving officers', dueDate: day(60), priority: 'Normal' },
    ]) await api(emily, 'POST', `/research/${projectId}/milestones`, { ...milestone, ownerId: emily.id })
    const doc = await getOrCreateResearchReportDocument(emily, projectId)
    await writeTogether(doc.id, [
      ['Executive Summary', NOTE + p('Early analysis points to pay comparability and limited career progression as the main drivers of turnover.')],
      ['Policy Issue', p('Technical cadres leave the public service faster than other cadres, raising the cost of service delivery.')],
      ['Evidence and Methods', p('Exit records for the last three years are being analysed; the survey opens next month.')],
    ], emily, [joy])
  })
  await step('Research 2: Citizen satisfaction with public services (new)', async () => {
    const project = await api(ad, 'POST', '/research', {
      title: 'Citizen Satisfaction with Frontline Public Services',
      leadId: rukia.id,
      summary: 'A survey of citizen satisfaction with frontline service delivery points across counties.',
      researchQuestion: 'How satisfied are citizens with frontline public services, and what drives their satisfaction?',
      objectives: 'Establish a baseline satisfaction index and identify the service attributes that matter most.',
      methodology: 'Exit interviews at service points in a sample of counties, with a structured questionnaire.',
      startDate: day(7), endDate: day(150), collaboratorIds: [simon.id], reviewerIds: [ad.id],
    })
    const projectId = project.id || project.project?.id
    await api(rukia, 'POST', `/research/${projectId}/milestones`, { title: 'Agree the sample of counties and service points', dueDate: day(21), priority: 'Normal', ownerId: rukia.id })
  })

  // Notice Board: one published notice and one waiting for approval.
  await step('Notice Board: a published notice and one awaiting approval', async () => {
    const expires = new Date(Date.now() + 30 * 86400000).toISOString()
    const published = await api(ad, 'POST', '/alerts', {
      title: 'Quarterly progress reports due',
      body: 'All assignment leads should bring their task reports up to date in APP2 before the end of the month, so the quarterly report to the Commission is generated from current records.',
      severity: 'Important', expiresAt: expires,
    })
    const publishedId = published.id || published.alert?.id || published.notice?.id
    // Publishing a notice is a Directorate decision.
    const director = await person('Dr. Kiprono Philemon')
    await api(director, 'PATCH', `/alerts/${publishedId}/review`, { approved: true, reason: '' })
    await api(ad, 'POST', '/alerts', {
      title: 'Research Department retreat',
      body: 'The annual planning retreat will review the research agenda for the coming year. Details to follow.',
      severity: 'Information', expiresAt: expires,
    })
  })

  // Meetings.
  await step('Meetings: department meeting and assignment review', async () => {
    const at = (offsetDays, hour) => {
      const date = new Date(`${day(offsetDays)}T${String(hour).padStart(2, '0')}:00:00+03:00`)
      return date.toISOString()
    }
    await api(ad, 'POST', '/meetings', {
      title: 'Research Department monthly meeting', meetingType: 'Departmental',
      description: 'Progress on assignments and research projects; staffing; any other business.',
      startAt: at(3, 10), endAt: at(3, 12), venue: 'Commission House, Boardroom 2', meetingMode: 'In-person',
      participantIds: [ali.id, emily.id, joshua.id, salome.id, rukia.id], scheduleApproverId: deputy.id,
    })
    await api(ad, 'POST', '/meetings', {
      title: 'Values and Principles report: review session', meetingType: 'Review',
      description: 'Walk through the draft evaluation report before submission to the Commission.',
      startAt: at(6, 14), endAt: at(6, 16), venue: 'Commission House, Room 410', meetingMode: 'In-person',
      participantIds: [joshua.id, rukia.id, simon.id], scheduleApproverId: deputy.id,
    })
  })
}

// Staff who have not yet replaced their temporary password cannot act in APP2. The requirement is
// lifted only while the demonstration is created, then restored on exactly those accounts, even
// when a step fails. Passwords themselves are never read or changed.
const pendingPasswordChange = (await query('SELECT id FROM users WHERE must_change_password')).rows.map((row) => row.id)
try {
  if (wipe) await deleteAllWork()
  if (pendingPasswordChange.length) await query('UPDATE users SET must_change_password=false WHERE id = ANY($1::uuid[])', [pendingPasswordChange])
  await seed()
  console.log('Demonstration data:')
  console.log(steps.join('\n'))
  if (steps.some((line) => line.startsWith('  FAIL'))) process.exitCode = 1
} finally {
  if (pendingPasswordChange.length) {
    await query('UPDATE users SET must_change_password=true WHERE id = ANY($1::uuid[])', [pendingPasswordChange])
    console.log(`Restored the first-sign-in password change on ${pendingPasswordChange.length} accounts.`)
  }
  await db.end()
}
