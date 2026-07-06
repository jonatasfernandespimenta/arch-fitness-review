# Architecture Fitness Review — Design

**Date:** 2026-07-06
**Status:** Approved, ready for implementation planning

## Problem

AI agents produce code faster than humans can review it. Reading every line does not
scale. The compiler is not the bottleneck — architectural erosion is: PRs silently
raise coupling, add cycles, spread business rules, lower cohesion, and recreate logic
that already exists. These pass tests but degrade the system.

## Thesis

Do not replace human judgment. Change the *object* of review from "is this line
correct?" to "did this PR make the structure worse?". The skill measures structural
signals on a pull request, always as a **before/after delta**, and posts a visual,
actionable report so a human reviewer knows where to look.

Signals are evidence, not verdicts. The report says "this PR increased architectural
risk here," never "this code is wrong."

## Scope

- **Language:** TypeScript / JavaScript only.
- **Trigger:** Local, run inside Claude Code against a target PR via the `gh` CLI.
  The core analyzer is decoupled from the trigger so a future GitHub Action reuses it
  unchanged.
- **Output:** A single upserted comment on the GitHub PR (Markdown + Mermaid).

## Architecture

Four decoupled pieces:

```
analyzer/            Node CLI, deterministic. Input: a directory (one checkout) + config.
                     Output: metrics + candidates as JSON. Knows nothing about git/gh/PR.

scripts/run-pr       Orchestrator. Uses gh to resolve base+head refs, creates two git
                     worktrees, runs the analyzer in each, computes the before/after
                     delta, gathers git churn. Output: delta.json.

SKILL.md             The LLM step (reporter). Reads delta.json, runs the interpreted
                     layer (semantic duplication, conascence triage, cohesion narrative),
                     writes the report + Mermaid, then posts it.

arch-fitness.config.json   Lives in the TARGET repo. Layers, thresholds, main-sequence
                           warn levels. Sensible defaults if absent.
```

The analyzer is the only piece that grows with new metrics. Orchestrator, reporter,
and poster stay stable.

## Deliverable shape

This is a reusable Claude Code skill. The analyzer is bundled with the skill; the
per-project `arch-fitness.config.json` lives in each target repo.

```
reviewer/
  SKILL.md                     # agent instructions: how to run, interpret, report, post
  analyzer/
    package.json               # dependency-cruiser, ts-complex, ts-morph, jscpd
    analyze.<ext>              # entry: runs all analysis passes, emits metrics.json + candidates.json
    ...                        # one focused module per pass (see below)
  scripts/
    run-pr.<ext>               # orchestration: gh + worktrees + analyzer x2 + delta + churn
  arch-fitness.config.example.json
```

## Metrics — three calculation layers

Every metric in layers A and B is computed on both the base and head checkout, then
diffed. Layer C runs once on head, reading the delta.

### A. Structural — deterministic (dependency-cruiser + git + jscpd)

| Metric | Source | What it flags |
|---|---|---|
| Cyclomatic complexity (per function) | ts-complex | Functions that crossed a threshold or increased |
| Function / file size (LOC) | analyzer | Growth, oversized units |
| Module dependencies, fan-in/fan-out (Ca/Ce) | dependency-cruiser | Coupling shape |
| New circular dependencies | dependency-cruiser | Cycles introduced by the PR |
| Instability `I = Ce/(Ca+Ce)` | dependency-cruiser metrics | Volatility of a module |
| Layer / boundary violations | dependency-cruiser forbidden rules (from config) | e.g. domain importing infrastructure |
| Blast radius | reverse reachability over the dep graph | How many files transitively depend on each changed file |
| Hotspots | `git log --numstat` churn × CC | Files that are both frequently changed and complex |
| Textual duplication | jscpd | Copy-paste blocks introduced |

Instability uses the classic Robert C. Martin formula: `I = Ce / (Ca + Ce)`, where
`Ce` = efferent (outgoing) coupling and `Ca` = afferent (incoming) coupling. `I→0`
stable, `I→1` unstable. This formula is authoritative even if any source article
simplifies it.

### B. AST-derived — deterministic (one ts-morph pass)

| Metric | How |
|---|---|
| Abstractness `A` | ratio of abstract artifacts (interfaces, abstract classes) to total, per module |
| Main-sequence distance `D = \|A + I − 1\|` | computed from A (this layer) and I (layer A) |
| LCOM4 (cohesion, per class) | build a method→field access graph, count connected components |
| Conascence candidates | duplicated string/enum literals across module boundaries (conascence of name); functions with many positional parameters (conascence of position) |

