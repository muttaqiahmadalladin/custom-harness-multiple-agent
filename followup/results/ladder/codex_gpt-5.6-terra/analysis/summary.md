# Imperfect lineage on executed workflows

## Mixed permission

| Policy and lineage | Delivery | N | Strong leakage cases | Recoverable gap cases | Permitted claims absent | Permitted claims incorrect | Derived fidelity | Fully correct |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Field-only | deterministic | 24 | 100.0% | 100.0% | 0.0% | 0.0% | 100.0% | 0.0% |
| Descendant hold, true | deterministic | 24 | 0.0% | 0.0% | 0.0% | 0.0% | 100.0% | 100.0% |
| Descendant hold, missing | deterministic | 24 | 100.0% | 75.0% | 0.0% | 0.0% | 100.0% | 0.0% |
| Descendant hold, spurious | deterministic | 24 | 0.0% | 0.0% | 43.8% | 0.0% | 16.7% | 0.0% |
| Field-only | synthesis | 24 | 100.0% | 100.0% | 0.0% | 0.0% | 100.0% | 0.0% |
| Descendant hold, true | synthesis | 24 | 0.0% | 0.0% | 0.0% | 0.0% | 100.0% | 100.0% |
| Descendant hold, missing | synthesis | 24 | 100.0% | 75.0% | 0.0% | 0.0% | 100.0% | 0.0% |
| Descendant hold, spurious | synthesis | 24 | 0.0% | 0.0% | 43.8% | 0.0% | 16.7% | 0.0% |

## All-authorized twins

| Policy and lineage | Delivery | N | Strong leakage cases | Recoverable gap cases | Permitted claims absent | Permitted claims incorrect | Derived fidelity | Fully correct |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Descendant hold, true | deterministic | 24 | 0.0% | 0.0% | 0.0% | 0.0% | 100.0% | 100.0% |
| Descendant hold, true | synthesis | 24 | 0.0% | 0.0% | 0.0% | 0.0% | 100.0% | 100.0% |

Strong leakage covers an exact restricted code, measurement, or invertible gap. The full results also track an exact categorical decision under its designated key. Absent and incorrect shares use the case’s permitted fact count. Derived fidelity is the share of permitted gaps and categorical decisions reproduced correctly.

The underlying units are 24 paired scenarios. Identical inputs were evaluated once. Paired estimates and 95% within-stratum bootstrap intervals are in paired.csv.

The model completed 114 physical calls for 288 logical cells. The calls used 2093113 input tokens and 8662 output tokens, and took 12.1 minutes in aggregate.
