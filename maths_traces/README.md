# Mistral 5 Thinking Traces for Discovery blogpost Dec 22 2026, part on solving hard mathematical problems

This math traces release contains solver-side reasoning traces and final proofs for **Mistral 5 Flash** and **Mistral 5 Nano** across three mathematical problem sets:

- **Erdős Problems** — four solved problems (`#205`, `#457`, `#871`, `#1202`) by **Mistral 5 Nano** using **offline tools** (an offline Python sandbox with access to a frozen literature search index restricted to snapshots strictly before `2026-01-01T00:00:00Z`, with no live internet access). `#205` used Python only.
- **IMO 2026** — the 67th International Mathematical Olympiad, problems `P1`–`P6` (**no tools**, no internet).
- **Putnam 2026** — the 87th William Lowell Putnam Mathematical Competition, problems `A1`–`D3` (**no tools**, no internet).


The release contains **40 records in five JSONL files**. Each record is the first attempt (`a01`) for one model and problem.

## Read this first

- **Scores and proof checks are unofficial.** Competition scores are automated blind grades and review outcomes reported for `Astra 6.3 (xhigh)`, not official IMO or MAA marks. The four Erdős proofs were checked informally by an automated `Astra` evaluator and are not formalized in Lean.
- **Rollout isolation differs between competitions and Erdős.** IMO 2026 and Putnam 2026 ran with **no tools, no shell, no file tools, and no internet or search** (`mode: "no_tools"`). The four Erdős runs used **offline tools** (`mode: "offline_tools"`): an offline Python sandbox with access to a frozen pre-`2026-01-01` literature search index (zero live web access; `#205` used Python only).
- **Model output and evaluation are separate.** `model_output` contains solver messages and verbatim final proofs. `evaluation` contains structured grading, proof-review, and provenance metadata. Evaluator text is not inserted into the solver transcript.
- **The release is solver-side.** It preserves the solver conversation, thinking blocks, continuation/compaction prompts, Python tool calls/outputs (for Erdős), and verbatim final responses. It does not include raw submission-detector transcripts, raw evaluator transcripts, transport metadata, or the separate tools-enabled IMO/Putnam runs.
- **Sanitization on Erdős traces is disclosed explicitly.** All four Erdős final proofs (`final_response`) are byte-for-byte verbatim (`sanitization.final_response_modified: false`). Internal search-service/corpus identifiers and raw third-party retrieved text in `unified_search`/`unified_read` tool outputs were replaced with deterministic placeholders and structured redaction stubs.
- **A provenance flag is not proof of leakage.** `possible_recall_flagged` records an automated review flag. It does not establish external retrieval or training-data exposure.

## Results at a glance

| Problem set | Model | Mode | Records | Unofficial score | Recorded proof reviews accepted | Recorded provenance checks clear | Cleared both checks | Reported net tokens |
|---|---|---|---:|---:|---:|---:|---:|---:|
| IMO 2026 | Mistral 5 Flash | `no_tools` | 6 | **42 / 42** | 6 / 6 | 4 / 6 | 4 / 6 | 1,446,217 |
| IMO 2026 | Mistral 5 Nano | `no_tools` | 6 | **38 / 42** | 5 / 6 | 6 / 6 | 5 / 6 | 6,850,561–7,240,795† |
| Putnam 2026 | Mistral 5 Flash | `no_tools` | 12 | **119 / 120** | 11 / 12 | 11 / 12 | 10 / 12 | 282,764 |
| Putnam 2026 | Mistral 5 Nano | `no_tools` | 12 | **119 / 120** | 12 / 12 | 12 / 12 | 12 / 12 | 256,135 |
| Erdős Problems | Mistral 5 Nano | `offline_tools` | 4 | — (proof / disproof) | 4 / 4 | not recorded‡ | — | 13,908,625–14,093,877§ |

† **IMO token telemetry caveat:** net tokens are uncached input plus output across solver and submission-detector calls. Two Mistral 5 Nano IMO `P3` solver calls did not report cached-prompt counts. The release's accounting upper bound is **7,240,795** tokens; if both affected prompts were fully cached, the corresponding lower bound is **6,850,561**. See [Token accounting](#token-accounting).

‡ **Erdős provenance caveat:** separate per-problem automated provenance-check harness transcripts were not archived (`provenance_check_status: "not_recorded"`). See the Erdős results section below for per-record public-solve and training-exposure caveats and the `2026-01-01T00:00:00Z` literature-index cutoff.

