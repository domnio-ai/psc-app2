import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');

// Record workspaces rendered over every screen, so a sidebar click left the previous
// research or assignment workspace covering the new screen.
test('sidebar navigation detaches open record workspaces instead of leaving them on top',()=>{
  const app=read('src/App.tsx');
  assert.match(app,/const detachRecordsForSidebar = \(\) =>/);
  assert.match(app,/onClick=\{\(\) => \{ detachRecordsForSidebar\(\); navigateSidebar\(label\); \}\}/);
  assert.match(app,/onClick=\{\(\) => \{ detachRecordsForSidebar\(\); navigateSidebar\("Leave"\); \}\}/);
  assert.match(app,/document\.documentElement\.dataset\.hiddenRecords = hidden\.join\(" "\)/);
  const css=read('src/styles/executive-gold-dialogs.css');
  assert.match(css,/html\[data-hidden-records~="research"\]/);
  assert.match(css,/html\[data-hidden-records~="assignment"\]/);
  assert.match(css,/html\[data-hidden-records~="repository"\]/);
  // Hidden, not unmounted: the workspaces keep unsaved edits.
  assert.match(css,/display: none !important;/);
});

// The address bar kept the previous record's path after sidebar navigation, and plain
// screen addresses such as /calendar did not open their screens.
test('the address bar follows the active screen and screen addresses open their screens',()=>{
  const app=read('src/App.tsx');
  assert.match(app,/const SIDEBAR_DASHBOARD_SCREENS = \[/);
  assert.match(app,/const screenPath =/);
  assert.match(app,/window\.history\.replaceState\(window\.history\.state, "", `\$\{screenPath\}\$\{window\.location\.search\}`\)/);
  assert.match(app,/if \(!label \|\| !canSeeNavigationItem\(label\)\) return;/);
  assert.match(app,/if \(pendingRecordLinkRef\.current\) return;/);
});

test('record addresses reopen their records and assignment tabs update the address',()=>{
  const app=read('src/App.tsx');
  // The step addresses the page writes reopen too, besides the old tab addresses.
  assert.match(app,/\(brief\|team\|tasks\|report\|review\|close\|overview\|evidence\|reports\|activity\)\$\/i/);
  assert.match(app,/void openResearchWorkspace\(\{ id: researchLink\[1\] \} as ResearchProject, tab\)/);
  assert.match(app,/const assignmentTabSlug: Record<AssignmentWorkspaceTab, string> = \{ Overview: "overview", Documents: "evidence", Reports: "reports", Activity: "activity" \}/);
});

test('assignment workspace tab bar sticks at the top of its own scroll area',()=>{
  const css=read('src/styles/executive-gold-dialogs.css');
  assert.match(css,/\.assignment-workspace\.collab-drawer\.governed-workspace \.assignment-phase4 > \.assignment-workspace-tabs \{ top: 0 !important; \}/);
});
