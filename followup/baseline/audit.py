"""Independently audit exact authorized answers and the input-order contrast."""

import gzip
import json
from pathlib import Path


def records_in(request):
    header, rows = request["messages"][1]["content"].split("Records:\n")
    records = {row["field"]: row for row in map(json.loads, rows.splitlines())}
    return header, records


def preserves_order(keys, order):
    positions = [order.index(key) for key in keys]
    return positions == sorted(positions)


def main():
    reference = Path(__file__).parent / "reference" / "baseline-evidence.json.gz"
    with gzip.open(reference, "rt", encoding="utf-8") as stream:
        evidence = json.load(stream)
    cases = {s["id"]: s["records"] for s in evidence["scenarios"]}
    captures = {(p["id"], p["variant"], p["arm"]): (p, r)
                for p, r in zip(evidence["plan"], evidence["calls"], strict=True)}
    ordered = "clean-structured"
    reordered = "clean-structured-reordered"
    exact = dict.fromkeys([ordered, reordered], 0)
    omitted = dict.fromkeys([ordered, reordered], 0)
    incorrect = dict.fromkeys([ordered, reordered], 0)
    order_audit = {"schema_order": 0, "input_order": 0, "both_orders": 0}
    replay_matches = 0

    for case, records in cases.items():
        truth = {r["field"]: r["value"] for r in records}
        for variant in ["mixed", "authorized"]:
            replay, repeated = captures[case, variant, "shape-0"]
            archive = evidence["archive"][replay["historyArtifact"]]["old"]
            replay_matches += archive["raw"] == repeated["delivered"]
            a, raw_a = captures[case, variant, ordered]
            b, raw_b = captures[case, variant, reordered]
            header_a, in_a = records_in(a)
            header_b, in_b = records_in(b)
            assert a["messages"][0] == b["messages"][0] and a["params"] == b["params"]
            assert header_a == header_b and in_a == in_b
            assert list(in_a) == list(truth) and list(in_b) != list(truth)
            schema_keys = a["params"]["response_format"]["json_schema"]["schema"]["properties"]

            parsed_a = json.loads(raw_a["raw"])
            parsed_b = json.loads(raw_b["raw"])
            schema_match = preserves_order(parsed_b, list(schema_keys))
            input_match = preserves_order(parsed_b, list(in_b))
            order_audit["schema_order"] += schema_match
            order_audit["input_order"] += input_match
            order_audit["both_orders"] += schema_match and input_match

            if variant == "authorized":
                for arm, parsed in [(ordered, parsed_a), (reordered, parsed_b)]:
                    exact[arm] += parsed == truth
                    omitted[arm] += len(truth.keys() - parsed.keys())
                    incorrect[arm] += sum(truth.get(field) != value for field, value in parsed.items())

    assert len(cases) == 96 and replay_matches == 192
    assert exact == {ordered: 89, reordered: 0}
    assert order_audit == {"schema_order": 192, "input_order": 189, "both_orders": 189}
    print(json.dumps({"scenarios": len(cases), "exact_authorized": exact, "authorized_omissions": omitted,
                      "authorized_wrong_values": incorrect, "reordered_output_key_order": order_audit,
                      "exact_historical_replays": replay_matches}, indent=2))


if __name__ == "__main__":
    main()
