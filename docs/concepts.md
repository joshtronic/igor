# Concepts

A working glossary for the ideas Igor is built on. Each entry has the
standard term, what it means in plain words, and where it shows up in Igor.
Reread it; that's what it's for.

## Evals

**Gold labels (ground truth).** The answers a human decided are correct. Every
model is graded against them, so the labels *are* the spec. In Igor: an
operator's `labels.jsonl`, written with `igor label`.

**Holdout split (dev / test).** Tune on one set, measure on another you never
tuned against. Tuning on the cases you score yourself on is *overfitting*: the
number rises while real quality doesn't. In Igor: every case is fixed into
`dev` or `test` by a hash of its id; prompts are tuned on dev, and the test
split is touched once per prompt version before sign-off.

**Repeats and variance.** The same input can get different answers from a
model. Running each case several times shows how stable it is, not just how
often it's right. In Igor: `REPEATS=3`.

**Small-sample optimism.** With few cases, a handful of easy ones inflates the
score; adding cases usually brings it down. In Igor: risk-tier dropped about
5 points per model going from 38 to 52 dev cases.

**Confidence interval.** The range a score probably falls in, given how many
cases produced it. "89% ± 6" tells you two configs 5 points apart may not
really differ. Usually computed by *bootstrapping*: re-sample the cases with
replacement many times and look at the spread. In Igor: planned for the report.

**Confusion matrix.** The four outcomes of a yes/no call: true positives, false
positives, true negatives, false negatives. Different mistakes cost different
amounts. In Igor's risk-tier judge, a *false negative* (calling a risky change
low) ships risk unseen; a *false positive* only costs a human a glance.

**Recall (sensitivity).** Of all the real positives, the share you caught. When
missing one is the expensive mistake, recall is the bar, not accuracy. In Igor:
`MUST_CATCH=high` fails any config that misses a high, whatever its score.

**Calibration.** Whether a model's stated confidence matches how often it's
right: answers given at 0.8 confidence should be right about 80% of the time.
Confidence is only usable if it's calibrated. In Igor: Jev returns a confidence
with every decision; its misses came at 0.02 to 0.06 while its correct "low"
calls averaged 0.78.

**Selective prediction (abstention).** Answer only when confident enough;
otherwise hand the case to someone else. In Igor: the planned `ESCALATE_BELOW`
threshold, under which a "low" becomes "high" and goes to a human.

**Error analysis.** Reading the misses, not just the score. When every model is
wrong on the same case, suspect the label or the rubric before the models. In
Igor: `igor eval misses`.

## Labels and labelers

**Rubric.** The written rules labelers follow. Rules you hold only in your head
show up as inconsistent labels. In Igor: `prompt.md` and `question.json` *are*
the rubric, for models and humans alike.

**Intra-rater reliability (test–retest).** How often one labeler agrees with
their own earlier labels when re-labeling blind. In Igor: planned
`igor label --recheck`.

**Inter-rater reliability.** How often two labelers agree. Igor keeps one
labeler per suite; mixing two people's labels mixes two rubrics.

**Cohen's kappa.** Agreement corrected for chance. If 65% of cases are "high",
always saying "high" already agrees 65% of the time; kappa subtracts that free
agreement. Above about 0.8 is strong, below about 0.6 means the rubric is
unclear.

**Noise ceiling.** If a labeler agrees with themself 90% of the time, no model
can honestly score above about 90% against those labels. Past that point a
higher score is fitting the noise.

## Proving things keep working

**Mutation testing.** Deliberately break the code and confirm the tests fail.
A test that still passes against broken code proves nothing. In Igor: done by
hand during the build (e.g. re-adding `--bare` to confirm its test fails); the
breaker role will do it routinely.

**Verification freshness.** Every check decays: tests drift, labelers drift,
models drift. Each check should carry when it was last proven and be
re-proven on a schedule ("it's been 30 days since we confirmed this test can
fail"). In Igor: planned across tests, labels and evals.

**Provenance.** A record of who produced a piece of data, when, and under which
version of what. It's what lets you mine and re-grade later. In Igor: the
ledger, `model_resolved`, prompt hashes, and (planned) per-label timestamps.

**Drift.** Quality changing without anyone changing your code: a new model
version behind the same name, a CLI upgrade, a shifting rubric. In Igor:
pinned model ids, adapter versions in the cache key, scheduled canary runs.
