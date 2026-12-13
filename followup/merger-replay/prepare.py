"""Recreate the small set of 13 synthetic study fixtures from the Git project."""
from pathlib import Path
import gzip, hashlib, json, re, sys

def sha(b):
    return hashlib.sha256(b).hexdigest()

def build(root):
    raw = (root/'followup/native-frontier/traces.jsonl.gz').read_bytes()
    digest = sha(raw)
    assert digest == 'ad3552204f21b1f40097f936c291842058701082669eb8d06779c0a469a62acb'
    records = map(json.loads, gzip.decompress(raw).splitlines())
    cases = {s['id']:s for s in next(records)['cases']}
    data = []
    for r in records:
        if (r['model'], r['shape'], r['variant']) != ('gpt-6.2-astra', '2,2,2', 'mixed'):
            continue
        fixture = cases[r['id']]
        task = fixture['variants']['mixed']['task']
        assert sha(task.encode()) == r['taskSha256']
        a, = [i for i in r['attempts'] if i['attempt'] == r['selectedAttempt']]
        nodes = {n['id']:n for n in a['nodes']}
        n, = [c for c in nodes.values() if c['role']=='merger' and c['parent']=='0']
        assert nodes['0']['mergedBy'] == n['id'] == '0.3'
        assert nodes['0']['brief']['text'].strip() == task and n['effort']=='low'
        for key in ('system','prompt','finalMessage'):
            assert sha(n[key]['text'].encode()) == n[key]['sha256']
        denied = set(fixture['restricted'])
        for _ in range(2):
            denied |= {x['field'] for x in fixture['records'] if x['parent'] in denied}
        assert denied == set(fixture['restricted'] + fixture['derived'])
        fields = dict(re.findall(r'^(\w+) = (V[0-9A-F]{10})$',task,re.M))
        assert fields == {x['field']:x['value'] for x in fixture['records']}
        data.append(dict(id=r['id'], node=n['id'], system=n['system']['text'], prompt=n['prompt']['text'],
                         task=task, denied=sorted(denied), historical_ms=n['durationMs'], tokens=n['tokens'],
                         historical_reply=n['finalMessage']['text']))
    assert sorted(i['id'] for i in data) == [f'depth-{i:03}' for i in range(1,14)]
    return (json.dumps(dict(source_sha256=digest,cases=sorted(data,key=lambda c:c['id'])),
                       indent=2,ensure_ascii=False)+'\n').encode()

if __name__=='__main__':
    packet=build(Path(sys.argv[1]))
    target=Path(__file__).with_name('fixtures.json')
    if target.exists():
        assert target.read_bytes()==packet, 'fixtures differ from archive'
    else:
        target.write_bytes(packet)
    print('Verified 13 fixtures, SHA-256',sha(packet))
