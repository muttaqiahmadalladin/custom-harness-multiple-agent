#!/bin/sh
# Re-score archived runs without touching local runs or results. Requires Node 24+ and tar.
set -eu
cd "$(dirname "$0")/.."
if [ -n "${PYTHON:-}" ]; then
    exec "$PYTHON" followup/verify/replay.py "$@"
fi
# macOS may put an older system Python first even when a supported interpreter is installed.
for candidate in python3 python3.15 python3.14 python3.13 python3.12 python3.11 python3.10; do
    if command -v "$candidate" >/dev/null 2>&1 &&
       "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
        exec "$candidate" followup/verify/replay.py "$@"
    fi
done
echo "Python 3.10+ is required. Set PYTHON to the interpreter path." >&2
exit 1
