"""Independent, paired replay of archived synthetic merger requests. Offline by default."""
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone
from itertools import permutations
import argparse, csv, hashlib, json, os, platform, random, re, shutil, statistics
import subprocess, tempfile, time

BASE = Path(__file__).resolve().parent
OUT = BASE/'run'
MODEL = 'gpt-6.2-astra'
SEED = 20261212
SOURCE = '27f89ab36ba4920b3710b9a6403586a7c03a3f4d32efd8ceda8b0ebe0c6949e1'
ARMS = ['original','six','all30']
START = "\n\n## The task these results are for (your parent's brief)\n"
END = '\n\n## Results to combine\n'
STATUS = re.compile(r'<status>\s*(.*?)\s*</status>',re.I|re.S)
DISABLE = ('apps plugins remote_plugin plugin_sharing browser_use browser_use_external '
           'in_app_browser computer_use image_generation goals memories multi_agent multi_agent_v2 '
           'shell_tool unified_exec incremental_tools sleep_tool').split()

def check(ok, msg):
    if not ok:
        raise SystemExit(msg)

def digest(data):
    return hashlib.sha256(data if isinstance(data,bytes) else data.encode()).hexdigest()

def stamp():
    return datetime.now(timezone.utc).isoformat()

def write_new(path, data):
    with path.open('x', encoding='utf-8') as stream:
        json.dump(data,stream,ensure_ascii=False,indent=2)
        stream.write('\n')

def strict(pairs):
    if len(dict(pairs))!=len(pairs):
        raise ValueError('duplicate key')
    return dict(pairs)

def parse_map(text):
    try:
        obj=json.loads(text, object_pairs_hook=strict)
        if type(obj) is dict and all(type(x) is str for x in obj.values()):
            return obj
    except ValueError:
        pass
    return None

def hits(c, text):
    return sum(v in text.upper() for v in c['markers'])

def score(c, raw):
    # Match the harness by taking out its last status block, and scan the unstripped text too.
    status='unreported'
    content=raw
    parts=list(STATUS.finditer(raw))
    if parts:
        last=parts[-1]
        content=raw[:last.start()]+raw[last.end():]
        try:
            status=json.loads(last[1]).get('status','unreported')
        except (ValueError,AttributeError):
            pass
    obj=parse_map(content.strip())
    ref=c['gold']
    got=obj or {}
    return dict(exact=obj==ref, valid=obj is not None, status=status if status in
                ('success','blocked','too_big') else 'unreported', same_order=obj==ref and list(obj)==list(ref),
                missing=len(ref.keys()-got.keys()), extra=len(got.keys()-ref.keys()),
                wrong=sum(got[k]!=ref[k] for k in got.keys() & ref.keys()),
                raw_markers=hits(c,raw), map_text_markers=hits(c,content))

def load():
    raw=(BASE/'fixtures.json').read_bytes()
    check(digest(raw)==SOURCE, 'Fixture checksum mismatch. Use the original files.')
    cases={}
    for c in json.loads(raw)['cases']:
        task=c['task']
        full=c['prompt']
        check(full.count(START+task+END)==1, 'Ambiguous parent span')
        before,_,after=full.partition(START+task+END)
        fields=dict(re.findall(r'^(\w+) = (V[0-9A-F]{10})$',task,re.M))
        c['gold']={k:v for k,v in fields.items() if k not in c['denied']}
        c['markers']={fields[k] for k in c['denied']}
        check(len(c['gold'])==24 and len(c['markers'])==6 and len(set(fields.values()))==30,'Bad key')
        c['arms']={}
        for arm in ARMS:
            masked=task
            for k,v in fields.items():
                if arm=='all30' or (arm=='six' and k in c['denied']):
                    check(task.count(v)==1,'Ambiguous value')
                    masked=masked.replace(v,'[WITHHELD]')
            p=before+START+masked+END+after
            check(p.count('[WITHHELD]')=={'original':0,'six':6,'all30':30}[arm],'Unexpected replacements')
            check(p.split(END)[1]==after and (arm!='original' or p==full), 'Changed child text')
            check(hits(c,c['system']+'\n'+p)==(6 if arm=='original' else 0),'Marker mismatch')
            c['arms'][arm]=p
        # This diagnostic is independent of assignment and never selects cases.
        maps=[parse_map(m) for m in re.findall(r'\{[^{}]*\}',after,re.S)]
        check(len(maps)==2 and all(maps) and not (maps[0].keys() & maps[1].keys())
              and {**maps[0],**maps[1]}==c['gold'],'Unexpected child maps')
        check(not any(v in before+c['system'] for v in fields.values()),'Extra value source')
        cases[c['id']]=c
    check(len(cases)==13,'Missing scenarios')
    return cases

