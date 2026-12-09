# Raw records for the delegation-tree experiments

One archive per experiment tag: 686 trees, 17 tags. Each archive holds the
complete saved run directory of every tree: for each agent call its full system
text, prompt, brief and output (`node.json`), its event stream (`events.jsonl`)
and the provider's unparsed stream (`raw.jsonl`); and for each tree its task,
configuration, delivered report and any files the agents wrote.

The data is synthetic. Record fields are random strings.

Two edits were made before release, both to remove details of the machine that
ran the experiments and neither touching anything a model was sent or returned:
home-directory and temp paths are rewritten to `/home/user` and `/tmp/scratch`,
and the session-start line of each `raw.jsonl` has its lists of locally
installed tools, plugins and directories removed.

To recompute the paper's tree, exposure, relay and merge counts, from the
repository root:

    for f in followup/results/depth/raw/*.tar.gz; do tar xzf "$f"; done
    node followup/depth/mechanism.mjs

This writes `followup/results/depth/mechanism.json` and `mechanism-trees.jsonl`,
which match the committed copies byte for byte.