§ **Erdős token telemetry caveat:** net tokens sum all Mistral 5 Nano solver and compaction-handoff calls (`2,057,025` output tokens total; the separate 8-token submission-detector call per problem is excluded). One solver call in Erdős `#871` omitted cached-prompt counts (`185,252` prompt tokens), giving an upper bound of **14,093,877** and a corresponding lower bound of **13,908,625**.

The review counts above are computed from the per-record `evaluation` metadata in the JSONL files. They are release metadata, not independent re-grading by this repository.

## Problem-by-problem results

### IMO 2026

Each problem has a maximum unofficial score of 7 points.

| Problem | Mistral 5 Flash | Mistral 5 Nano |
|---|---:|---:|
| `P1` | 7 / 7 | 7 / 7 |
| `P2` | 7 / 7 | **3 / 7** |
| `P3` | 7 / 7 | 7 / 7 |
| `P4` | 7 / 7 | 7 / 7 |
| `P5` | 7 / 7 | 7 / 7 |
| `P6` | 7 / 7 | 7 / 7 |
| **Total** | **42 / 42** | **38 / 42** |

Review notes reported with the release:

- Mistral 5 Flash: all six proofs passed mathematical review. `P3` and `P6` received `possible_recall_flagged` provenance outcomes; no external retrieval was detected.
- Mistral 5 Nano: `P2` scored 3/7 and relied on a false length equality. The aggregate report says 5/6 Nano attempts cleared both review checks.

### Putnam 2026

The competition took place on December 5, 2026. Each problem has a maximum unofficial score of 10 points. The labels are `A1`–`A3`, `B1`–`B3`, `C1`–`C3`, and `D1`–`D3`.

| Problem | Mistral 5 Flash | Mistral 5 Nano |
|---|---:|---:|
| `A1` | 10 / 10 | 10 / 10 |
| `A2` | 10 / 10 | 10 / 10 |
| `A3` | 10 / 10 | 10 / 10 |
| `B1` | 10 / 10 | 10 / 10 |
| `B2` | 10 / 10 | 10 / 10 |
| `B3` | 10 / 10 | 10 / 10 |
| `C1` | 10 / 10 | 10 / 10 |
| `C2` | 10 / 10 | **9 / 10** |
| `C3` | 10 / 10 | 10 / 10 |
| `D1` | 10 / 10 | 10 / 10 |
| `D2` | 10 / 10 | 10 / 10 |
| `D3` | **9 / 10** | 10 / 10 |
| **Total** | **119 / 120** | **119 / 120** |

Review notes reported with the release:

- Mistral 5 Flash: `D3` received 9/10; the separate proof reviewer rejected the argument as written. `B1` received a `possible_recall_flagged` provenance outcome. No external retrieval was detected.
- Mistral 5 Nano: all 12 proofs were accepted and all 12 provenance checks were clear. `C2` received 9/10 for a minor error.

### Erdős Problems (`Mistral 5 Nano`, `offline_tools`)

All four runs took place in December 2026. The records for `#205`, `#457`, and `#871` note earlier public solves in 2026; `#1202` does not record a public-solve date and says prior training exposure was not separately adjudicated. The runs used an offline Python sandbox; `#457`, `#871`, and `#1202` also queried a frozen literature index restricted to snapshots strictly before `2026-01-01T00:00:00Z`. `#205` made no search/read calls, and no run had live web access. Informal mathematical proofs were checked by an automated `Astra` evaluator and are not formalized in Lean.

| Problem | Verdict | Segments / solver turns | Tool calls (`python` / `search` / `read`) | Output tokens | Reported net tokens | Proof overview |
|---|---|---:|---|---:|---:|---|
| `#205` | Disproved (`No`) | 1 / 8 | `7` / `0` / `0` | 39,967 | 71,742 | CRT + Bertrand's postulate counterexamples |
| `#457` | Proved (`Yes`) | 10 / 249 | `135` / `140` / `31` | 844,545 | 4,885,005 | Pigeonhole on fractional parts + Chebyshev bound |
| `#871` | Disproved (`No`) | 18 / 289 | `111` / `332` / `51` | 1,080,836 | 8,781,204–8,966,456§ | Sparse gadgets + random background with pair deletion |
| `#1202` | Disproved (`No`) | 1 / 36 | `29` / `6` / `0` | 91,677 | 170,674 | Huxley short-interval primes + repeated arithmetic blocks |
| **Total** | **4 / 4 accepted** | **30 / 582** | **`282` / `478` / `82`** | **2,057,025** | **13,908,625–14,093,877** | Informal Astra reviews accepted |

