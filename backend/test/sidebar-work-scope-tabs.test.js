import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const read=(path)=>fs.readFileSync(new URL(`../../${path}`,import.meta.url),'utf8');
const loadWorkScope=async()=>{
  const {outputText}=ts.transpileModule(read('src/modules/dashboard/workScope.ts'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}});
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
};
const row=(module,id,extra={})=>({id,key:`${module}:${id}`,title:id,status:'Active',module,type:'x',destination:module,contextId:id,buckets:['All','Active'],...extra});

test('My work keeps only owned or review rows and recounts the cards', async()=>{
  const {scopePulse}=await loadWorkScope();
  const data={generatedAt:'',scope:'Reporting hierarchy',today:'',week:'',badges:{},unread:[],attention:[],calendar:[],calendarAll:[],calendarCounts:{},
    modules:{
      Tasks:{rows:[row('Tasks','mine',{owned:true}),row('Tasks','team')],counts:{All:2,Active:2,Overdue:0}},
      Assignments:{rows:[row('Assignments','a1'),row('Assignments','a2',{myReview:true})],counts:{All:2,Active:2}},
      'Reviews & Approvals':{rows:[row('Reviews & Approvals','r1',{myReview:true})],counts:{All:1}},
    },
    cardCounts:{Tasks:2,Assignments:2,'Reviews & Approvals':1}};
  const mine=scopePulse(data,'mine');
  assert.deepEqual(mine.modules.Tasks.rows.map(r=>r.id),['mine']);
  assert.equal(mine.modules.Tasks.counts.All,1);
  assert.equal(mine.modules.Tasks.counts.Overdue,0);
  assert.deepEqual(mine.modules.Assignments.rows.map(r=>r.id),['a2']);
  assert.equal(mine.cardCounts.Tasks,1);
  assert.equal(mine.cardCounts['Reviews & Approvals'],1);
  assert.equal(data.modules.Tasks.rows.length,2,'the team data is not changed');
  assert.equal(scopePulse(data,'team'),data);
});

test('the two tabs split the sidebar items as agreed', async()=>{
  const {myWorkNavGroups,manageTeamNavGroups,scopeNavLabel}=await loadWorkScope();
  const items=(groups)=>groups.flatMap(g=>g.items);
  assert.deepEqual(items(myWorkNavGroups),['Dashboard','Assignments','Tasks','Research Repository','Public Feedback','Notifications','Calendar','Messages','Meetings','Memos','Document Repository','AI Researcher']);
  assert.deepEqual(items(manageTeamNavGroups),['Dashboard','Reviews & Approvals','Assignments','Tasks','Research Repository','Public Feedback','Reports & Analytics','Notice Board','Team & Users','Felix Administration','Audit Logs','Settings']);
  assert.equal(scopeNavLabel('team','Dashboard'),'Team overview');
  assert.equal(scopeNavLabel('mine','Dashboard'),undefined);
});

test('only managers see the tabs; everyone else keeps the single list', ()=>{
  const app=read('src/App.tsx');
  assert.match(app,/\{isManager && \(\s*<div className="nav-scope-tabs" role="tablist"/);
  assert.match(app,/\(isManager \? navGroupsForScope\(workScope\) : navGroups\)\.map/);
  assert.match(app,/data=\{scopedPulseData\}/);
  assert.match(app,/localStorage\.setItem\(WORK_SCOPE_STORAGE_KEY, scope\)/);
});
