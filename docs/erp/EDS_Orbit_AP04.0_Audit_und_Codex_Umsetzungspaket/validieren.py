import json,csv,pathlib,collections
p=pathlib.Path(__file__).parent
m=json.loads((p/'soll-ist-matrix.json').read_text())
s=json.loads((p/'status.json').read_text())
expected={f'{prefix}-{i:03}' for prefix,n in [('BST',26),('LOG',16),('VSD',10),('VSA',16),('VSR',13),('VER',11),('LAG',27)] for i in range(1,n+1)}|{'STD-012'}
assert len(m)==120 and {r['id'] for r in m}==expected
assert len(s['requirements'])==120 and {r['id'] for r in s['requirements']}==expected
counts=collections.Counter(i for t in s['tasks'] for i in t['requirements'])
assert counts==collections.Counter(expected)
done=set()
alltasks={t['id']:t for t in s['tasks']}
while len(done)<len(alltasks):
 nxt={t for t,d in alltasks.items() if set(d['dependsOn'])<=done}-done
 assert nxt,'DAG cycle or missing dependency'
 done|=nxt
for r in m:
 assert r['id'] in alltasks[r['task']]['requirements']
 assert set(r['current'])=={'database','backend','frontend','tests'}
 assert all(x in 'VPNU' for x in r['current'].values())
 assert r['finding'] and r['gap'] and r['acceptance'] and r['evidence_current']
for t in s['tasks']: assert (p/'arbeitspakete'/f"{t['id']}.md").is_file()
with (p/'soll-ist-matrix.csv').open(encoding='utf-8-sig',newline='') as f: assert len(list(csv.DictReader(f,delimiter=';')))==120
print('PASS: 120 eindeutige Anforderungen, vollständige Matrix/Status/Taskzuordnung, DAG azyklisch, CSV korrekt.')
print('Tasks:',len(alltasks),'— Scope:',collections.Counter('deferred' if r['task']=='AP04.F' else 'AP06' if r['task']=='AP04.12' else 'Standard' for r in m))
for k in ['database','backend','frontend','tests']:print(k,dict(collections.Counter(r['current'][k] for r in m)))
