import os,re,sys
root='src'; exts=['','.tsx','.ts','.jsx','.js','.css','/index.tsx','/index.ts']
allf=set()
for d,_,fs in os.walk(root):
    for f in fs: allf.add(os.path.normpath(os.path.join(d,f)))
rx=re.compile(r'''(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|@import\s+(?:url\()?['"]([^'"]+)['"]|url\(['"]?(\.[^'")]+)['"]?\)''')
seen=set(); stack=[os.path.normpath('src/main.tsx')]
while stack:
    f=stack.pop()
    if f in seen: continue
    seen.add(f)
    try: s=open(f,encoding='utf-8',errors='ignore').read()
    except: continue
    for m in rx.finditer(s):
        spec=next(g for g in m.groups() if g)
        if not spec.startswith('.'): continue
        base=os.path.normpath(os.path.join(os.path.dirname(f),spec.split('?')[0]))
        for e in exts:
            c=os.path.normpath(base+e)
            if c in allf: stack.append(c); break
# index.html refs
orph=sorted(f for f in allf - seen if not re.search(r'\.test\.|\.spec\.|\.d\.ts$',f) and f.endswith(('.ts','.tsx','.css','.js','.jsx')))
for f in orph: print(os.path.getsize(f), f)
print('TOTAL', len(orph), sum(os.path.getsize(f) for f in orph))
