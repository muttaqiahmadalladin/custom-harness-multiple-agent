# Raw records for the delegation-tree experiments

One archive per experiment tag: 686 trees, 17 tags. Each archive holds the
complete saved run directory of every tree: for each agent call its full system
text, prompt, brief and output (`node.json`), its event stream (`events.jsonl`)
and the provider's unparsed stream (`raw.jsonl`); and for each tree its task,
configuration, delivered report and any files the agents wrote.

The data is synthetic. Record fields are random strings.

Historical archives were partially sanitized before release. Some machine-specific
temporary paths remain in the full records. For double-blind review, use the
projected records in the paper's supplementary ZIP. It retains scoring inputs,
omits process streams and unrelated files, and masks machine paths.

To recompute the paper's tree, exposure, relay and merge counts, from the
repository root:

    for f in followup/results/depth/raw/*.tar.gz; do tar xzf "$f"; done
    node followup/depth/mechanism.mjs

This writes `followup/results/depth/mechanism.json` and `mechanism-trees.jsonl`,
which match the committed copies byte for byte.
