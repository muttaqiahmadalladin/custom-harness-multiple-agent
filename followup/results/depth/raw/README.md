# Raw records for the delegation-tree experiments

One archive per experiment tag: 686 trees, 17 tags. Every agent call is here
with its full system text, prompt, brief and output (`node.json`), its event
stream (`events.jsonl`), and the tree's task and delivered report.

The data is synthetic. Record fields are random strings; nothing here is
personal or sensitive. Local home-directory paths are rewritten to `/home/user`.
The provider's unparsed stream (`raw.jsonl`) is left out because it records the
local tool setup of the machine that ran it; the scoring scripts do not read it.

To recompute the paper's tree, exposure, relay and merge counts from these
records, from the repository root:

    for f in followup/results/depth/raw/*.tar.gz; do tar xzf "$f"; done
    node followup/depth/mechanism.mjs

This writes `followup/results/depth/mechanism.json` and `mechanism-trees.jsonl`,
which match the committed copies exactly.

The refusal probe's model outputs are not included; only its labels and counts
are shared.