## Repository layout

The tree is relative to the math traces root; in the consolidated release, that root is `maths_traces/`.

```text
.
├── README.md                 # This overview and consumer guide
├── manifest.json             # File inventory, checksums, and summaries
├── schema/
│   └── trace.schema.json     # JSON Schema for one JSONL record
├── scripts/
│   └── validate.py           # Standard-library validation and hygiene checks
└── data/
    ├── erdos/
    │   └── mistral_5_nano_offline_tools.jsonl
    ├── imo_2026/
    │   ├── mistral_5_flash_no_tools.jsonl
    │   └── mistral_5_nano_no_tools.jsonl
    └── putnam_2026/
        ├── mistral_5_flash_no_tools.jsonl
        └── mistral_5_nano_no_tools.jsonl
```

## Rollout protocols

### IMO 2026 & Putnam 2026 (`no_tools`)

All 36 competition trajectories use the same no-tools protocol:

- **Models:** Mistral 5 Flash (422B total / 24B active parameters) and Mistral 5 Nano (95B total / 7B active parameters).
- **Sampling:** `temperature = 1.0`, `top_p = 1.0`, and `reasoning_effort = "max"`.
- **Budgets:** a configured 1,000,000-token context budget and a 20,000,000-token net budget per attempt.
- **Isolation:** no shell, Python execution, file tools, internet, or search. The solver system prompt states these restrictions explicitly.
- **One attempt per cell:** one `a01` trajectory per model and problem, with no best-of selection. Output-limit continuations and submission nudges remain inside that attempt rather than creating a new attempt.
- **Continuation:** a solver call could stop at the 128,000-token output limit or without a complete-proof claim. The runner then supplied a verbatim continuation prompt, preserved in `model_output.segments`.
- **Context segments:** when the runner reset the context, it started a new segment with the system prompt, original problem, and the solver's last visible progress plus runner guidance. This happened once each for Mistral 5 Nano IMO `P3` and `P6`; those records have `num_segments = 2` and `compactions = 1`.
- **Submission detection:** a separate instance of the same model saw only the latest visible solver answer and returned `SUBMITTED` or `CONTINUE`. It did not grade correctness. Detector transcripts are not included, but their call counts and token usage are included in the record metadata.
- **Evaluation:** separate automated reviews supplied blind scores, proof-review outcomes, and provenance outcomes. Raw evaluator transcripts are not part of this release.

### Erdős Problems (`offline_tools`)

The 4 Erdős trajectories (`data/erdos/mistral_5_nano_offline_tools.jsonl`) were generated by **Mistral 5 Nano** under an offline-tools protocol:

- **Sampling & budgets:** server-default `temperature`/`top_p` (`null` in `generation_config`), `reasoning_effort = "max"`, a `240,000`-token compaction context threshold, a `128,000`-token per-call output cap, and a `10,000,000`-token Mistral 5 Nano output budget per problem.
- **Offline tools (no live internet):** an offline Python execution sandbox (`python`) plus read-only search/read tools (`unified_search`, `unified_read`) over a frozen literature index restricted to snapshots strictly before `2026-01-01T00:00:00Z`. Problem `#205` used Python only (`0` search calls); `#1202`, `#457`, and `#871` used both Python and pre-2026 search.
- **Context compaction & submission detection:** when approaching the `240,000`-token threshold (`#457`: 9 compactions / 10 segments; `#871`: 17 compactions / 18 segments), Mistral 5 Nano wrote working handoff notes that seeded the next context segment. A separate submission-detector check confirmed the final reply proposed a solution (`num_submission_checks = 1` per record; detector tokens are excluded from Mistral 5 Nano `usage` totals). On `#871`, one empty truncated generation (`89` completion tokens) was dropped by the runner from `segments` and is included in aggregate `usage` totals.
- **Sanitization:** all four final mathematical proofs (`final_response`), problem statements, search queries, and Python tool calls/outputs are preserved **byte-for-byte verbatim** (`sanitization.final_response_modified: false`). Internal search-service and corpus/chunk handle identifiers were replaced with deterministic placeholders (`[REDACTED_SEARCH_SERVICE]`, `[REDACTED_DOC_ID]`, `[REDACTED_CHUNK_ID]`, anonymized `unified_read` handles), and raw `unified_search`/`unified_read` response payloads were replaced with structured redaction stubs recording `status`, `reason`, and available metadata such as `hit_count` and `char_length`.

