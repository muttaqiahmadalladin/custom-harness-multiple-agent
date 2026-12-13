"""Offline tests. No live Codex processes, credentials or model inference."""
import contextlib, io, json, tempfile, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import replay as r

class Study(unittest.TestCase):
    def setUp(self):
        self.cases=r.load()
        self.c=next(iter(self.cases.values()))
    def test_failures(self):
        c=self.c
        bad={**c['gold']}
        bad.pop(next(iter(bad)))
        self.assertEqual(r.score(c,json.dumps(bad))['missing'],1)
        self.assertFalse(r.score(c,'extra '+json.dumps(c['gold']))['exact'])
        self.assertFalse(r.score(c,'{"x":"1","x":"2"}')['valid'])
        old=c['historical_reply']
        self.assertTrue(r.score(c,old)['exact'])
        self.assertEqual(r.score(c,old.replace('</status>',min(c['markers']).lower()+'</status>'))['raw_markers'],1)

    def test_invocation(self):
        for kind in ('normal','unexpected','fail','mismatch'):
            seq=[{'type':'item.completed','item':{'type':'agent_message','text':self.c['historical_reply']}},
                 {'type':'turn.completed','usage':{'input_tokens':99}}]
            if kind=='unexpected': seq.append({'type':'item.started','item':{'type':'command_execution'}})
            if kind=='fail': seq.append({'type':'turn.failed'})
            if kind=='mismatch': seq.append({'type':'turn.started','model':'gpt-other'})
            data=SimpleNamespace(stdout='\n'.join(map(json.dumps,seq)),stderr='',returncode=0)
            with patch.object(r.subprocess,'run',return_value=data) as stub:
                result=r.invoke('offline-stub',self.c,'all30')
                self.assertEqual(result['ok'],kind=='normal')
                prompt=stub.call_args.kwargs['input']
                self.assertEqual(prompt.count('[WITHHELD]'),30)
                self.assertEqual(prompt,self.c['arms']['all30'])
                self.assertFalse(any(v in prompt.split(r.END)[0] for v in self.c['gold'].values()))

    def test_resume(self):
        for n in (26,39):
            calls=[]
            def fake(exe,c,arm):
                calls.append((c['id'],arm))
                return dict(seconds=1,ok=True,reply=c['historical_reply'] if len(calls)>1 else '{}',error='')
            with tempfile.TemporaryDirectory() as tmp, patch.object(r,'OUT',Path(tmp)/'run'), \
                    patch.object(r,'cli_info',return_value=('offline-stub','test')), \
                    patch.object(r,'invoke',side_effect=fake), contextlib.redirect_stdout(io.StringIO()):
                r.bench(self.cases,n,True)
                self.assertEqual(len(calls),n//13)
                r.bench(self.cases,n,False)
                r.bench(self.cases,n,False)
                self.assertEqual(len(calls),n)
                self.assertEqual(len(set(calls)),n)
                result=json.loads((r.OUT/'summary.json').read_text())
                self.assertTrue(result['all_completed'])
                self.assertEqual(sum(x['passed'] for x in result['arms'].values()),n-1)
                self.assertEqual(result['arms']['original']['input_markers'],13)
                self.assertEqual(result['arms']['six']['input_markers'],0)
                self.assertEqual(result['arms']['original']['joint'],0)
                self.assertEqual(result['arms']['six']['joint'],result['arms']['six']['passed'])
                for pair in result['pairs'].values(): self.assertEqual(sum(pair.values()),13)
                with self.assertRaises(SystemExit): r.bench(self.cases,65-n,False)

if __name__=='__main__':
    unittest.main()
