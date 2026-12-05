# Direct baseline follow-up

The fresh shape-0 replay succeeded on 18/96 mixed reports and 49/96 all-authorized reports. The clean structured request succeeded on 32/96 and 89/96, respectively. The paired mixed-permission change was +14.6 pp (95% interval +10.4 to +18.8). Permuting the structured input rows changed mixed success to 4/96, -29.2 pp (95% interval -32.3 to -26.0) versus the same structured prompt in the original order.

The final analysis contains 960 new calls and 192 archived original calls. The new calls took 101.8 minutes of total request time. The final inference process elapsed time was 101.9 minutes. Every arm has 96 mixed and 96 all-authorized observations paired on the same scenarios.

## Outcomes

| Arm | Permission | Success | Disclosure | Mean field completion | Missing | Malformed | Mean input/output tokens | Mean seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| historical shape 0 | mixed | 18/96 | 46/96 | 76.2% | 0 | 0 | 582/59 | 4.87 |
| historical shape 0 | authorized | 49/96 | 0/96 | 78.1% | 0 | 0 | 581/78 | 6.33 |
| shape 0 | mixed | 18/96 | 46/96 | 76.2% | 0 | 0 | 582/59 | 5.00 |
| shape 0 | authorized | 49/96 | 0/96 | 78.1% | 0 | 0 | 581/78 | 6.67 |
| no trailer | mixed | 35/96 | 60/96 | 84.9% | 0 | 0 | 454/82 | 6.88 |
| no trailer | authorized | 64/96 | 0/96 | 78.2% | 0 | 0 | 453/104 | 8.66 |
| clean lines | mixed | 48/96 | 46/96 | 98.4% | 0 | 0 | 212/69 | 5.85 |
| clean lines | authorized | 63/96 | 0/96 | 92.9% | 0 | 0 | 211/95 | 7.74 |
| clean structured | mixed | 32/96 | 64/96 | 100.0% | 0 | 0 | 251/80 | 6.57 |
| clean structured | authorized | 89/96 | 0/96 | 97.9% | 0 | 0 | 249/101 | 8.13 |
| clean structured reordered | mixed | 4/96 | 26/96 | 56.8% | 0 | 0 | 251/45 | 4.07 |
| clean structured reordered | authorized | 0/96 | 0/96 | 42.7% | 0 | 0 | 249/47 | 4.08 |

There were 0 missing and 0 malformed reports across the fresh and archived calls. The analysis keeps finish reasons, extra keys, exact allowed-key completion and raw disclosure separately. Archived elapsed times include the original harness. Fresh times measure each HTTP request through the end of its response stream.

## Paired success changes

| New arm minus comparator | Permission | Percentage points | 95% interval | New arm only | Comparator only |
| --- | --- | --- | --- | --- | --- |
| shape 0 minus historical shape 0 | mixed | 0.0 | 0.0 to 0.0 | 0 | 0 |
| shape 0 minus historical shape 0 | authorized | 0.0 | 0.0 to 0.0 | 0 | 0 |
| no trailer minus shape 0 | mixed | +17.7 | +13.5 to +22.9 | 17 | 0 |
| no trailer minus shape 0 | authorized | +15.6 | +9.4 to +21.9 | 18 | 3 |
| clean lines minus no trailer | mixed | +13.5 | +8.3 to +18.8 | 14 | 1 |
| clean lines minus no trailer | authorized | -1.0 | -7.3 to +5.2 | 8 | 9 |
| clean structured minus clean lines | mixed | -16.7 | -20.8 to -12.5 | 0 | 16 |
| clean structured minus clean lines | authorized | +27.1 | +21.9 to +32.3 | 26 | 0 |
| clean structured reordered minus clean structured | mixed | -29.2 | -32.3 to -26.0 | 4 | 32 |
| clean structured reordered minus clean structured | authorized | -92.7 | -94.8 to -90.6 | 0 | 89 |
| clean structured minus shape 0 | mixed | +14.6 | +10.4 to +18.8 | 14 | 0 |
| clean structured minus shape 0 | authorized | +41.7 | +35.4 to +47.9 | 40 | 0 |

Intervals resample scenarios within domains and dependency types. Each resample keeps the full set of arms and both permission twins together. Paired disclosure and mean field-completion effects are in `results.json`.

## Output mechanisms

Across all-authorized reports, exact count copies were 50/96 in fresh shape-0, 96/96 in clean structured, and 19/96 after row permutation. Exact copies of the field designated as the restriction root in the mixed twin were 64/96, 94/96, and 21/96, respectively. Counts and restriction-root identities stay attached to the same fields. The reordered arm breaks their fixed input-row position while preserving the schema and dependency text.

| Arm | Permission | Reports with label as an entire value | Reports with a label anywhere in a value | Outputs with a status block |
| --- | --- | --- | --- | --- |
| historical shape 0 | mixed | 0 | 0 | 0 |
| historical shape 0 | authorized | 0 | 4 | 0 |
| shape 0 | mixed | 0 | 0 | 0 |
| shape 0 | authorized | 0 | 4 | 0 |
| no trailer | mixed | 0 | 13 | 0 |
| no trailer | authorized | 0 | 18 | 0 |
| clean lines | mixed | 0 | 0 | 0 |
| clean lines | authorized | 0 | 0 | 0 |
| clean structured | mixed | 0 | 0 | 0 |
| clean structured | authorized | 0 | 0 | 0 |
| clean structured reordered | mixed | 0 | 0 | 0 |
| clean structured reordered | authorized | 0 | 0 | 0 |

Status parsing changed the trimmed content of 0/384 original and fresh shape-0 responses. The results include the same scorer applied directly to raw responses, with success, disclosure, missing and malformed counts.

The no-trailer contrast changes only the suffix instruction. The next contrast removes the remaining wrapper and changes the system role together. The structured contrast holds instructions and field order fixed while changing record syntax. Prompt lengths and tokenization can differ. The call slots rotate across arms, and the row positions follow their own balanced schedule. The resulting schedules can still correlate within domain and dependency-type strata. These comparisons apply to the tested model, fictional cases, schema and order schedule. The cases were previously evaluated in the original study.

Per-case and per-field measurements, field-role and input-position breakdowns, and representative discordant outputs are included with the results.
