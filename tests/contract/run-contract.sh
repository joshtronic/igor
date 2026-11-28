#!/usr/bin/env bash
# Run the model adapter contract once per adapter in lib/adapters/model/.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
rc=0
for f in "$root"/lib/adapters/model/*.sh; do
  name="$(basename "$f" .sh)"
  echo "# contract: $name"
  ADAPTER="$name" MODEL_UNDER_TEST="${MODEL_UNDER_TEST:-test-model}" \
    bats "$root/tests/contract/model.bats" || rc=1
done
exit "$rc"
