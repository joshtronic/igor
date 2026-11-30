#!/usr/bin/env bash
# lib/eval.sh -- eval suites, the model matrix runner, and its report.
#
# A suite is a directory (evals/<name>/):
#   suite.conf    KIND=judge|call|turn (turn suites: lib/exam-run.sh), ROLE, PASS_SCORE, REPEATS, MUST_CATCH (optional: a label
#                 that must never be missed), ESCALATE_BELOW (optional: answers other
#                 than MUST_CATCH below this confidence become MUST_CATCH), RULES
#                 (optional: a rules file of deterministic decisions, see below),
#                 MAX_COST_PER_DECISION and MAX_P95_MS (optional budgets: a config
#                 over either fails, as does an unknown cost under a cost budget), MATRIX=adapter:model:effort (repeatable)
#   prompt.md     the prompt (for judge suites, prepended to the question's instructions)
#   question.json judge suites: {"type":"choice","instructions":...,"criteria":{...}}
#   cases.jsonl   {"id":..., "state":{...}}
#   labels.jsonl  {"id":..., "split":"dev|test", "labeler":..., "answer":...}
# rules.conf (when RULES names it): one rule per line, "<file|subject> <label>
# <regex>"; '#' comments and blank lines are ignored. A case whose subject or
# any changed path matches is decided by the first matching rule and never
# reaches a model (a rules-then-model cascade).
# Responses are cached by (adapter, adapter version, model, effort, prompt
# hash, case, repeat): a rerun with nothing changed makes no model calls.

# Missing keys are normal (defaults apply); never let grep's exit 1 trip errexit.
_eval_conf() { { grep -E "^$2=" "$1/suite.conf" || true; } | head -n1 | cut -d= -f2-; }
_eval_matrix() { { grep -E '^MATRIX=' "$1/suite.conf" || true; } | cut -d= -f2-; }

# eval_suite_dir NAME_OR_PATH -- resolve a suite name to its directory.
eval_suite_dir() {
  if [ -d "$1" ]; then (cd "$1" && pwd)
  elif [ -d "${IGOR_ROOT:-$(igor_root)}/evals/$1" ]; then printf '%s\n' "${IGOR_ROOT:-$(igor_root)}/evals/$1"
  else die "no such eval suite: $1"; fi
}

# eval_data_dir SUITE_DIR -- where a suite's cases.jsonl and labels.jsonl live.
# Definitions (prompt, question, config) are public; case data and the
# operator's labels are private, under IGOR_EVAL_DATA_DIR/<suite>/. Unset
# fails closed: private data must never fall back into the public repo.
eval_data_dir() {
  [ -n "${IGOR_EVAL_DATA_DIR:-}" ] || die "IGOR_EVAL_DATA_DIR is not set (eval data is private; point it at your datasets checkout)"
  printf '%s/%s\n' "$IGOR_EVAL_DATA_DIR" "$(basename "$1")"
}

# How a judge suite's prompt is composed (prompt.md prepended to the
# question's instructions). Bump when that composition changes.
_EVAL_COMPOSE=v1

# eval_input_hash SUITE_DIR -- sha256 over what the model actually receives
# (prompt.md, question.json, KIND, composition). Keys the response cache, so
# changing only the bar (PASS_SCORE, MUST_CATCH, ESCALATE_BELOW...) re-scores
# from cache instead of re-billing every call.
eval_input_hash() {
  local f
  {
    printf 'compose %s\nkind %s\n' "$_EVAL_COMPOSE" "$(_eval_conf "$1" KIND)"
    for f in prompt.md question.json; do
      [ -f "$1/$f" ] || continue
      printf '%s %s\n' "$f" "$(wc -c < "$1/$f" | tr -d ' ')"
      cat "$1/$f"
    done
  } | sha256_hex
}

# eval_prompt_hash SUITE_DIR -- sha256 over everything that shapes the
# suite's behavior or its bar: suite.conf (except MATRIX), prompt.md,
# question.json, each framed by name and size, plus the composition version.
eval_prompt_hash() {
  local f
  {
    printf 'compose %s\n' "$_EVAL_COMPOSE"
    # suite.conf minus MATRIX lines: the bar is part of the prompt's identity,
    # the list of configs graded against it is not (sign-off binds the config).
    local conf; conf=$({ grep -vE '^MATRIX=' "$1/suite.conf" || true; })
    printf 'suite.conf %s\n%s\n' "${#conf}" "$conf"
    local rules; rules=$(_eval_conf "$1" RULES)
    if [ -n "$rules" ] && [ -f "$1/$rules" ]; then
      printf 'rules %s\n' "$(wc -c < "$1/$rules" | tr -d ' ')"; cat "$1/$rules"
    fi
    for f in prompt.md question.json; do
      [ -f "$1/$f" ] || continue
      printf '%s %s\n' "$f" "$(wc -c < "$1/$f" | tr -d ' ')"
      cat "$1/$f"
    done
  } | sha256_hex
}

