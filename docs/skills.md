# Maintaining bundled skills

Maintain [plan](../skills/plan/SKILL.md), [tdd](../skills/tdd/SKILL.md),
[review](../skills/review/SKILL.md) and [design](../skills/design/SKILL.md)
here. A different distribution can fork the set. No runtime skill installer
or user registry is planned. Keep project-specific tasks in the project's
own commands. Never auto-load their instructions.

Run `bun run skill-diff` yourself outside an agent session. It contacts
public GitHub for the branches in [skill-sources.json](../checks/skill-sources.json).
For each changed revision, it compares the listed Markdown files at the
saved and current commits. Unlisted files are outside the comparison.
The initial revisions are tracking starting points, without an endorsement.
Review the patch, adapt useful ideas in your own words, and record the
new revision in a normal PR. Nothing advances automatically.

For a local candidate use `bun run skill-diff design /path/to/candidate`.
Keep it outside the project. This compares a stationary Markdown directory
to the working tree. New skills show all files as additions. Both commands
print diffs without installing or executing candidate content.

Check provenance and license before adapting material. Review the actual
Git diff again. Format validation cannot tell whether a skill improves
behavior. Test it on representative tasks and record observed failures.
