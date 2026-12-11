// Usage: node prune-css.cjs <orphan-list> [--write]
const fs=require('fs'),path=require('path'),postcss=require(path.resolve('node_modules/postcss'));
const write=process.argv.includes('--write');
const orphans=new Set(fs.readFileSync(process.argv[2],'utf8').split(/\r?\n/).filter(l=>l&&!l.startsWith('TOTAL')).map(l=>path.normalize(l.replace(/^\d+ /,''))));
function walk(d,ok,out=[]){ if(!fs.existsSync(d))return out; for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name); if(e.isDirectory()){ if(!/^(node_modules|dist|test-results|\.git)$/.test(e.name)) walk(p,ok,out);} else if(ok(p)) out.push(p);} return out;}
const codeExt=/\.(tsx?|jsx?|mjs|cjs|html|json|md|txt|sql)$/;
let corpus=[...walk('src',p=>codeExt.test(p)&&!orphans.has(path.normalize(p))),...walk('backend',p=>codeExt.test(p)),...walk('e2e',p=>codeExt.test(p)),...walk('tests',p=>codeExt.test(p)),...walk('scripts',p=>codeExt.test(p)),...walk('public',p=>codeExt.test(p)),'index.html'];
const libs=['@tiptap','prosemirror-view','prosemirror-tables','prosemirror-gapcursor','prosemirror-dropcursor','prosemirror-menu','pdfjs-dist','lexical','@lexical','lucide-react','y-prosemirror','@tiptap/y-tiptap'];
const libFiles=[]; for(const l of libs){ walk(path.join('node_modules',l),p=>/\.(m?js|css)$/.test(p)&&!/\.map$/.test(p)).forEach(f=>libFiles.push(f)); }
const tokens=new Set(); const prefixes=new Set();
for(const f of [...corpus,...libFiles]){ let s; try{s=fs.readFileSync(f,'utf8')}catch{continue}
  for(const m of s.matchAll(/[A-Za-z_][\w-]*/g)) tokens.add(m[0]);
  // Classes built from data: "At Risk".toLowerCase().replaceAll(" ","-") gives "at-risk". Add the
  // lower-cased, hyphenated form of every short string literal, and of each of its words.
  if(!f.includes('node_modules')){ for(const m of s.matchAll(/"((?:[^"\\\n]|\\.){1,60})"|'((?:[^'\\\n]|\\.){1,60})'|`([^`$\\\n]{1,60})`/g)){ const lit=(m[1]??m[2]??m[3]).trim().toLowerCase(); if(!lit)continue; tokens.add(lit.replace(/[\s_/]+/g,'-')); tokens.add(lit.replace(/[\s_/]+/g,'_')); tokens.add(lit.replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')); for(const w of lit.split(/[^a-z0-9-]+/)) if(w) tokens.add(w); } }
  if(!f.includes('node_modules')){ for(const m of s.matchAll(/([A-Za-z_][\w-]*[-_])\$\{/g)) prefixes.add(m[1]); for(const m of s.matchAll(/["'`]([A-Za-z_][\w-]*[-_])["'`]\s*\+/g)) prefixes.add(m[1]); }
}
const live=c=>tokens.has(c)||[...prefixes].some(p=>c.startsWith(p));
const stripFns=s=>{let out='',depth=0;for(let i=0;i<s.length;i++){const ch=s[i]; if(ch==='('){depth++;continue} if(ch===')'){depth--;continue} if(ch==='['){const j=s.indexOf(']',i); i=j<0?s.length:j; continue} if(depth===0) out+=ch;} return out;};
const deadSel=sel=>{ const classes=[...stripFns(sel).matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(m=>m[1]); return classes.some(c=>!live(c)); };
const cssFiles=walk('src',p=>p.endsWith('.css')&&!orphans.has(path.normalize(p)));
let before=0,after=0,rulesGone=0,selGone=0; const report=[];
for(const f of cssFiles){ const src=fs.readFileSync(f,'utf8'); let root; try{root=postcss.parse(src,{from:f})}catch(e){report.push(`SKIP ${f}: ${e.message}`);continue}
  root.walkRules(rule=>{ if(rule.parent&&rule.parent.type==='atrule'&&/keyframes/i.test(rule.parent.name))return;
    const sels=rule.selectors; const keep=sels.filter(s=>!deadSel(s));
    if(keep.length===sels.length) return;
    selGone+=sels.length-keep.length;
    if(!keep.length){ rule.remove(); rulesGone++; } else rule.selectors=keep; });
  let changed=true; while(changed){changed=false; root.walkAtRules(a=>{ if(a.nodes&&a.nodes.length===0&&!/font-face|page/i.test(a.name)){a.remove();changed=true;} });}
  const out=root.toString(); before+=src.length; after+=out.length;
  if(out!==src){ report.push(`${src.length-out.length}\t${f}`); if(write) fs.writeFileSync(f,out); }
}
report.sort((a,b)=>parseInt(b)-parseInt(a));
console.log(report.slice(0,15).join('\n')); console.log(`files changed: ${report.length}  rules removed: ${rulesGone}  selectors removed: ${selGone}  css bytes ${before} -> ${after} (-${before-after})  prefixes:${prefixes.size} tokens:${tokens.size}`);