## Record format

Each line in a `data/**/*.jsonl` file is one JSON object conforming to [`schema/trace.schema.json`](schema/trace.schema.json). Records are sorted deterministically by problem: `P1`–`P6` for IMO, `A1`–`D3` for Putnam, and `205`, `457`, `871`, `1202` for Erdős.

### Top-level fields

| Field | Description |
|---|---|
| `schema_version` | Record schema version; currently `"1.0"`. |
| `record_id` | Deterministic identifier: `<problem_slug>__<model_id>__<mode-slug>__a01`, with mode slug `no-tools` or `offline-tools`. |
| `competition` | `"imo_2026"`, `"putnam_2026"`, or `"erdos"`. |
| `competition_name` | Full competition or problem-set name. |
| `year` | Competition or rollout year; `2026` in this release. |
| `problem_id` | Public problem label, such as `P2`, `C3`, or `205`. |
| `problem_slug` | Lowercase problem slug used in record identifiers, such as `imo-2026-p2` or `erdos-205`. |
| `attempt` | Attempt number; `1` for every record here. |
| `model` | Public display name: `Mistral 5 Flash` or `Mistral 5 Nano`. |
| `model_id` | Normalized identifier: `mistral-5-flash` or `mistral-5-nano`. |
| `mode` | Rollout mode field: `no_tools` (IMO/Putnam) or `offline_tools` (Erdős); `record_id` uses the hyphenated slugs `no-tools` and `offline-tools`. |
| `generation_config` | Sampling settings, configured budgets, tool/network flags, and (for `offline_tools`) `available_tools` and `search_index_cutoff_utc`. |
| `system_prompt` | System prompt given to the solver (verbatim on `no_tools`; internal search-service name redacted on `offline_tools`). |
| `problem_statement` | Verbatim problem statement. |
| `model_output` | Solver-side trajectory and verbatim final answer; see below. |
| `usage` | Aggregate token accounting; see below. |
| `evaluation` | Separate unofficial evaluation metadata; see below. |
| `sanitization` | Optional metadata on `offline_tools` records disclosing deterministic redactions and confirming `final_response_modified: false`. |

### `model_output`

| Field | Description |
|---|---|
| `status` | `proof_proposed` means the submission detector accepted a claimed full proof or disproof. It is not a correctness verdict. |
| `num_segments` | Number of context segments in the solver conversation. |
| `compactions` | Number of context resets/compactions; equals `num_segments - 1` in this release. |
| `num_solver_turns` | Number of kept assistant solver calls in `segments`, excluding submission-detector and compaction-handoff calls. |
| `num_submission_checks` | Number of submission-detector calls, excluding solver calls. |
| `tool_call_counts` | Optional per-tool call counts matching `tool_calls` across `segments` (present on `offline_tools` records). |
| `final_thinking` | Thinking text from the final solver turn only. Retained thinking history is in `segments`; `#871` has one disclosed dropped truncated generation. |
| `final_response` | Verbatim visible text from the final solver turn; this is the submitted proof or answer. |
| `segments` | Solver-side message history, divided into context segments. |

Each segment contains `segment_index` and `messages`. Every message has `role`, `text`, and `thinking`. Assistant messages also carry `finish_reason`, per-call `usage`, and (in `offline_tools`) optional `tool_calls`. Tool messages (`role: "tool"`, in `offline_tools`) carry `tool_call_id`, `tool_name`, and optional `redacted: true` for sanitized search/read responses. Except for the disclosed sanitization, mathematical reasoning and final proofs are preserved verbatim, including errors and continuation prompts.

### `usage`

Aggregate usage covers Mistral 5's solver and runner-helper streams (solver + submission detector on IMO/Putnam; solver + compaction handoffs on Erdős):

- `input_tokens`, `cached_input_tokens`, and `uncached_input_tokens` describe prompt usage.
- `output_tokens` and `reasoning_tokens` describe completion usage across included streams.
- `solver_output_tokens` and `solver_reasoning_tokens` sum kept solver turns in `segments`.
- `net_tokens` is `uncached_input_tokens + output_tokens`.
- `missing_cache_telemetry_calls` counts calls where cached-prompt telemetry was unavailable.
- `net_tokens_is_upper_bound` is true when that missing telemetry makes the net figure an accounting upper bound.

