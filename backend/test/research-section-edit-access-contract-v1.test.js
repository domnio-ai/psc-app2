import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const backend = readFileSync(path.join(root, 'backend', 'src', 'app.js'), 'utf8');
const api = readFileSync(path.join(root, 'src', 'api.ts'), 'utf8');
const app = readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
const editor = readFileSync(path.join(root, 'src', 'modules', 'assignments', 'components', 'TaskSectionWorkspace.tsx'), 'utf8');

test('Research access probe preserves PATCH authorization and mirrors the actual content-lock contract', () => {
  assert.match(backend, /app\.get\(\s*['"]\/api\/research\/:id\/report\/:sectionId\/access['"]/);
  assert.match(backend, /const canManageSection=isOrganisationScopeRole\(req\.user\.role\)\|\|\(isTeamScopeRole\(req\.user\.role\)&&await canManageResearch\(req\.user,req\.params\.id\)\)\|\|isImmediateManager\|\|project\?\.lead_id===req\.user\.id/);
  assert.match(backend, /const locked=Boolean\(latestSubmission&&\['Submitted','Approved'\]\.includes\(latestSubmission\.status\)\)/);
  assert.match(backend, /This report section is assigned to another team member\./);
  assert.match(backend, /latestSubmission\?\.status==='Submitted'/);
  assert.match(backend, /latestSubmission\?\.status==='Approved'/);
  assert.match(api, /researchReportSectionAccess:/);
});

test('The live research report fails closed: the server decides edit access and a lock makes it read-only', () => {
  const service = readFileSync(path.join(root, 'backend', 'src', 'live-documents', 'document-service.js'), 'utf8');
  const live = readFileSync(path.join(root, 'src', 'modules', 'research', 'components', 'LiveResearchReport.tsx'), 'utf8');
  assert.match(service, /document\.kind === RESEARCH_REPORT\.kind[\s\S]{0,120}access = await researchReportAccess\(/);
  assert.match(service, /return access === 'edit' && document\.locked \? 'read' : access/);
  assert.match(live, /const editable = view\.access === "edit" && !view\.locked;/);
  assert.match(live, /isEditable=\{editable\}/);
  // Without edit rights the frame shows no toolbar and no save.
  assert.match(editor, /const editMode = mode === "edit" && props\.isEditable !== false;/);
});