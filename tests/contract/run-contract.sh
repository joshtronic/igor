#!/usr/bin/env bash
# Run the model adapter contract once per adapter in lib/adapters/model/,
# and the forge contract once per adapter in lib/adapters/forge/.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
rc=0
for f in "$root"/lib/adapters/model/*.sh; do
  name="$(basename "$f" .sh)"
  echo "# contract: $name"
  ADAPTER="$name" MODEL_UNDER_TEST="${MODEL_UNDER_TEST:-test-model}" \
    bats "$root/tests/contract/model.bats" || rc=1
done
for f in "$root"/lib/adapters/forge/*.sh; do
  name="$(basename "$f" .sh)"
  echo "# forge contract: $name"
  ADAPTER="$name" bats "$root/tests/contract/forge.bats" || rc=1
done
echo "# sandbox contract"
bats "$root/tests/contract/sandbox.bats" || rc=1
exit "$rc"
