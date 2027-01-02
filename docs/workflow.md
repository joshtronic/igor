# Direct work in a checkout

These are design decisions for the interactive assistant. See [TODO](../TODO.md)
for implementation status.

## Conversation

Answer the question first. Prefer a short response with one concrete example.
When a choice matters, ask the operator what must happen before suggesting
options. Challenge the weakest assumption. Weigh alternatives against the same
constraints, including leaving things alone. Explain what would change the
recommendation. Avoid a sequence of leading yes-or-no questions.

An explicit discussion stays read-only. A question during an authorized build
does not cancel the work. Keep moving through reversible steps. Stop for a
material decision, unexpected user changes or an action outside the grant.

## A spec that survives interruption

A bug may need one example. For a feature, write down the goal, exclusions,
constraints, important failure modes and what the operator expects to observe.
Keep this in the conversation unless asked to persist it. Replace obsolete
requirements when intent changes. Do not leave conflicting corrections in
comments or mistake a new constraint for permission to undo prior work.

Use Mermaid when branches or recovery matter. A timeout cannot prove success.

```mermaid
flowchart LR
    A[Publish times out] --> B{Remote has the commit?}
    B -->|Yes| C[Record success]
    B -->|No| D[Check whether retry is safe]
    B -->|Unknown| E[Pause and report uncertainty]
```

Ask which failure matters most. Map that outcome to a failing assertion.
Let the operator steer the test cases. Run the focused example before and
after the change, then the project gates. Keep tests and implementation
in separate signed commits when authorized. Never add agent attribution.
Publish only a passing tip. Push, PR creation and merge are separate decisions.

## Terminal

Start in the current directory. Keep the current pane and user keybindings.
No project registration, forge login, daemon or multiplexer is required.
In tmux, set a short pane title by default. Respect manual renames. Restore
the previous title only if the assistant still owns it. Notify once on a
decision or when work finishes while the operator is away. Keep private
content out of notifications. Support quiet mode.

Try `/diff` beside the conversation on wide terminals. Fall back to the
current pane's pager on narrow screens or outside tmux. Search with `/`,
quit with `q` and restore the draft. Show the base and distinguish staged,
unstaged and untracked work. Never stage changes during review.

## Commands and boundaries

Run known programs directly with argument arrays and a controlled environment.
Do not source interactive shell startup files or assume aliases exist.
For example, an alias for `cp -i` can cause a background copy to hang.
Preserve the intent of the alias by refusing an unexpected overwrite in code.
Keep the operator's editor, pager and interactive shell preferences intact.

Use a separate worktree for autonomous changes. Preserve staged, unstaged
and untracked work. Offer in-place editing when local changes matter.
A linked worktree shares Git metadata. Independently enforce permissions on
files, processes, network access and Git operations outside the model.

## Server handoff

Keep the destination in external project settings. For example, map
`holidayapi` to `hapi@agents.sherver.org`. Default the remote project to
the local name and allow an explicit override. Respect SSH host aliases.

Chat and edits stay local. Only an explicit handoff contacts the server.
Use a fixed SSH command with structured input and agent forwarding disabled.
Verify the registered project and repository identity before submitting
a ticket. Transfer the agreed scope and published revision. Never silently
copy working files or credentials. Reconcile by request ID before retrying.

Adapted from [Tronic](https://github.com/joshtronic/tronic/tree/6d10c23713771d320f4ea64f6a58f3edf965aac2).