# _eval_apply_rules RULES_FILE ITEMS_FILE -- annotate each item with the label
# of the first matching rule (field "rule"), in place.
_eval_apply_rules() {
  local rules
  rules=$(grep -vE '^[[:space:]]*(#|$)' "$1" | awk '{ kind=$1; label=$2; $1=""; $2=""; sub(/^ +/, ""); printf "%s\t%s\t%s\n", kind, label, $0 }' \
    | jq -Rsc 'split("\n") | map(select(length > 0) | split("\t") | {kind: .[0], label: .[1], re: .[2]})')
  jq -c --argjson rules "$rules" '
    . as $it
    | ([$rules[] | . as $r | select(
          ($r.kind == "subject" and (($it.state.subject // "") | test($r.re)))
          or ($r.kind == "file" and ([($it.state.files // [])[] | select(test($r.re))] | length > 0)))
       ] | first | .label) as $rule
    | if $rule then . + {rule: $rule} else . end' "$2" > "$2.tmp" && command mv -f "$2.tmp" "$2"
}

# eval_run SUITE_DIR SPLIT [ADAPTER:MODEL]
eval_run() {
  local dir="$1" split="$2" filter="${3:-}"
  local suite kind role pass repeats hash labelers work entry adapter model effort cap ver run_id burst bpart
  suite=$(basename "$dir")
  kind=$(_eval_conf "$dir" KIND); role=$(_eval_conf "$dir" ROLE)
  pass=$(_eval_conf "$dir" PASS_SCORE); repeats=$(_eval_conf "$dir" REPEATS)
  if [ "$kind" = turn ]; then repeats=${repeats:-1}; else repeats=${repeats:-3}; fi
  if ! { [ -n "$kind" ] && [ -n "$role" ] && [ -n "$pass" ]; }; then die "suite $suite: KIND, ROLE and PASS_SCORE are required"; fi
  case "$kind" in judge) cap=judge ;; call) cap=call ;; turn) cap=turn ;; *) die "suite $suite: unknown KIND $kind" ;; esac
  local data; data=$(eval_data_dir "$dir")
  if ! { [ -f "$data/cases.jsonl" ] && [ -f "$data/labels.jsonl" ]; }; then die "suite $suite: no cases/labels in $data"; fi
  labelers=$(jq -rs '[.[].labeler] | unique | join(" ")' "$data/labels.jsonl")
  [ "$(wc -w <<<"$labelers")" -eq 1 ] || die "suite $suite has more than one labeler ($labelers); pick one"
  hash=$(eval_prompt_hash "$dir")
  local ihash; ihash=$(eval_input_hash "$dir")
  work=$(mktemp -d)
  [ "$kind" != turn ] || exam_turn_prepare "$dir"
  if [ "$kind" = judge ]; then
    jq --rawfile p "$dir/prompt.md" \
      '.instructions = (if ($p | test("\\S")) then $p + "\n\n" + .instructions else .instructions end)' \
      "$dir/question.json" > "$work/question.json"
  fi
  if [ "$kind" = turn ]; then
    exam_turn_items "$dir" "$data" "$split" "$work/items.jsonl"
  else
    jq -cn --slurpfile c "$data/cases.jsonl" --slurpfile l "$data/labels.jsonl" --arg s "$split" '
      $l[] | select(.split == $s) as $lab
      | ($c[] | select(.id == $lab.id)) as $case
      | {id: $lab.id, answer: $lab.answer, state: $case.state}' > "$work/items.jsonl"
  fi
  [ -s "$work/items.jsonl" ] || die "suite $suite: no labeled cases in split '$split'"
  local rules_file; rules_file=$(_eval_conf "$dir" RULES)
  if [ -n "$rules_file" ]; then
    [ -f "$dir/$rules_file" ] || die "suite $suite: RULES file not found: $rules_file"
    _eval_apply_rules "$dir/$rules_file" "$work/items.jsonl"
  fi

  while IFS= read -r entry; do
    IFS=: read -r adapter model effort bpart <<<"$entry"
    effort=${effort:--}
    burst=NULL
    if [ -n "$bpart" ]; then
      [[ "$bpart" =~ ^burst=([0-9]+)$ ]] || die "suite $suite: bad matrix field '$bpart' (want burst=N)"
      [ "$kind" = turn ] || die "suite $suite: burst= only applies to KIND=turn"
      burst="${BASH_REMATCH[1]}"
    fi
    [ -z "$filter" ] || [ "$filter" = "$adapter:$model" ] || continue
    model_id_pinned "$model" || die "suite $suite: model '$model' looks like an alias; pin a full versioned model id"
    _model_load "$adapter" "$model" "$cap" || die "suite $suite: $adapter can't $cap"
    ver=$("$(model_fn "$adapter" version)")
    run_id=$(db_query "INSERT INTO eval_runs(suite,prompt_hash,adapter,model,effort,split,repeats,started_at,burst)
      VALUES ($(db_quote "$suite"),$(db_quote "$hash"),$(db_quote "$adapter"),$(db_quote "$model"),
              $(db_quote "$effort"),$(db_quote "$split"),$((repeats)),$(db_quote "$(date -u +%Y-%m-%dT%H:%M:%SZ)"),$burst);
      SELECT last_insert_rowid() AS id;" | jq '.[0].id')
    if [ "$kind" = turn ]; then
      _exam_run_config "$dir" "$suite" "$repeats" "$hash" "$work" "$run_id" "$adapter" "$ver" "$model" "$effort" "$pass" "$burst"
      continue
    fi
    _eval_run_config "$dir" "$suite" "$kind" "$role" "$repeats" "$ihash" "$work" "$run_id" "$adapter" "$ver" "$model" "$effort" "$pass"
  done < <(_eval_matrix "$dir")
  command rm -rf "$work"
}

# _eval_call_one KIND ROLE SUITE DIR WORK ID REPEAT ADAPTER MODEL EFFORT STATE OUT
_eval_call_one() {
  if [ "$1" = judge ]; then
    model_judge "eval:$2" "eval:$3:$6#$7" "$8" "$9" "${10}" "$5/question.json" "${11}" "${12}" || true
  else
    model_call "eval:$2" "eval:$3:$6#$7" "$8" "$9" "${10}" "$4/prompt.md" "${11}" "${12}" || true
  fi
}

# _eval_fid CASE_ID -- a filename-safe stand-in for a case id. Real ids are
# owner/repo@sha, and a slash in a scratch filename is a directory.
_eval_fid() { printf '%s' "$1" | sha256_hex | cut -c1-16; }

# _eval_prefetch KIND ROLE SUITE DIR WORK RUN_ID REPEATS HASH ADAPTER VER MODEL EFFORT CONC
# Phase one of a concurrent run (IGOR_EVAL_CONCURRENCY, default 4): make every
# uncached, non-rule model call with up to CONC in flight. Grading (phase two)
# stays serial, so results match a serial run. A limit/auth failure drops a
# stop file and no new calls start.
_eval_prefetch() {
  local kind="$1" role="$2" suite="$3" dir="$4" work="$5" run_id="$6" repeats="$7"
  local hash="$8" adapter="$9" ver="${10}" model="${11}" effort="${12}" conc="${13}"
  local item id fid state r key out
  while IFS= read -r item <&3; do
    [ -n "$(jq -r '.rule // empty' <<<"$item")" ] && continue
    id=$(jq -r .id <<<"$item"); state=$(jq -c .state <<<"$item")
    fid=$(_eval_fid "$id")
    printf '%s\n' "$state" > "$work/state-$run_id-$fid.json"
    for ((r = 1; r <= repeats; r++)); do
      key=$(printf '%s|%s|%s|%s|%s|%s|%s' "$adapter" "$ver" "$model" "$effort" "$hash" "$state" "$r" | sha256_hex)
      if [ -s "$IGOR_STATE_DIR/eval-cache/$key/meta.json" ] \
         && jq -e '.ok' "$IGOR_STATE_DIR/eval-cache/$key/meta.json" >/dev/null; then
        continue
      fi
      [ -f "$work/stop-$run_id" ] && break 2
      while [ "$(jobs -rp | wc -l)" -ge "$conc" ]; do wait -n || true; done
      [ -f "$work/stop-$run_id" ] && break 2
      out="$work/out-$run_id-$fid-$r"
      mkdir -p "$out"; : > "$out/.started"
      (
        # .done marks a call that finished normally (success or adapter
        # failure); a die inside the call leaves .started without .done, and
        # phase two then abandons the run instead of trusting its results.
        _eval_call_one "$kind" "$role" "$suite" "$dir" "$work" "$id" "$r" "$adapter" "$model" "$effort" \
          "$work/state-$run_id-$fid.json" "$out"
        : > "$out/.done"
        k=$(jq -r '.kind // "other"' "$out/meta.json" 2>/dev/null || echo other)
        if [ "$k" = limit ] || [ "$k" = auth ]; then : > "$work/stop-$run_id"; fi
      ) &
    done
  done 3< "$work/items.jsonl"
  wait || true
}

# _eval_pcts -- latencies (ms) on stdin -> "P50 P95" (nearest rank; the p95
# equals the max below 20 samples). "0 0" with no samples.
_eval_pcts() {
  { grep -E '^[0-9]+$' || true; } | sort -n | awk '{a[NR]=$1} END{
    i=int(NR*0.95+0.999); if(i<1)i=1
    printf "%d %d\n", (NR ? a[int((NR+1)/2)] : 0), (NR ? a[i] : 0)}'
}

# _eval_ci -- "RIGHT TOTAL" per case on stdin -> "LOW HIGH" 95% bootstrap
# interval, or "NULL NULL". Cluster bootstrap: resample whole cases (their
# repeats aren't independent), seeded so a run always reports the same interval.
_eval_ci() {
  awk -v seed="${IGOR_BOOT_SEED:-42}" -v B="${IGOR_BOOT_ITERS:-1000}" '
        { r[NR]=$1; t[NR]=$2 } END {
          if (NR == 0) exit
          srand(seed)
          for (b = 1; b <= B; b++) { R = 0; T = 0
            for (i = 1; i <= NR; i++) { j = int(rand() * NR) + 1; R += r[j]; T += t[j] }
            printf "%.6f\n", R / T } }' \
    | sort -n | awk '{ s[NR] = $1 } END {
        if (NR == 0) { print "NULL NULL"; exit }
        lo = int(0.025 * NR) + 1; hi = int(0.975 * NR); if (hi < 1) hi = NR
        printf "%.4f %.4f\n", s[lo], s[hi] }'
}

# _eval_run_config ... -- one matrix entry over every item × repeat.
_eval_run_config() {
  local dir="$1" suite="$2" kind="$3" role="$4" repeats="$5" hash="$6" work="$7" run_id="$8"
  local adapter="$9" ver="${10}" model="${11}" effort="${12}" pass="${13}"
  local item id answer state r key cdir out cached ok got correct conf
  local total=0 right=0 failed=0 cost=0 cost_known=1 in_tok=0 out_tok=0 lats=() stop=0 t0 resolved=()
  local must; must=$(_eval_conf "$dir" MUST_CATCH); local missed=0 raw rule ruled=0 jtotal=0 jright=0
  local -A case_right=() case_total=()
  local conc="${IGOR_EVAL_CONCURRENCY:-4}"
  [[ "$conc" =~ ^[1-9][0-9]*$ ]] || die "IGOR_EVAL_CONCURRENCY must be a positive integer"
  local b; b=$(_eval_conf "$dir" MAX_P95_MS)
  [ -z "$b" ] || [[ "$b" =~ ^[0-9]+$ ]] || die "suite $suite: MAX_P95_MS must be whole milliseconds, got '$b'"
  b=$(_eval_conf "$dir" MAX_COST_PER_DECISION)
  [ -z "$b" ] || [[ "$b" =~ ^[0-9]*\.?[0-9]+$ ]] || die "suite $suite: MAX_COST_PER_DECISION must be a number, got '$b'"
  if [ "$conc" -gt 1 ]; then
    _eval_prefetch "$kind" "$role" "$suite" "$dir" "$work" "$run_id" "$repeats" \
      "$hash" "$adapter" "$ver" "$model" "$effort" "$conc"
  fi
  local esc; esc=$(_eval_conf "$dir" ESCALATE_BELOW)
  if [ -n "$esc" ]; then
    [ -n "$must" ] || die "suite $suite: ESCALATE_BELOW needs MUST_CATCH (the label to escalate to)"
    [[ "$esc" =~ ^(0(\.[0-9]+)?|1(\.0+)?)$ ]] || die "suite $suite: ESCALATE_BELOW must be between 0 and 1"
  fi
  t0=$(date +%s)
  while IFS= read -r item <&3; do
    id=$(jq -r .id <<<"$item"); answer=$(jq -r .answer <<<"$item")
    local fid; fid=$(_eval_fid "$id")
    state=$(jq -c .state <<<"$item")
    printf '%s\n' "$state" > "$work/state-$run_id-$fid.json"
    rule=$(jq -r '.rule // empty' <<<"$item")
    if [ -n "$rule" ]; then
      for ((r = 1; r <= repeats; r++)); do
        correct=0; [ "$rule" = "$answer" ] && correct=1
        db_exec "INSERT INTO eval_results(run_id,case_id,repeat,expected,got,raw_got,correct,confidence,cached,decided_by)
          VALUES ($run_id,$(db_quote "$id"),$r,$(db_quote "$answer"),$(db_quote "$rule"),$(db_quote "$rule"),$correct,NULL,0,'rule')"
        total=$((total + 1)); right=$((right + correct)); ruled=$((ruled + 1))
        case_right[$id]=$(( ${case_right[$id]:-0} + correct )); case_total[$id]=$(( ${case_total[$id]:-0} + 1 ))
        [ -n "$must" ] && [ "$answer" = "$must" ] && [ "$correct" -eq 0 ] && missed=$((missed + 1))
      done
      continue
    fi
    for ((r = 1; r <= repeats; r++)); do
      key=$(printf '%s|%s|%s|%s|%s|%s|%s' "$adapter" "$ver" "$model" "$effort" "$hash" "$state" "$r" | sha256_hex)
      cdir="$IGOR_STATE_DIR/eval-cache/$key"
      if [ -s "$cdir/meta.json" ] && jq -e '.ok' "$cdir/meta.json" >/dev/null; then
        out="$cdir"; cached=1
      else
        out="$work/out-$run_id-$fid-$r"; cached=0
        if [ -e "$out/.started" ] && [ ! -e "$out/.done" ]; then
          die "eval $suite $adapter:$model: a parallel call for $id#$r failed fatally; the run is abandoned (fail closed)"
        fi
        if [ ! -s "$out/meta.json" ]; then
          # Not prefetched: serial mode, or a limit/auth stop happened.
          if [ -f "$work/stop-$run_id" ]; then stop=1; break; fi
          _eval_call_one "$kind" "$role" "$suite" "$dir" "$work" "$id" "$r" "$adapter" "$model" "$effort" \
            "$work/state-$run_id-$fid.json" "$out"
        fi
        if jq -e '.ok' "$out/meta.json" >/dev/null 2>&1; then
          mkdir -p "$cdir" && command cp -f "$out/result.txt" "$out/meta.json" "$cdir/"
        fi
      fi
      ok=$(jq -r '.ok' "$out/meta.json")
      got=""; correct=0
      if [ "$ok" = true ]; then
        got=$(head -n1 "$out/result.txt" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        [ "$got" = "$answer" ] && correct=1
      else
        failed=$((failed + 1))
        local fkind; fkind=$(jq -r '.kind // "other"' "$out/meta.json")
        if [ "$fkind" = limit ] || [ "$fkind" = auth ]; then
          log "eval $suite $adapter:$model: $fkind failure; stopping this config"
          stop=1
        fi
      fi
      conf=$(jq -r 'if (.confidence | type) == "number" then .confidence else "NULL" end' "$out/meta.json")
      raw="$got"
      # Selective prediction: an answer other than the must-catch label that
      # comes with too little confidence is escalated to it (a human looks).
      if [ "$ok" = true ] && [ -n "$esc" ] && [ "$got" != "$must" ] \
         && { [ "$conf" = NULL ] || awk -v c="$conf" -v t="$esc" 'BEGIN{exit !(c < t)}'; }; then
        got="$must"
        [ "$got" = "$answer" ] && correct=1 || correct=0
      fi
      db_exec "INSERT INTO eval_results(run_id,case_id,repeat,expected,got,raw_got,correct,confidence,cached,decided_by)
        VALUES ($run_id,$(db_quote "$id"),$r,$(db_quote "$answer"),$(db_quote "$got"),$(db_quote "$raw"),$correct,$conf,$cached,'model')"
      total=$((total + 1)); right=$((right + correct)); jtotal=$((jtotal + 1)); jright=$((jright + correct))
      case_right[$id]=$(( ${case_right[$id]:-0} + correct )); case_total[$id]=$(( ${case_total[$id]:-0} + 1 ))
      [ -n "$must" ] && [ "$answer" = "$must" ] && [ "$correct" -eq 0 ] && missed=$((missed + 1))
      if [ "$(jq '.cost_usd | type == "number"' "$out/meta.json")" = true ]; then
        cost=$(jq -n --argjson a "$cost" --argjson b "$(jq '.cost_usd' "$out/meta.json")" '$a + $b')
      else
        cost_known=0
      fi
      in_tok=$((in_tok + $(jq '.input_tokens | if type == "number" then floor else 0 end' "$out/meta.json")))
      out_tok=$((out_tok + $(jq '.output_tokens | if type == "number" then floor else 0 end' "$out/meta.json")))
      lats+=("$(jq '.latency_ms | if type == "number" then floor else 0 end' "$out/meta.json")")
      resolved+=("$(jq -r '.model_resolved // empty' "$out/meta.json")")
      [ "$stop" -eq 1 ] && break
    done
    [ "$stop" -eq 1 ] && break
  done 3< "$work/items.jsonl"
  local p50 p95 passed ci budget_fail="" max_cost max_p95 c
  read -r p50 p95 < <(printf '%s\n' "${lats[@]}" | _eval_pcts)
  ci=$(for c in "${!case_total[@]}"; do printf '%s %s\n' "${case_right[$c]}" "${case_total[$c]}"; done | _eval_ci)
  max_cost=$(_eval_conf "$dir" MAX_COST_PER_DECISION); max_p95=$(_eval_conf "$dir" MAX_P95_MS)
  if [ -n "$max_cost" ] && [ "$jtotal" -gt 0 ]; then
    if [ "$cost_known" -ne 1 ]; then budget_fail="cost unknown under a cost budget"
    else
      c=$(awk -v c="$cost" -v n="$jtotal" 'BEGIN{printf "%.8f", c / n}')
      awk -v c="$c" -v m="$max_cost" 'BEGIN{exit !(c > m)}' && budget_fail="cost per decision $c > $max_cost"
    fi
  fi
  if [ -n "$max_p95" ] && [ "$jtotal" -gt 0 ] && [ "$p95" -gt "$max_p95" ]; then
    budget_fail="${budget_fail:+$budget_fail; }p95 ${p95}ms > ${max_p95}ms"
  fi
  passed=$(awk -v r="$right" -v t="$total" -v p="$pass" -v f="$failed" -v s="$stop" -v m="$missed" -v b="${budget_fail:+1}" 'BEGIN{print (t > 0 && r/t >= p && f == 0 && s == 0 && m == 0 && b == "") ? 1 : 0}')
  [ "$cost_known" -eq 1 ] || cost=NULL
  db_exec "UPDATE eval_runs SET finished_at=$(db_quote "$(date -u +%Y-%m-%dT%H:%M:%SZ)"),
    score=CAST($right AS REAL)/$total, passed=$passed, cost_usd=$cost,
    input_tokens=$in_tok, output_tokens=$out_tok, latency_ms_p50=$p50, latency_ms_p95=$p95,
    answers=$total, concurrency=$conc,
    error_rate=$(awk -v f="$failed" -v t="$total" 'BEGIN{printf "%.4f", (t ? f / t : 0)}'),
    ci_low=${ci% *}, ci_high=${ci#* },
    budget_fail=$([ -n "$budget_fail" ] && db_quote "$budget_fail" || echo NULL), must_catch_missed=$missed,
    ruled=$ruled, judge_score=$([ "$jtotal" -gt 0 ] && echo "CAST($jright AS REAL)/$jtotal" || echo NULL),
    model_resolved=$(r=$(printf '%s\n' "${resolved[@]}" | grep -v '^$' | sort -u | paste -sd, -); [ -n "$r" ] && db_quote "$r" || echo NULL)
    WHERE id=$run_id"
  local secs=$(( $(date +%s) - t0 ))
  log "eval $suite $adapter:$model:$effort -> $right/$total in $((secs / 60))m$(printf '%02d' $((secs % 60)))s$([ "$failed" -gt 0 ] && echo " ($failed failed)")"
}

# eval_report SUITE_DIR -- latest finished run per config and split on the
# current hash: score with its 95% interval, missed must-catch answers, rule
# coverage, the judge's own score, error rate, pass, cost, p50/p95 latency.
# Marks the cheapest passing config per split and any config dominated by
# another (at least as good on score, cost and p95, better on one).
eval_report() {
  local dir="$1" suite hash rows
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  rows=$(db_query "SELECT adapter, model, effort, model_resolved, split, score, ci_low, ci_high, must_catch_missed,
      ruled, judge_score, error_rate, passed, budget_fail, cost_usd, latency_ms_p50, latency_ms_p95, answers, concurrency, burst
    FROM eval_runs WHERE id IN (
      SELECT max(id) FROM eval_runs
      WHERE suite=$(db_quote "$suite") AND prompt_hash=$(db_quote "$hash") AND finished_at IS NOT NULL
      GROUP BY adapter, model, effort, split, burst)
    ORDER BY passed DESC, cost_usd ASC")
  printf '%s @ %s\n' "$suite" "${hash:0:12}"
  printf '%-56s %-5s %5s %-11s %6s %5s %5s %5s %4s %8s %6s %6s\n' \
    CONFIG SPLIT SCORE 95%CI MISSED RULED JUDGE ERR% PASS COST P50MS P95MS
  jq -r '
    def cfg: "\(.adapter):\(.model):\(.effort)" + (if .burst != null then ":burst=\(.burst)" else "" end);
    # $a dominates $b only if $a is a complete, error-free run over the same
    # decisions, misses no more must-catch answers, is at least as good on
    # score, cost and p95, and strictly better on one. Unknown cost or p95
    # (e.g. pre-008 rows) is never comparable.
    def dominates($a; $b): ($a.answers != null and $a.answers == $b.answers and ($a.error_rate // 1) == 0)
      and ($a.cost_usd != null and $b.cost_usd != null and $a.latency_ms_p95 != null and $b.latency_ms_p95 != null)
      and (($a.must_catch_missed // 0) <= ($b.must_catch_missed // 0))
      and ($a.score >= $b.score) and ($a.cost_usd <= $b.cost_usd) and ($a.latency_ms_p95 <= $b.latency_ms_p95)
      and (($a.score > $b.score) or ($a.cost_usd < $b.cost_usd) or ($a.latency_ms_p95 < $b.latency_ms_p95)
           or (($a.must_catch_missed // 0) < ($b.must_catch_missed // 0)));
    . as $all
    | (group_by(.split) | map(map(select(.passed == 1 and .cost_usd != null)) | sort_by(.cost_usd) | first)
       | map(select(. != null))) as $best
    | sort_by(.split, -(.passed), (.cost_usd // 1e18))
    | .[] | . as $r
    | ([$all[] | select(.split == $r.split and (cfg != ($r | cfg)) and dominates(.; $r)) | cfg] | first) as $by
    | [ (cfg + (if .model_resolved then " (\(.model_resolved))" else "" end)), .split,
        (.score * 100 | round / 100 | tostring),
        (if .ci_low == null then "-" else "\(.ci_low * 100 | round / 100)-\(.ci_high * 100 | round / 100)" end),
        ((.must_catch_missed // 0) | tostring), ((.ruled // 0) | tostring),
        (if .judge_score == null then "-" else (.judge_score * 100 | round / 100 | tostring) end),
        ((.error_rate // 0) * 100 | round | tostring),
        (if .passed == 1 then "yes" else "no" end),
        (if .cost_usd == null then "?" else (.cost_usd | tostring) end),
        ((.latency_ms_p50 // 0) | tostring), ((.latency_ms_p95 // 0) | tostring),
        ([ (if (. as $x | $best | index($x)) != null then "◀ cheapest passing" else empty end),
           (if $by then "dominated by \($by)" else empty end),
           (if .budget_fail then "over budget: \(.budget_fail)" else empty end) ] | join("; ")) ] | @tsv' <<<"$rows" \
    | while IFS=$'\t' read -r c s sc ci mi ru js er p co p50 p95 mark; do
        [ "$co" = "?" ] || co=$(LC_ALL=C printf '%.4f' "$co")
        [ "$js" = "-" ] || js=$(LC_ALL=C printf '%.2f' "$js")
        printf '%-56s %-5s %5s %-11s %6s %5s %5s %5s %4s %8s %6s %6s %s\n' "$c" "$s" "$sc" "$ci" "$mi" "$ru" "$js" "$er" "$p" "$co" "$p50" "$p95" "$mark"
      done
  if declare -F _exam_report_suspects >/dev/null; then _exam_report_suspects "$suite" "$hash"; fi
}

# eval_misses SUITE_DIR SPLIT -- cases any config got wrong on the latest
# runs for the current hash: the label, each config's majority answer, and
# the case itself. This is what prompt tuning and label review work from.
eval_misses() {
  local dir="$1" split="$2" suite hash rows
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  rows=$(db_query "SELECT r.adapter || ':' || r.model || (CASE WHEN r.effort = '-' THEN '' ELSE ':' || r.effort END) AS cfg,
      e.case_id AS id, e.expected, e.got
    FROM eval_results e JOIN eval_runs r ON r.id = e.run_id
    WHERE r.id IN (SELECT max(id) FROM eval_runs
      WHERE suite=$(db_quote "$suite") AND prompt_hash=$(db_quote "$hash") AND split=$(db_quote "$split")
        AND finished_at IS NOT NULL GROUP BY adapter, model, effort)")
  jq -r --slurpfile cases "$(eval_data_dir "$dir")/cases.jsonl" '
    ($cases | map({(.id): .state}) | add) as $state
    | group_by(.id) | map({
        id: .[0].id, expected: .[0].expected,
        answers: (group_by(.cfg) | map({cfg: .[0].cfg,
          got: (group_by(.got) | max_by(length) | .[0].got)}))})
    | map(.expected as $e | . + {wrong: ([.answers[] | select(.got != $e)] | length)})
    | map(select(.wrong > 0)) | sort_by(-.wrong, .id)
    | .[] | ($state[.id] // {}) as $s
    | "\(.id)  label=\(.expected)  " + ([.answers[] | "\(.cfg)=\(.got)"] | join(" "))
      + "  (\(.wrong)/\(.answers | length) wrong)\n    \($s.subject // "")  |  \($s.diffstat // "")  |  "
      + (($s.files // [])[:6] | join(", "))' <<<"$rows"
}

# eval_sweep SUITE_DIR SPLIT -- for each config's latest run, what an
# escalation threshold would do: missed must-catch answers, correct answers
# escalated anyway, and the resulting score. Reads stored results; no calls.
eval_sweep() {
  local dir="$1" split="$2" suite hash must rows
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  must=$(_eval_conf "$dir" MUST_CATCH)
  [ -n "$must" ] || die "suite $suite: sweep needs MUST_CATCH"
  rows=$(db_query "SELECT r.adapter || ':' || r.model || ':' || r.effort AS cfg, e.expected,
      COALESCE(e.raw_got, e.got) AS raw, e.confidence AS conf
    FROM eval_results e JOIN eval_runs r ON r.id = e.run_id
    WHERE r.id IN (SELECT max(id) FROM eval_runs WHERE suite=$(db_quote "$suite")
      AND prompt_hash=$(db_quote "$hash") AND split=$(db_quote "$split") AND finished_at IS NOT NULL
      GROUP BY adapter, model, effort)")
  jq -r --arg m "$must" '
    group_by(.cfg)[] | .[0].cfg as $cfg | . as $rs
    | "\($cfg)\n  THRESH   MISSED  ESCALATED   SCORE",
      ([range(0; 20)] | map(. * 0.05)[] as $t
       | ($rs | map(select(.raw != "" and .raw != null))) as $a
       | ($a | map(select(.raw != $m and .conf != null and .conf >= $t))) as $kept
       | ($a | map(if .raw != $m and (.conf == null or .conf < $t) then .got = $m else .got = .raw end)) as $d
       | [ ($t * 100 | round / 100),
           ($kept | map(select(.expected == $m)) | length),
           ($a | map(select(.expected != $m and .raw == .expected and .raw != $m and (.conf == null or .conf < $t))) | length),
           (if ($rs | length) > 0 then (($d | map(select(.got == .expected)) | length) / ($rs | length)) else 0 end) ]
       | "  \(.[0] | tostring | (if test("\\.") then . else . + ".0" end))\t\(.[1])\t\(.[2])\t\(.[3])")' <<<"$rows" \
  | awk -F'\t' 'NF == 4 { printf "  %6.2f %8d %10d %7.3f\n", $1, $2, $3, $4; next } { print }'
}

# eval_ensemble SUITE_DIR SPLIT K -- every K-model combination of the
# latest runs, voted two ways: majority, and any-must (the MUST_CATCH label
# wins if any member says it). Scored from stored answers; no model calls.
# Concept: ensemble selection -- the best team isn't always the K best
# individuals, because members that fail the same way add nothing.
eval_ensemble() {
  local dir="$1" split="$2" k="${3:-3}" suite hash must pass rows
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  must=$(_eval_conf "$dir" MUST_CATCH); pass=$(_eval_conf "$dir" PASS_SCORE)
  if ! { [[ "$k" =~ ^[0-9]+$ ]] && [ "$k" -ge 2 ]; }; then die "ensemble size must be 2 or more"; fi
  rows=$(db_query "SELECT r.adapter || ':' || r.model || (CASE WHEN r.effort = '-' THEN '' ELSE ':' || r.effort END) AS cfg,
      r.cost_usd AS cost, e.case_id AS id, e.repeat AS rep, e.expected, e.got
    FROM eval_results e JOIN eval_runs r ON r.id = e.run_id
    WHERE r.id IN (SELECT max(id) FROM eval_runs WHERE suite=$(db_quote "$suite")
      AND prompt_hash=$(db_quote "$hash") AND split=$(db_quote "$split") AND finished_at IS NOT NULL
      GROUP BY adapter, model, effort)")
  printf '%-70s %-9s %6s %6s %6s %5s %8s\n' COMBO RULE SCORE MISSED EXTRA PASS COST
  jq -r --argjson k "$k" --arg m "$must" --argjson pass "${pass:-0}" '
    def combos($n): if $n == 0 then [[]] elif length < $n then []
      else (.[0] as $h | (.[1:] | combos($n - 1) | map([$h] + .))) + (.[1:] | combos($n)) end;
    (map({(.cfg): .cost}) | add) as $cost
    | (group_by([.id, .rep]) | map({expected: .[0].expected, votes: (map({(.cfg): .got}) | add)})) as $cases
    | ([.[].cfg] | unique | combos($k))[] as $team
    | ["majority", "any-must"][] as $rule
    | [$cases[] | select([.votes[$team[]]] | all(. != null))
        | ([.votes[$team[]]]) as $v
        | (if $rule == "any-must" and $m != "" and ($v | index($m)) != null then $m
           else ($v | group_by(.) | max_by(length) | .[0]) end) as $d
        | {expected, d: $d}] as $out
    | ($out | length) as $n
    | select($n > 0)
    | ($out | map(select(.d == .expected)) | length / $n) as $score
    | ($out | map(select($m != "" and .expected == $m and .d != $m)) | length) as $missed
    | ($out | map(select($m != "" and .expected != $m and .d == $m)) | length) as $extra
    | ([$team[] | $cost[.]] | if any(. == null) then null else add end) as $c
    | [($team | join("+")), (if $rule == "any-must" then "any-" + $m else $rule end), ($score * 100 | round / 100), $missed, $extra,
       (if $missed == 0 and $score >= $pass then "yes" else "no" end),
       (if $c == null then "?" else ($c * 10000 | round / 10000) end)]
    | @tsv' <<<"$rows" \
  | sort -t$'\t' -k6,6r -k3,3gr -k7,7g \
  | awk -F'\t' '{ printf "%-70s %-9s %6.2f %6d %6d %5s %8s\n", $1, $2, $3, $4, $5, $6, $7 }'
}

cmd_eval() {
  local sub="${1:-}"; shift || true
  case "$sub" in
    run)
      local name="${1:?usage: igor eval run <suite> [--split dev|test] [--only adapter:model]}" split=dev only=""
      shift
      while [ $# -gt 0 ]; do
        case "$1" in
          --split) split="$2"; shift 2 ;;
          --only) only="$2"; shift 2 ;;
          *) die "unknown option: $1" ;;
        esac
      done
      db_migrate >/dev/null
      eval_run "$(eval_suite_dir "$name")" "$split" "$only"
      ;;
    report)
      local name="${1:?usage: igor eval report <suite> [--by size]}" by=""
      shift
      while [ $# -gt 0 ]; do
        case "$1" in --by) by="${2:?--by takes: size}"; shift 2 ;; *) die "unknown option: $1" ;; esac
      done
      db_migrate >/dev/null
      case "$by" in
        "") eval_report "$(eval_suite_dir "$name")" ;;
        size) eval_report_by_size "$(eval_suite_dir "$name")" ;;
        *) die "igor eval report --by: only 'size' is supported" ;;
      esac
      ;;
    ensemble)
      local name="${1:?usage: igor eval ensemble <suite> [--split dev|test] [--size K]}" split=dev size=3
      shift
      while [ $# -gt 0 ]; do
        case "$1" in --split) split="$2"; shift 2 ;; --size) size="$2"; shift 2 ;; *) die "unknown option: $1" ;; esac
      done
      db_migrate >/dev/null
      eval_ensemble "$(eval_suite_dir "$name")" "$split" "$size"
      ;;
    sweep)
      local name="${1:?usage: igor eval sweep <suite> [--split dev|test]}" split=dev
      [ "${2:-}" = --split ] && split="${3:?split}"
      db_migrate >/dev/null
      eval_sweep "$(eval_suite_dir "$name")" "$split"
      ;;
    misses)
      local name="${1:?usage: igor eval misses <suite> [--split dev|test]}" split=dev
      [ "${2:-}" = --split ] && split="${3:?split}"
      db_migrate >/dev/null
      eval_misses "$(eval_suite_dir "$name")" "$split"
      ;;
    signoff)
      db_migrate >/dev/null
      gate_signoff "$(eval_suite_dir "${1:?usage: igor eval signoff <suite>}")"
      ;;
    status)
      db_migrate >/dev/null
      gate_status "$(eval_suite_dir "${1:?usage: igor eval status <suite>}")"
      ;;
    *) die "usage: igor eval run|report|misses|sweep|ensemble|signoff|status <suite>" ;;
  esac
}