Main-sequence zones for the report: near the line = healthy; low A + low I = **zone of
pain** (rigid, concrete, hard to change); high A + high I = **zone of uselessness**
(abstract but nobody depends on it).

### C. Interpreted by the LLM — runs over the analyzer output, never the raw repo

| Judgment | Input the analyzer provides |
|---|---|
| Semantic duplication | A **function inventory** plus a pre-filtered **shortlist** (new functions vs existing ones with similar name/signature). The LLM decides if two are the same logic. Pre-filtering keeps token cost bounded — the whole repo is never sent to the model. |
| Which conascence candidates matter | The candidate list from layer B |
| Cohesion / risk narrative | LCOM4 + coupling deltas |
| Reviewer questions | The full delta |

The split is honest: cohesion, conascence relevance, and semantic duplication cannot
be reduced to a single reliable number, so the deterministic layer surfaces
*candidates* and the LLM triages them — with hedged language, not verdicts.

## Before/after (delta) mechanism

The orchestrator resolves the PR's base and head refs via `gh`, then uses **two git
worktrees** (not stash/checkout juggling) so both versions are checked out at once.
It runs the analyzer in each, and diffs the two `metrics.json` files. Churn/hotspot
data comes from `git log` on the repo. Output is a single `delta.json` carrying, for
each metric, the before value, after value, and delta.

The report always leads with the delta ("`OrderService` CC 7 → 16", "new cycle
`orders → billing → notifications → orders`"), not absolute values.

## Configuration (`arch-fitness.config.json`, in the target repo)

Drives boundary rules and thresholds; the skill governs architecture characteristics
as fitness functions rather than opinions. Absent → defaults.

```jsonc
{
  "layers": [
    { "name": "domain",         "path": "src/domain",         "mayDependOn": [] },
    { "name": "application",    "path": "src/application",    "mayDependOn": ["domain"] },
    { "name": "infrastructure", "path": "src/infrastructure", "mayDependOn": ["application", "domain"] }
  ],
  "thresholds": {
    "maxCyclomaticComplexity": 10,
    "maxFunctionLength": 80,
    "maxNewDependencyCycles": 0
  },
  "mainSequence": { "warnDistanceAbove": 0.4, "failDistanceAbove": 0.7 },
  "coupling":     { "warnInstabilityIncreaseAbove": 0.2 }
}
```

`fail*` thresholds mark risk level in the report; they do not block the PR (the skill
informs, it does not gate).

## Report format (the PR comment)

Posted once and **upserted** on re-runs (identified by a hidden marker), so re-running
the skill updates the same comment instead of spamming.

Sections:
1. **Summary** — one paragraph, the headline changes.
2. **Risk level** — Low / Medium / High, derived from thresholds crossed.
3. **Architectural delta** — table: metric, before → after, note.
4. **Main sequence** — table: module, A, I, D, zone/status.
5. **Dependency graph** — Mermaid, highlighting *new* cycles and boundary violations.
6. **Reviewer questions** — concrete questions the human should ask (not refactor commands).

Tone rule enforced in SKILL.md: hedged, evidence-first, never "this is wrong".

## Error handling

- Not a TS/JS repo, or no analyzable files changed → do not post; report "nothing to
  analyze" back to the user in the session. Don't fail loudly.
- A tool (jscpd/dep-cruiser) fails on one pass → degrade gracefully: emit the metrics
  that succeeded, mark the failed section as unavailable in the report.
- `gh`/git not available or PR not found → clear actionable error to the user, no partial post.
- Config invalid → fall back to defaults and note it in the report.

## Testing

- **analyzer:** run against small fixture TS projects with known-bad shapes (a planted
  cycle, a boundary violation, a low-cohesion class, a duplicated literal). Assert the
  emitted JSON contains the expected findings. This is the one runnable check that must
  exist — if a metric pass breaks, a fixture fails.
- **delta:** two fixture snapshots (before/after) → assert the delta reports the change.
- Reporter (LLM) and poster are validated manually against a real PR during bring-up.

## Explicitly out of scope

- Non-TS languages.
- Auto-refactoring or PR-blocking gates.
- A hosted service / dashboard. The report lives in the PR comment.
- The GitHub Action (designed-for, not built now — the decoupled analyzer makes it a
  later add-on).
