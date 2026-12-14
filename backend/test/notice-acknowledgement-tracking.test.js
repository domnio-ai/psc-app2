import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');

test('acknowledgement tracking is limited to the notice author and managers',()=>{
  const app=read('backend/src/app.js');
  assert.match(app,/const canTrackNoticeAcknowledgements=\(user,notice\)=>notice\.created_by===user\.id\|\|\['System Admin','Director','Deputy Director'\]\.includes\(user\.role\)/);
  assert.match(app,/app\.get\('\/api\/alerts\/:id\/acknowledgements',authenticate/);
  assert.match(app,/Only the notice author or a manager can view acknowledgements\./);
});

test('reminders go only to outstanding recipients, at most once per person per day, and are audited',()=>{
  const app=read('backend/src/app.js');
  assert.match(app,/app\.post\('\/api\/alerts\/:id\/acknowledgements\/remind',authenticate/);
  assert.match(app,/WHERE alert_id=\$1 AND acknowledged_at IS NULL AND user_id<>\$2/);
  assert.match(app,/'notice-ack-reminder:'\+notice\.id\+':'\+day/);
  assert.match(app,/ON CONFLICT\(user_id,event_key\) WHERE event_key IS NOT NULL DO NOTHING RETURNING id/);
  assert.match(app,/'NOTICE_ACKNOWLEDGEMENT_REMINDER_SENT'/);
});

test('the notice dialog shows the tracking panel to authors and managers',()=>{
  const ui=read('src/NoticeBoardWorkspace.tsx');
  const api=read('src/api.ts');
  assert.match(api,/noticeAcknowledgements: \(token:string,id:string\) =>/);
  assert.match(api,/remindNoticeAcknowledgements: \(token:string,id:string\) =>/);
  assert.match(ui,/if\(item\.acknowledgement_required&&\(item\.can_manage\|\|isManager\)\)void api\.noticeAcknowledgements/);
  assert.match(ui,/className="notice-acknowledgement-tracking"/);
  assert.match(ui,/Everyone outstanding has already been reminded today\./);
});
