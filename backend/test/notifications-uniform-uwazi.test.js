import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const inbox=readFileSync("src/NotificationCenter.tsx","utf8");
const app=readFileSync("src/App.tsx","utf8");
const bell=readFileSync("src/modules/dashboard/ProgressiveDashboard.tsx","utf8");
const theme=readFileSync("src/psc-uwazi-theme.css","utf8");

test("Notifications: the green band is the only title; actions sit in one row under it",()=>{
  assert.match(inbox,/className="notification-mailbox-header assignment-page-head workspace-subhead"/);
  assert.doesNotMatch(inbox,/INBOX & ACTION CENTRE/);
  assert.doesNotMatch(inbox,/<h2>\{folder\}<\/h2>/);
  for(const text of ["Compose email","Refresh","Mark all read","Archive read"])assert.match(inbox,new RegExp(text));
  const section=app.slice(app.indexOf('<section className="notification-management-view">'),app.indexOf("</section>",app.indexOf('<section className="notification-management-view">')));
  assert.doesNotMatch(section,/workspace-subhead/);
});

test("Notifications: counts are not repeated outside the folder list",()=>{
  assert.doesNotMatch(inbox,/className="notification-status-strip/);
  assert.match(inbox,/className="notification-folder-line"/);
});

test("Notifications: the preview has no back button, only a Close preview control for narrow screens",()=>{
  assert.doesNotMatch(inbox,/Back to inbox/);
  assert.match(inbox,/aria-label="Close preview"/);
  assert.match(inbox,/setSelectionDismissed\(true\); setSelected\(null\)/);
});

test("Notifications: row and preview state buttons say why while a refresh runs",()=>{
  const reasons=inbox.match(/whyDisabled\(loading, \[loading, "Please wait: refreshing\."\]\)/g)||[];
  assert.ok(reasons.length>=7,`expected at least 7 refresh reasons, found ${reasons.length}`);
});

test("Bell dropdown: titled Notifications with count, scrolling list and footer button",()=>{
  assert.match(bell,/className="pulse-inbox-count"/);
  assert.match(bell,/className="pulse-inbox-list"/);
  assert.match(bell,/className="pulse-inbox-item"/);
  assert.match(bell,/className="pulse-inbox-footer"/);
  assert.doesNotMatch(bell,/What changed/);
});

test("PSC Green theme styles the notification rows and bell",()=>{
  assert.match(theme,/Notifications: uniform screen/);
  assert.match(theme,/\.pulse-inbox/);
});

test("PSC Uwazi is shown to people as PSC Green; the stored value stays, so saved choices keep working",()=>{
  const prefs=readFileSync("src/theme-preferences.ts","utf8");
  assert.match(prefs,/if \(mode === "PSC Uwazi"\) return "PSC Green";/);
  assert.match(prefs,/themeMode: "PSC Uwazi"/);
  assert.match(app,/Theme saved: \$\{themeLabel\(requestedPreferences\.themeMode\)\}/);
  assert.doesNotMatch(app,/UWAZI look/);
});
