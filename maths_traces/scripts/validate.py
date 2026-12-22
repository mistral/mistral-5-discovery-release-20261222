#!/usr/bin/env python3
"""Validate JSONL parsing, schema compliance, manifest checksums, problem
coverage, cross-field consistency, and a generic public-release hygiene screen.

The hygiene screen is not a substitute for human review of model-generated text.
Only the Python 3 standard library is required; jsonschema is used opportunistically
when installed.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]

EXPECTED_PROBLEMS = {
    "imo_2026": [f"P{i}" for i in range(1, 7)],
    "putnam_2026": [f"{sec}{i}" for sec in "ABCD" for i in range(1, 4)],
    "erdos": ["205", "457", "871", "1202"],
}

# Generic public-release hygiene screen, not a complete anonymization proof.
# Checked across all JSONL records, manifest, schema, and README.
HYGIENE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("email address", re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")),
    ("Tailscale / internal URL", re.compile(r"https?://[^\s\"']*(?:\.ts\.net|\.local|\.internal|\.svc\.cluster)", re.I)),
    ("IPv4 address", re.compile(r"\b(?:10|127|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\b")),
    ("Unix absolute path", re.compile(r"(?:/mnt/|/home/|/Users/|/etc/|/var/|/workspace\b|/tmp/(?!(?:\.run|sat)\.py\b))")),
    ("API key / token prefix", re.compile(r"\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b")),
    ("Bearer auth header", re.compile(r"Bearer\s+[A-Za-z0-9._~+/-]{16,}")),
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("UUID identifier", re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I)),
    ("Slurm job reference", re.compile(r"\bslurm[-_ ]?\d+\b|SLURM_JOB_ID", re.I)),
]


def _resolve_ref(schema: dict[str, Any], root: dict[str, Any]) -> dict[str, Any]:
    if "$ref" not in schema:
        return schema
    ref = schema["$ref"]
    if not ref.startswith("#/"):
        raise ValueError(f"Unsupported $ref: {ref}")
    target: Any = root
    for part in ref[2:].split("/"):
        target = target[part]
    return target


def _check_type(value: Any, expected: str) -> bool:
    if expected == "object":
        return isinstance(value, dict)
    if expected == "array":
        return isinstance(value, list)
    if expected == "string":
        return isinstance(value, str)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "null":
        return value is None
    raise ValueError(f"Unknown schema type: {expected}")


def validate_against_schema(
    value: Any, schema: dict[str, Any], root: dict[str, Any], path: str = "$"
) -> list[str]:
    schema = _resolve_ref(schema, root)
    errors: list[str] = []

    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_check_type(value, t) for t in types):
            errors.append(f"{path}: expected type {types}, got {type(value).__name__}")
            return errors

    if "const" in schema and value != schema["const"]:
        errors.append(f"{path}: expected const {schema['const']!r}, got {value!r}")

    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path}: value {value!r} not in enum {schema['enum']!r}")

    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{path}: string length {len(value)} < minLength {schema['minLength']}")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{path}: string {value!r} does not match pattern {schema['pattern']!r}")

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{path}: value {value} < minimum {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{path}: value {value} > maximum {schema['maximum']}")

    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{path}: array length {len(value)} < minItems {schema['minItems']}")
        if "items" in schema:
            for idx, item in enumerate(value):
                errors.extend(validate_against_schema(item, schema["items"], root, f"{path}[{idx}]"))

    if isinstance(value, dict):
        props = schema.get("properties", {})
        for req in schema.get("required", []):
            if req not in value:
                errors.append(f"{path}: missing required field {req!r}")
        addl = schema.get("additionalProperties")
        if addl is False:
            for key in value:
                if key not in props:
                    errors.append(f"{path}: unexpected additional property {key!r}")
        elif isinstance(addl, dict):
            for key, subval in value.items():
                if key not in props:
                    errors.extend(validate_against_schema(subval, addl, root, f"{path}.{key}"))
        for key, subval in value.items():
            if key in props:
                errors.extend(validate_against_schema(subval, props[key], root, f"{path}.{key}"))

    return errors


def check_hygiene(text: str, label: str, *, allow_urls: bool = False) -> list[str]:
    errors: list[str] = []
    for name, pat in HYGIENE_PATTERNS:
        for match in pat.finditer(text):
            if allow_urls and name == "Tailscale / internal URL":
                pass
            snippet = text[max(0, match.start() - 25) : min(len(text), match.end() + 25)].replace("\n", "\\n")
            errors.append(f"{label}: hygiene hit [{name}]: ...{snippet}...")
            break
    return errors


def validate_record_semantics(rec: dict[str, Any], label: str) -> list[str]:
    errors: list[str] = []
    comp = rec["competition"]
    pid = rec["problem_id"]
    slug = rec["problem_slug"]
    mode = rec["mode"]
    expected_slug = f"{comp.replace('_', '-')}-{pid.lower()}"
    if slug != expected_slug:
        errors.append(f"{label}: problem_slug {slug!r} != expected {expected_slug!r}")

    expected_mode_slug = mode.replace("_", "-")
    expected_rid = f"{slug}__{rec['model_id']}__{expected_mode_slug}__a{rec['attempt']:02d}"
    if rec["record_id"] != expected_rid:
        errors.append(f"{label}: record_id {rec['record_id']!r} != expected {expected_rid!r}")

    gc = rec["generation_config"]
    if mode == "no_tools" and gc["tools_enabled"] is not False:
        errors.append(f"{label}: mode='no_tools' requires tools_enabled=false")
    if mode == "offline_tools" and gc["tools_enabled"] is not True:
        errors.append(f"{label}: mode='offline_tools' requires tools_enabled=true")

    out = rec["model_output"]
    segs = out["segments"]
    if out["num_segments"] != len(segs):
        errors.append(f"{label}: num_segments={out['num_segments']} != len(segments)={len(segs)}")
    if out["compactions"] != len(segs) - 1:
        errors.append(f"{label}: compactions={out['compactions']} != num_segments - 1 ({len(segs) - 1})")

    asst_count = 0
    last_asst: dict[str, Any] | None = None
    solver_out_sum = 0
    solver_reas_sum = 0
    missing_cache_count = 0
    observed_tool_calls: dict[str, int] = {}

    for i, seg in enumerate(segs, start=1):
        if seg["segment_index"] != i:
            errors.append(f"{label}: segment_index {seg['segment_index']} != {i}")
        msgs = seg["messages"]
        if msgs[0]["role"] != "system" or msgs[0]["text"] != rec["system_prompt"]:
            errors.append(f"{label}: segment {i} msg[0] must match system_prompt")
        if msgs[1]["role"] != "user" or msgs[1]["text"] != rec["problem_statement"]:
            errors.append(f"{label}: segment {i} msg[1] must match problem_statement")
        for m in msgs:
            role = m["role"]
            if role == "assistant":
                asst_count += 1
                last_asst = m
                if "usage" not in m or "finish_reason" not in m:
                    errors.append(f"{label}: assistant turn missing usage/finish_reason")
                else:
                    solver_out_sum += m["usage"]["completion_tokens"]
                    if m["usage"]["reasoning_tokens"] is not None:
                        solver_reas_sum += m["usage"]["reasoning_tokens"]
                    if m["usage"]["cached_prompt_tokens"] is None:
                        missing_cache_count += 1
                for tc in m.get("tool_calls") or []:
                    if mode == "no_tools":
                        errors.append(f"{label}: tool_calls present in no_tools mode")
                    observed_tool_calls[tc["name"]] = observed_tool_calls.get(tc["name"], 0) + 1
            elif role == "tool":
                if mode == "no_tools":
                    errors.append(f"{label}: tool role message present in no_tools mode")
                if not m.get("tool_call_id") or not m.get("tool_name"):
                    errors.append(f"{label}: tool message missing tool_call_id or tool_name")

    if "tool_call_counts" in out:
        declared = {k: v for k, v in out["tool_call_counts"].items() if v > 0}
        if declared != observed_tool_calls:
            errors.append(f"{label}: tool_call_counts {declared} != observed {observed_tool_calls}")

    if out["num_solver_turns"] != asst_count:
        errors.append(f"{label}: num_solver_turns={out['num_solver_turns']} != {asst_count}")
    if last_asst is None:
        errors.append(f"{label}: no assistant turn found")
    else:
        if last_asst["text"] != out["final_response"]:
            errors.append(f"{label}: final_response does not match final assistant text")
        if last_asst["thinking"] != out["final_thinking"]:
            errors.append(f"{label}: final_thinking does not match final assistant thinking")
        if not out["final_response"].strip():
            errors.append(f"{label}: empty final_response")
        if not out["final_thinking"].strip():
            errors.append(f"{label}: empty final_thinking")

    u = rec["usage"]
    if u["uncached_input_tokens"] != u["input_tokens"] - u["cached_input_tokens"]:
        errors.append(f"{label}: uncached_input_tokens arithmetic mismatch")
    if u["net_tokens"] != u["uncached_input_tokens"] + u["output_tokens"]:
        errors.append(f"{label}: net_tokens arithmetic mismatch")
    if u["solver_output_tokens"] != solver_out_sum:
        errors.append(f"{label}: solver_output_tokens={u['solver_output_tokens']} != {solver_out_sum}")
    if u["solver_reasoning_tokens"] != solver_reas_sum:
        errors.append(f"{label}: solver_reasoning_tokens={u['solver_reasoning_tokens']} != {solver_reas_sum}")
    if u["missing_cache_telemetry_calls"] != missing_cache_count:
        errors.append(f"{label}: missing_cache_telemetry_calls mismatch")
    if u["net_tokens_is_upper_bound"] != (missing_cache_count > 0):
        errors.append(f"{label}: net_tokens_is_upper_bound flag mismatch")

    ev = rec["evaluation"]
    if comp == "erdos":
        if ev["score"] is not None or ev["max_score"] is not None:
            errors.append(f"{label}: erdos evaluation expects null score/max_score")
    else:
        expected_max = 7 if comp == "imo_2026" else 10
        if ev["max_score"] != expected_max:
            errors.append(f"{label}: evaluation.max_score={ev['max_score']} != {expected_max}")
        if ev["score"] is None or not (0 <= ev["score"] <= ev["max_score"]):
            errors.append(f"{label}: evaluation.score={ev['score']} out of range [0, {ev['max_score']}]")

    return errors


def main() -> int:
    errors: list[str] = []

    schema_path = REPO_ROOT / "schema" / "trace.schema.json"
    manifest_path = REPO_ROOT / "manifest.json"
    readme_path = REPO_ROOT / "README.md"

    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    # Optional jsonschema double-check if installed
    jsonschema_validator = None
    try:
        import jsonschema  # type: ignore

        jsonschema_validator = jsonschema.Draft202012Validator(schema)
    except ImportError:
        pass

    # Verify manifest lists every JSONL file under data/
    disk_jsonl = sorted(str(p.relative_to(REPO_ROOT)) for p in (REPO_ROOT / "data").rglob("*.jsonl"))
    manifest_paths = [entry["path"] for entry in manifest["files"]]
    if sorted(manifest_paths) != disk_jsonl:
        errors.append(f"Manifest file list {sorted(manifest_paths)} != disk files {disk_jsonl}")

    total_records = 0
    for entry in manifest["files"]:
        rel = entry["path"]
        fpath = REPO_ROOT / rel
        if not fpath.is_file():
            errors.append(f"Missing data file: {rel}")
            continue
        raw_bytes = fpath.read_bytes()
        sha = hashlib.sha256(raw_bytes).hexdigest()
        if len(raw_bytes) != entry["bytes"]:
            errors.append(f"{rel}: byte size {len(raw_bytes)} != manifest {entry['bytes']}")
        if sha != entry["sha256"]:
            errors.append(f"{rel}: sha256 {sha} != manifest {entry['sha256']}")

        raw_text = raw_bytes.decode("utf-8")
        if not raw_text.endswith("\n"):
            errors.append(f"{rel}: JSONL file must end with a newline")
        lines = raw_text.splitlines()
        if len(lines) != entry["records"]:
            errors.append(f"{rel}: record count {len(lines)} != manifest {entry['records']}")

        seen_problems: list[str] = []
        scored_file = entry["competition"] != "erdos"
        score_sum = 0
        max_score_sum = 0
        accepted = 0
        prov_clear = 0
        cleared_both = 0
        net_tokens = 0
        output_tokens = 0

        for idx, line in enumerate(lines, start=1):
            label = f"{rel}:{idx}"
            try:
                rec = json.loads(line)
            except json.JSONDecodeError as exc:
                errors.append(f"{label}: invalid JSON ({exc})")
                continue

            errors.extend(validate_against_schema(rec, schema, schema))
            if jsonschema_validator is not None:
                for err in jsonschema_validator.iter_errors(rec):
                    errors.append(f"{label}: jsonschema: {err.message}")

            errors.extend(validate_record_semantics(rec, label))
            errors.extend(check_hygiene(line, label))

            if rec["competition"] != entry["competition"]:
                errors.append(f"{label}: competition mismatch vs manifest")
            if rec["model"] != entry["model"] or rec["model_id"] != entry["model_id"]:
                errors.append(f"{label}: model mismatch vs manifest")
            if rec["mode"] != entry["mode"]:
                errors.append(f"{label}: mode mismatch vs manifest")

            seen_problems.append(rec["problem_id"])
            if scored_file:
                score_sum += rec["evaluation"]["score"]
                max_score_sum += rec["evaluation"]["max_score"]
            is_acc = rec["evaluation"]["proof_review_status"] == "accepted"
            is_clr = rec["evaluation"]["provenance_check_status"] == "clear"
            accepted += int(is_acc)
            prov_clear += int(is_clr)
            cleared_both += int(is_acc and is_clr)
            net_tokens += rec["usage"]["net_tokens"]
            output_tokens += rec["usage"]["output_tokens"]

        expected_order = EXPECTED_PROBLEMS[entry["competition"]]
        if seen_problems != expected_order:
            errors.append(f"{rel}: problem ordering {seen_problems} != expected {expected_order}")
        if seen_problems != entry["problems"]:
            errors.append(f"{rel}: problem list mismatch vs manifest")

        ev_sum = entry["evaluation_summary"]
        if scored_file:
            if ev_sum["score"] != score_sum or ev_sum["max_score"] != max_score_sum:
                errors.append(f"{rel}: manifest score summary mismatch")
        else:
            if ev_sum["score"] is not None or ev_sum["max_score"] is not None:
                errors.append(f"{rel}: manifest expected null score summary for unscored benchmark")
        if ev_sum["proof_reviews_accepted"] != accepted:
            errors.append(f"{rel}: manifest proof_reviews_accepted mismatch")
        if ev_sum["provenance_checks_clear"] != prov_clear:
            errors.append(f"{rel}: manifest provenance_checks_clear mismatch")
        if ev_sum["cleared_both_checks"] != cleared_both:
            errors.append(f"{rel}: manifest cleared_both_checks mismatch")

        u_sum = entry["usage_summary"]
        if u_sum["net_tokens"] != net_tokens or u_sum["output_tokens"] != output_tokens:
            errors.append(f"{rel}: manifest usage_summary mismatch")

        total_records += len(lines)

    if manifest["total_files"] != len(manifest["files"]):
        errors.append("manifest.total_files mismatch")
    if manifest["total_records"] != total_records:
        errors.append("manifest.total_records mismatch")

    # Hygiene scan on top-level docs and metadata files
    for meta_path in (manifest_path, schema_path, readme_path):
        if meta_path.is_file():
            errors.extend(check_hygiene(meta_path.read_text(encoding="utf-8"), str(meta_path.relative_to(REPO_ROOT))))

    if errors:
        print(f"VALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for err in errors[:50]:
            print(f"  - {err}", file=sys.stderr)
        if len(errors) > 50:
            print(f"  ... and {len(errors) - 50} more", file=sys.stderr)
        return 1

    print(
        f"VALIDATION PASSED: {len(manifest['files'])} JSONL files, "
        f"{total_records} records, 0 schema errors, 0 manifest mismatches, 0 hygiene hits."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
