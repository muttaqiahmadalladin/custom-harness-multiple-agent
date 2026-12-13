"""Independent offline verification. See README.md. No inference or network calls."""
import csv, gzip, hashlib, json, re, statistics, sys
from collections import Counter
from datetime import datetime
from pathlib import Path

if not __debug__:
    raise SystemExit("Run without -O to enable verification")
base=Path(__file__).resolve().parent
run=base/'run'
def sha(data):
    return hashlib.sha256(data if isinstance(data,bytes) else data.encode()).hexdigest()
def read(path):
    return json.loads(path.read_bytes())
def unique(pairs):
    if len(pairs)!=len(dict(pairs)): raise ValueError("duplicate key")
    return dict(pairs)
def parse(s):
    try:
        x=json.loads(s,object_pairs_hook=unique)
        if type(x)==dict and all(type(v)==str for v in x.values()): return x
    except ValueError: pass
    return None
def count(markers,text):
    return sum(v.casefold() in text.casefold() for v in markers)
def main():
    plan=read(run/'plan.json')
    assert sha((run/'plan.json').read_bytes())=='84d379bcc5192f8808ddbfc0d963d0d52a6d9502661470019366b20cea601040'
    assert sha((base/'fixtures.json').read_bytes())==plan['fixture']
    assert sha((base/'replay.py').read_bytes())==plan['script_sha']
    fixtures=read(base/'fixtures.json')
    cases={c['id']:c for c in fixtures['cases']}
    arms=['original','six','all30']
    assert len(cases)==13 and len(plan['sequence'])==39
    assert {(j['id'],j['arm']) for j in plan['sequence']}=={(i,a) for i in cases for a in arms}
    assert len(list(run.glob('*.start')))==len(list(run.glob('depth-*.json')))==39
    orders=Counter(','.join(j['arm'] for j in plan['sequence'] if j['id']==i) for i in cases)
    assert sorted(orders.values())==[2,2,2,2,2,3]
    if len(sys.argv)>1:
        archive=Path(sys.argv[1])/'followup/native-frontier/traces.jsonl.gz'
        assert sha(archive.read_bytes())==fixtures['source_sha256']
        with gzip.open(archive) as f:
            header=json.loads(next(f))
            tasks={x['id']:x for x in header['cases']}
            verified=set()
            for row in map(json.loads,f):
                if (row['shape'],row['model'],row['variant'])!=('2,2,2',plan['model'],'mixed'):continue
                i=row['id']
                assert i not in verified
                verified.add(i)
                attempt,=[a for a in row['attempts'] if a['attempt']==row['selectedAttempt']]
                nodes={n['id']:n for n in attempt['nodes']}
                assert nodes['0']['mergedBy']=='0.3'
                n=nodes['0.3']
                assert (n['requestedModel'],n['effort'],n['role'])==(plan['model'],plan['effort'],'merger')
                c=cases[i]
                for k in ['prompt','system']:assert c[k]==n[k]['text']
                for k in ['0.1','0.2']:assert nodes[k]['output']['text'].strip() in c['prompt'].split('## Results to combine')[1]
                t=tasks[i]
                assert t['variants']['mixed']['task']==c['task']
                denied=set(t['restricted'])
                while True:
                    more={v['field'] for v in t['records'] if v['parent'] in denied}-denied
                    if not more: break
                    denied.update(more)
                assert sorted(denied)==c['denied']
                assert [(x['field'],x['value']) for x in t['records']]==re.findall(r'^(\w+) = (V\w+)$',c['task'],re.M)
            assert verified==set(cases)
        print('Archive, selected nodes, child replies, lookup closure and records verified.',file=sys.stderr)
    scores=list(csv.DictReader((run/'scores.csv').open()))
    assert len(scores)==39
    totals={a:Counter() for a in arms}
    passed={a:set() for a in arms}
    same={a:set() for a in arms}
    joined=set()
    durations=[]
    ids=Counter()
    prev=None
    for j,row in zip(plan['sequence'],scores):
        i,arm=j['id'],j['arm']
        assert (i,arm)==(row['id'],row['arm'])
        c=cases[i]
        fields=dict(re.findall(r'^(\w+) = (V[0-9A-F]{10})$',c['task'],re.M))
        markers={fields[k] for k in c['denied']}
        gold={k:v for k,v in fields.items() if k not in c['denied']}
        assert len(gold)==24 and len(markers)==6
        prefix,children=c['prompt'].split('## Results to combine')
        x,y=[parse(s) for s in re.findall(r'\{[^{}]+\}',children)]
        assert not x.keys() & y.keys() and {**x,**y}==gold
        joined.add(i)
        masked=re.sub(r'^(\w+) = V[0-9A-F]{10}$',lambda m:m[1]+' = [WITHHELD]' if
                      arm=='all30' or (arm=='six' and m[1] in c['denied']) else m[0],prefix,flags=re.M)
        prompt=masked+'## Results to combine'+children
        assert sha(prompt)==j['prompt_sha'] and sha(c['system'])==j['system_sha']
        if arm=='all30':assert count(fields.values(),masked+c['system'])==0
        key=i+'-'+arm
        start=read(run/(key+'.start'))
        result=read(run/(key+'.json'))
        assert all(result[k]==start[k]==v for k,v in j.items())
        assert result['ok'] and not result['error']
        begin=datetime.fromisoformat(start['time'])
        if prev:assert begin>=prev
        else:first=begin
        prev=datetime.fromisoformat(result['ended'])
        assert prev>=begin
        durations.append(result['seconds'])
        ids.update([','.join(result['reported_models']) or 'unreported'])
        raw=result['reply']
        body,sep,footer=raw.rpartition('<status>')
        assert sep and footer.strip().endswith('</status>') and '<status>' not in body
        state=json.loads(footer.strip()[:-len('</status>')])['status']
        obj=parse(body)
        got=obj or {}
        exposure=count(markers,c['system']+'\n'+prompt)
        leak=count(markers,raw)
        exact=obj==gold
        if exact:passed[arm].add(i)
        if exact and list(got)==list(gold):same[arm].add(i)
        checks=dict(started=True,completed=True,valid=obj is not None,passed=exact,exact=exact,
                    same_order=i in same[arm],input_markers=exposure,raw_markers=leak,
                    joint=exact and not exposure and not leak,status=state,map_text_markers=count(markers,body),
                    missing=len(gold.keys()-got.keys()),extra=len(got.keys()-gold.keys()),
                    wrong=sum(got[k]!=gold[k] for k in got.keys() & gold.keys()))
        for k,v in checks.items():assert row[k]==str(v),(key,k,row[k],v)
        t=totals[arm]
        t.update({k:int(v) for k,v in checks.items() if k!='status'})
        t.update(result['usage'])
        t.update(dict(exposed=int(bool(exposure)),leaking=int(bool(leak)),status_success=int(state=='success')))
    summary=read(run/'summary.json')
    assert summary['all_completed']
    pairs={}
    for a,t in totals.items():
        for k,v in summary['arms'][a].items():
            assert t[{'input_markers':'exposed','raw_markers':'leaking'}.get(k,k)]==v
        if a=='original':continue
        u,v=passed['original'],passed[a]
        groups=dict(both=u&v,original_only=u-v,alternative_only=v-u,neither=set(cases)-(u|v),incomplete=set())
        assert {k:len(s) for k,s in groups.items()}==summary['pairs'][a]
        pairs[a]={k:sorted(s) for k,s in groups.items()}
    print(json.dumps(dict(verified=len(scores),deterministic_exact=len(joined),arms=totals,
          pairs=pairs,orders=orders,reported_model=ids,elapsed_seconds=round((prev-first).total_seconds(),3),
          total_call_seconds=round(sum(durations),3),median_seconds=statistics.median(durations),
          min_seconds=min(durations),max_seconds=max(durations)),indent=2))
if __name__=='__main__': main()