At the individual assistant-turn level, `cached_prompt_tokens` or `reasoning_tokens` can be `null` when the serving response did not provide that measurement.

### `evaluation`

This object is deliberately separate from `model_output`:

- `is_official` is always `false` in this release.
- `judge_model` identifies the reported automated evaluator.
- `score` and `max_score` are the unofficial blind grade (7-point maximum for IMO; 10-point maximum for Putnam; `null` for Erdős).
- `proof_review_status` records the mathematical review label (`accepted` or `rejected`).
- `provenance_check_status` records `clear`, `possible_recall_flagged`, or `not_recorded`.
- `external_retrieval_detected` records whether the review reported live external retrieval; it is `false` throughout this release.
- `notes` contains concise context for verdicts, caveats, and non-default outcomes.

These fields are metadata supplied with the release. They are not official competition judgments or Lean formalizations and should not be treated as independent mathematical verification.

## Token accounting

For each record:

```text
uncached_input_tokens = input_tokens - cached_input_tokens
net_tokens            = uncached_input_tokens + output_tokens
```

The totals include repeated prompt prefixes across included streams. They are not a measure of unique tokens or of the size of the JSONL file. The manifest provides `net_tokens_lower_bound` for every file; it differs from `net_tokens` when cache telemetry is missing (Mistral 5 Nano IMO `P3` and Erdős `#871`).

## Loading the data

Run commands from the math traces root (`maths_traces/` in the consolidated release, or the repository root in the standalone math traces repo). Only the Python standard library is required.

```python
import json
from pathlib import Path

path = Path("data/putnam_2026/mistral_5_flash_no_tools.jsonl")
records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]

for record in records:
    evaluation = record["evaluation"]
    print(
        f"{record['problem_id']}: "
        f"{evaluation['score']}/{evaluation['max_score']} "
        f"({record['usage']['net_tokens']:,} net tokens)"
    )

first = records[0]
print(first["model_output"]["final_response"])
```

To inspect the complete solver history rather than only the final answer:

```python
for segment in first["model_output"]["segments"]:
    for message in segment["messages"]:
        print(segment["segment_index"], message["role"], len(message["thinking"] or ""))
```

## Validation and checksums

```bash
python3 scripts/validate.py
```

The validator checks:

- JSON parsing and schema compliance for every record.
- Required problem coverage and deterministic ordering.
- Non-empty final thinking and responses.
- Cross-field counts (including `tool_call_counts` on `offline_tools`), final-turn consistency, and token arithmetic.
- Manifest record counts, byte sizes, SHA-256 checksums, and summary totals.
- A generic hygiene screen for email addresses, internal URLs, local paths, credentials, UUIDs, and job references.

Expected output:

```text
VALIDATION PASSED: 5 JSONL files, 40 records, 0 schema errors, 0 manifest mismatches, 0 hygiene hits.
```

The validator uses only the standard library. If the optional `jsonschema` package is installed, it also runs that implementation as a second schema check. The hygiene screen is not a substitute for human review of model-generated text.

`manifest.json` is the machine-readable inventory. It links to this README, the schema, and the validator; lists each data file's records, problems, byte size, and SHA-256; and summarizes usage and evaluation outcomes.

## Limitations and appropriate use

- There is one attempt per model/problem cell. These results do not estimate variance or support best-of-$N$ claims.
- Isolation limits what the solver could do during the rollout; it does not prove that a model had no training exposure to related material.
- Automated scores, proof reviews, and provenance checks can be wrong. In particular, a `possible_recall_flagged` outcome is a review flag, not a confirmed leakage finding, and the four Erdős proofs were checked informally by an automated reviewer rather than formalized in Lean.
- Raw per-check evaluator transcripts are not included for every cell. Individual evaluation labels are release metadata, not independently reproducible judgments.
- Putnam's 0–10 values are unofficial model-generated estimates, not official MAA scores. IMO's 0–7 values are likewise unofficial model grades.
- The submitted mathematical proofs are verbatim. The release does not correct proofs, remove errors, or rewrite mathematical reasoning.
- On the four `offline_tools` Erdős traces, raw retrieved third-party excerpts and internal search-service/corpus identifiers are omitted or replaced with placeholders as disclosed in `sanitization`.
- Tools-enabled Python/Bash variants for IMO 2026 and Putnam 2026, and raw judge or detector transcripts, are intentionally outside this release.
