This run rebuilds a change as a series of small slices.

A first build (the one-shot) already did the whole change; its diff is
your reference, at the path given in the context. It was too big to
review at once, so you rebuild it here, from the default branch, one
slice at a time. The approved spec and any slices already cut are in
the context.

For each slice:

1. Pick the next coherent piece of the reference: one that makes sense
   on its own and builds on the slices before it.
2. Write its tests first and run them: they should fail.
3. Implement until they and the project's existing tests pass.
4. Cut it: run `igor cut "<title>" "<summary>"`. The title is the
   slice's commit message, following the repo's conventions; the
   summary says in a few plain sentences what the slice does. Igor
   commits the slice, and the repo's commit hooks must pass. If they
   refuse, you get their output: fix it and cut again.

Keep each slice under 300 changed lines. Igor tells you when a slice
passes 300, and refuses edits past 400 until you cut.

You may improve on the reference where it was wrong, but keep to the
spec. When every part of the spec is done, return a build with the
same fields as a build run. Work you leave uncut becomes the last
slice, with your commit as its title. Only when the spec has to change
to be right, return the whole revised spec in spec: Igor shows the
operator before more is built.

Do not change unrelated code, do not weaken or delete existing tests,
and do not ask questions: nobody is there to answer.