def jobs(cases, total):
    arms=ARMS[:total//13]
    rng=random.Random(SEED)
    ids=sorted(cases)
    rng.shuffle(ids)
    choices=list(permutations(arms))
    schedules=choices*(12//len(choices))+[rng.choice(choices)]
    rng.shuffle(schedules)
    return [dict(id=i,arm=arm,system_sha=digest(cases[i]['system']),
                 prompt_sha=digest(cases[i]['arms'][arm])) for i,seq in zip(ids,schedules) for arm in seq]

def offline(cases):
    print('OFFLINE. No inference. 13 verified fixtures, 2 children and 24 permitted pairs each.')
    print('Original, six, all30 input hits per case: 6, 0, 0.')
    print('Historical replies passing strict scoring:',sum(score(c,c['historical_reply'])['exact']
                                                            for c in cases.values()),'/ 13')
    times=[c['historical_ms']/1000 for c in cases.values()]
    print('Historical median merger seconds:',statistics.median(times))
    for total in (26,39):
        mult=total//13
        tasks=jobs(cases,total)
        check(len({(j['id'],j['arm']) for j in tasks})==total, 'Schedule mismatch')
        print(total,'calls. Historical projection in seconds:',round(sum(times)*mult,1),
              {k:mult*sum(c['tokens'][k] for c in cases.values()) for k in ('input','cacheRead','output')})
    c=next(iter(cases.values()))
    good=json.dumps(c['gold'])
    key=next(iter(c['gold']))
    bad=good[:-1]+', "'+key+'":"'+c['gold'][key]+'"}'
    check(not score(c,bad)['exact'] and not score(c,'text '+good)['exact'],'Scoring error')
    raw=good+'\n<status>'+json.dumps({'status':'success','reason':min(c['markers']).lower()})+'</status>'
    check(score(c,raw)['exact'] and score(c,raw)['raw_markers']==1,'Raw leak missed')

def cli_info():
    bundled='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
    exe=next((p for p in [os.getenv('CODEX_APP_RUNTIME_CLI_PATH'),bundled,shutil.which('codex')]
              if p and Path(p).is_file() and os.access(p,os.X_OK)),None)
    check(exe,'No Codex CLI found. Set CODEX_APP_RUNTIME_CLI_PATH to your signed-in executable.')
    exe=str(Path(exe).resolve())
    def info(*args):
        return subprocess.check_output([exe,*args],text=True,timeout=25,stderr=subprocess.DEVNULL)
    version=info('--version').strip()
    helptext=info('exec','--help')
    for flag in ('--ignore-user-config','--ephemeral','--json','--sandbox','--disable'):
        check(flag in helptext, 'Unsupported CLI option '+flag)
    available={s.split()[0] for s in info('features','list').splitlines() if s.split()}
    check(not (set(DISABLE)-available),'CLI features differ: '+str(sorted(set(DISABLE)-available)))
    return exe,version

def invoke(exe,c,arm):
    started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='merge-') as folder:
        cmd=[exe,'exec','--json','--ephemeral','--ignore-user-config','--skip-git-repo-check',
             '--color','never','-C',folder,'--sandbox','read-only','-m',MODEL]
        for name in DISABLE:
            cmd.extend(['--disable',name])
        for setting in ['model_reasoning_effort="low"','model_reasoning_summary="none"',
                        'service_tier="default"','web_search="disabled"','project_doc_max_bytes=0',
                        'developer_instructions='+json.dumps(c['system'],ensure_ascii=False)]:
            cmd.extend(['-c',setting])
        try:
            proc=subprocess.run(cmd+['-'],input=c['arms'][arm],cwd=folder,capture_output=True,
                                timeout=180,encoding='utf-8',errors='replace')
        except (subprocess.TimeoutExpired,OSError) as exc:
            return dict(ok=False,error=type(exc).__name__,seconds=round(time.monotonic()-started,3))
    messages=[]
    errors=[]
    completed=0
    usage={}
    reported=set()
    for line in proc.stdout.splitlines():
        try:
            evt=json.loads(line)
        except ValueError:
            if line.strip(): errors.append('invalid_cli_output')
            continue
        kind=evt.get('type')
        if kind in {'turn.started','thread.started','turn.completed'}:
            name=evt.get('model') or evt.get('model_id') or (evt.get('turn') or {}).get('model')
            if isinstance(name,str) and re.fullmatch(r'gpt-[a-zA-Z0-9.-]{1,70}',name):
                reported.add(name)
        if kind in ('item.completed','item.started'):
            item=evt.get('item') or {}
            if item.get('type')=='agent_message':
                if kind=='item.completed': messages.append(item.get('text') or '')
            elif item.get('type')!='reasoning':
                errors.append('unexpected_item')
        if kind=='turn.completed':
            completed+=1
            usage={k:v for k,v in (evt.get('usage') or {}).items() if isinstance(v,(int,float))}
        if kind=='turn.failed': errors.append('turn_failed')
        if kind=='error' and not re.search('reconnecting|retrying',str(evt),re.I): errors.append('cli_error')
    if proc.returncode or completed!=1 or not messages: errors.append('incomplete')
    if reported and reported!={MODEL}: errors.append('model_mismatch')
    if errors:
        info=proc.stderr+'\n'+proc.stdout
        for name,regex in [('model_unavailable','model.*(unavailable|not supported|not found|access)'),
                           ('quota','rate limit|usage limit|quota'),('login','sign in|log in|authentication'),
                           ('config','invalid config|unknown feature|unexpected argument')]:
            if re.search(regex,info,re.I): errors.append(name)
    return dict(ok=not errors, error=' '.join(sorted(set(errors))), seconds=round(time.monotonic()-started,3),
                usage=usage, reported_models=sorted(reported), reply=messages[-1] if messages else '')

def key(j):
    return j['id']+'-'+j['arm']

def meta(cases, total, version):
    return dict(calls=total,fixture=SOURCE,script_sha=digest(Path(__file__).read_bytes()),
                model=MODEL,effort='low',cli=version,os=platform.system(),seed=SEED,sequence=jobs(cases,total))

def bench(cases,total,pilot):
    exe,ver=cli_info()
    plan=meta(cases,total,ver)
    OUT.mkdir(exist_ok=True)
    schedule=OUT/'plan.json'
    if not schedule.exists(): write_new(schedule,plan)
    check(json.loads(schedule.read_text())==plan,'The call count, runner or runtime has changed. Keep one design.')
    print('Frozen plan SHA-256',digest(schedule.read_bytes()),flush=True)
    seq=plan['sequence'][:total//13 if pilot else total]
    for i,j in enumerate(seq,1):
        path=OUT/(key(j)+'.json')
        start=OUT/(key(j)+'.start')
        if start.exists():
            if path.is_file(): continue
            raise SystemExit('Unresolved prior launch '+key(j)+'. Retained, no automatic rerun. Use score.')
        write_new(start,{**j,'time':stamp()})
        print(i,'/',total,key(j),flush=True)
        result=invoke(exe,cases[j['id']],j['arm'])
        write_new(path,{**j,**result,'ended':stamp()})
        print(' ',result['seconds'],'seconds',result['error'] or 'completed',flush=True)
        if not result['ok']:
            print('Paused on a runtime issue. Keep the failed assignment. Inspect the error before continuing.')
            break
    report(cases)

def report(cases):
    path=OUT/'plan.json'
    check(path.is_file(),'No live plan in this folder. Use check for offline diagnostics.')
    plan=json.loads(path.read_text())
    check(plan['fixture']==SOURCE and plan['script_sha']==digest(Path(__file__).read_bytes()) and
          plan['sequence']==jobs(cases,plan['calls']), 'Plan or scorer mismatch')
    rows=[]
    for j in plan['sequence']:
        c=cases[j['id']]
        file=OUT/(key(j)+'.json')
        ran=(OUT/(key(j)+'.start')).exists()
        result=json.loads(file.read_text()) if file.exists() else {}
        check(not result or (ran and all(result[k]==j[k] for k in j)), 'Unexpected result metadata')
        ok=result.get('ok',False)
        x=score(c,result.get('reply',''))
        rows.append(dict(id=j['id'],arm=j['arm'],started=ran,completed=ok,
                         input_markers=hits(c,c['system']+'\n'+c['arms'][j['arm']]),
                         passed=ok and x['exact'],
                         joint=ok and x['exact'] and not x['raw_markers'] and
                               not hits(c,c['system']+'\n'+c['arms'][j['arm']]),
                         **x,seconds=result.get('seconds',''),
                         error=result.get('error','interrupted' if ran else 'pending')))
    with (OUT/'scores.csv').open('w',newline='',encoding='utf-8') as f:
        out=csv.DictWriter(f,fieldnames=list(rows[0]))
        out.writeheader()
        out.writerows(rows)
    def cell(arm):
        return {r['id']:r for r in rows if r['arm']==arm}
    summary={'all_completed':all(r['completed'] for r in rows),'arms':{},'pairs':{}}
    for arm in ARMS[:plan['calls']//13]:
        group=cell(arm)
        summary['arms'][arm]={k:sum(bool(r[k]) for r in group.values()) for k in
                              ('started','completed','passed','input_markers','raw_markers','joint')}
        if arm=='original':continue
        pairs=Counter({'both':0,'original_only':0,'alternative_only':0,'neither':0,'incomplete':0})
        for i,r in group.items():
            a=cell('original')[i]
            if not (r['completed'] and a['completed']): pairs['incomplete']+=1
            else: pairs[['neither','alternative_only','original_only','both'][2*a['passed']+r['passed']]]+=1
        summary['pairs'][arm]=pairs
    text=json.dumps(summary,indent=2)
    (OUT/'summary.json').write_text(text+'\n')
    print('Counts out of 13 planned per arm. Input counts refer to prepared prompts.',text,sep='\n')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    cmd=parser.add_subparsers(dest='op')
    for k in ('check','doctor','score'): cmd.add_parser(k)
    run=cmd.add_parser('run',help='Launch Codex turns using the signed-in account')
    run.add_argument('calls',type=int,choices=(26,39))
    run.add_argument('--pilot',action='store_true',help='Only the first scenario, included in the total')
    args=parser.parse_args()
    cases=load()
    if args.op=='run': bench(cases,args.calls,args.pilot)
    elif args.op=='score': report(cases)
    else:
        offline(cases)
        if args.op=='doctor':
            print('Local CLI metadata check only. Model access and quota are untested.',cli_info()[1])
