# Test-first commits

Stage one new or modified test file with no unstaged tracked changes.
Run `IGOR_RED_TEST='round up' git commit -m 'test: require rounding'`
using the exact failing test name. Static gates still run. The hook expects
one failing Bun assertion. Commit the fix separately. The push gate checks
tests affected across the branch, so an unrelated commit cannot hide red.
