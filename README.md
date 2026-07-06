# arch-fitness-review

A code-review skill that measures the **architectural impact** of a GitHub pull
request — before vs. after — and posts a single, hedged Markdown+Mermaid report
as a PR comment. It **informs**; it never blocks or fails a build.

## What it measures

Structural (via `dependency-cruiser`, `ts-morph`, `jscpd`):
cyclomatic complexity, function length, coupling (Ca/Ce, instability), main-sequence
distance, dependency cycles, layer/boundary violations, LCOM4 cohesion, conascence
candidates, textual duplication, churn-weighted hotspots, and blast radius of changed
files. All of it is computed twice — once on the PR's base commit, once on its head
commit, in separate git worktrees — and diffed into a `delta.json`.

An LLM (the agent running this skill) then interprets the ambiguous parts of that
delta — semantic (non-textual) duplication, whether a cohesion drop signals a new
responsibility, which findings are load-bearing — and writes the report with
reviewer questions instead of verdicts.

## Install

```bash
cd analyzer && npm install
```

That's the only install step; `scripts/*.mjs` are plain Node ESM with no
dependencies of their own.

## Usage

```bash
node scripts/run-pr.mjs <PR-number-or-URL> [--repo <dir>]
```

Requires `gh` authenticated and (if `--repo` is omitted) to be run from inside the
target repo. It resolves the PR's base/head SHAs via `gh pr view`, checks out both
into temporary git worktrees, runs the analyzer on each, computes the delta, and
prints the path to a `delta.json` file. Worktrees are always cleaned up, even on
failure.

From there, follow `SKILL.md` (sections 3–6) to interpret the delta, render the
Markdown+Mermaid report, and upsert it as a single PR comment identified by the
hidden marker `<!-- arch-fitness -->` — re-running updates that same comment
instead of adding a new one each time.

## Configuration

Drop an `arch-fitness.config.json` at the root of the analyzed repo (see
`arch-fitness.config.example.json`) to declare architectural layers and boundary
rules, and to tune thresholds:

```json
{
  "layers": [
    { "name": "domain", "path": "src/domain", "mayDependOn": [] }
  ],
  "thresholds": { "maxCyclomaticComplexity": 10, "maxFunctionLength": 80, "maxNewDependencyCycles": 0 },
  "mainSequence": { "warnDistanceAbove": 0.4, "failDistanceAbove": 0.7 },
  "coupling": { "warnInstabilityIncreaseAbove": 0.2 }
}
```

If the config file is absent, sensible defaults apply and no layer/boundary rules
are enforced. Thresholds only drive the report's risk level (High/Medium/Low) —
they never fail CI or block a merge.

## Philosophy: informs, never blocks

Every report states evidence and hedges ("this PR increased risk here", "may
duplicate", "should this be split?") — it never asserts that code is "wrong", and
it has no mechanism to fail a check or block a PR. It is a comment, not a gate.

## Status / scope

This repo ships the analyzer and the local `run-pr` orchestrator, both fully
tested (see `analyzer/test` and `scripts/test`). A hosted GitHub Action that runs
this automatically on every PR is **future work** — today `scripts/run-pr.mjs` is
run manually (or by an agent following `SKILL.md`) against a PR you specify.
