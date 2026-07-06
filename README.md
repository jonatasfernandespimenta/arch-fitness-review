<div align="center">

# 🏛️ Architecture Fitness Review

**Review the _architectural impact_ of a pull request — not just its lines.**

An AI-agent skill that measures how a PR changes your codebase's structure,
computes the **before → after delta**, and posts a single, visual, hedged report
right on the PR.

<em>It surfaces signals. A human decides. It never blocks a build.</em>

![status](https://img.shields.io/badge/tests-29%20passing-3fb950)
![node](https://img.shields.io/badge/node-20%2B-339933)
![type](https://img.shields.io/badge/Claude%20Code-skill-8a63d2)
![license](https://img.shields.io/badge/license-MIT-blue)

</div>

---

## Why

AI agents write code faster than humans can review it. Reading every line no longer
scales — and the code usually _compiles_ and _passes tests_. The real damage is
structural and invisible in a line-by-line diff: coupling creeps up, a dependency
cycle appears, business logic leaks across a boundary, a class quietly loses its
cohesion, or a function that already exists gets reinvented.

**Architecture Fitness Review changes the object of review.** Instead of asking
_"is this line correct?"_, it asks _"did this PR make the structure worse?"_ — and
answers with numbers, a diagram, and pointed questions for the reviewer.

```
Traditional review:  read 800 changed lines, hope you spot the coupling
This skill:          "PR moved `orders` off the main sequence (D 0.21 → 0.65),
                      introduced a cycle orders → billing → notifications → orders,
                      and OrderProcessor.process() went CC 7 → 16. Look here."
```

## How it works

```mermaid
flowchart LR
    PR([Pull Request]) --> ORCH[run-pr.mjs]
    ORCH -->|gh + git worktrees| BASE[base checkout]
    ORCH -->|gh + git worktrees| HEAD[head checkout]
    BASE --> AN1[analyzer]
    HEAD --> AN2[analyzer]
    AN1 --> DELTA[computeDelta<br/>before → after]
    AN2 --> DELTA
    CHURN[git churn] --> DELTA
    DELTA --> JSON[(delta.json)]
    JSON --> LLM[LLM interprets<br/>SKILL.md]
    LLM --> COMMENT([📝 PR comment<br/>report + Mermaid])
```

The **analyzer** computes deterministic metrics on a checkout. The **orchestrator**
runs it on the PR's base and head in two isolated git worktrees and diffs the
results. The **LLM layer** (an agent following [`SKILL.md`](./SKILL.md)) interprets
the ambiguous parts — semantic duplication, whether a cohesion drop means a new
responsibility — and writes a report that asks questions instead of issuing verdicts.

## What it measures

Every metric is computed **twice** (base + head) and reported as a delta.

| Group | Metric | Signal |
| --- | --- | --- |
| **Complexity** | Cyclomatic complexity, function/file size | Functions that got harder to understand & test |
| **Coupling** | Fan-in/fan-out (Ca/Ce), **instability** `I = Ce/(Ca+Ce)` | Modules becoming volatile or over-depended-on |
| **Abstraction** | Abstractness `A`, **main-sequence distance** `D = \|A+I−1\|` | Zone of pain (rigid) / zone of uselessness (over-abstract) |
| **Structure** | Dependency **cycles**, layer/**boundary violations** | Circular imports; domain importing infrastructure |
| **Cohesion** | **LCOM4** per class | A class taking on a second responsibility |
| **Duplication** | Textual (`jscpd`) + **semantic** shortlist for the LLM | Reinvented logic that already exists |
| **Conascence** | Cross-module duplicated literals, high-arity signatures | Implicit couplings that must change together |
| **Risk** | **Blast radius**, churn-weighted **hotspots** | How far a change reaches; volatile + complex files |

> Rooted in classic software-architecture theory (Martin's metrics, _Fundamentals of
> Software Architecture_, connascence) — made operational for modern, AI-paced PRs.

## Example report

The agent posts something like this on the PR:

> ### 🏛️ Architecture Fitness Report — **Risk: Medium**
>
> This PR increased architectural risk in 3 areas.
>
> | Metric | Before → After | Note |
> | --- | --- | --- |
> | `OrderProcessor.process()` CC | 7 → **16** | Consider splitting |
> | `billing` instability | 0.31 → **0.68** | More volatile |
> | New cycle | — | `orders → billing → notifications → orders` |
>
> ```mermaid
> graph LR
>   orders --> billing
>   billing --> notifications
>   notifications -.->|NEW CYCLE| orders
>   classDef bad stroke:#e5484d,stroke-width:2px;
>   class orders,billing,notifications bad;
> ```
>
> **Reviewer questions**
> - `OrderProcessor.process()` went CC 7 → 16 — should it be split?
> - New cycle `orders → billing → notifications → orders` — invert via an event?
> - `calculateTotalPrice` may duplicate `PricingService.computeTotal` — intended?

## Quick start

**1. Install the analyzer (once):**

```bash
cd analyzer && npm install
```

**2. Run against a PR** (needs [`gh`](https://cli.github.com/) authenticated; run from inside the target repo):

```bash
node scripts/run-pr.mjs <PR-number-or-URL>
```

It resolves the PR's base/head via `gh`, checks both out into temporary git
worktrees, runs the analyzer on each, and prints the path to a `delta.json`.
Worktrees are always cleaned up — even on failure.

**3.** Follow [`SKILL.md`](./SKILL.md) §§3–6 to interpret the delta, render the
Markdown + Mermaid report, and upsert it as a single PR comment (marked with a hidden
`<!-- arch-fitness -->` — re-running updates the same comment instead of spamming).

### Use it as a Claude Code skill

Install it globally so any repo can trigger it in natural language:

```bash
ln -s "$(pwd)" ~/.claude/skills/arch-fitness-review
```

Then, inside a TypeScript/JavaScript repo:

> "arch review of PR 42" &nbsp;·&nbsp; "review the architecture of this PR" &nbsp;·&nbsp; "fitness review"

## Configuration

Drop an `arch-fitness.config.json` at the analyzed repo's root (see
[`arch-fitness.config.example.json`](./arch-fitness.config.example.json)) to declare
layers, boundary rules, and thresholds:

```jsonc
{
  "layers": [
    { "name": "domain",         "path": "src/domain",         "mayDependOn": [] },
    { "name": "application",    "path": "src/application",    "mayDependOn": ["domain"] },
    { "name": "infrastructure", "path": "src/infrastructure", "mayDependOn": ["application", "domain"] }
  ],
  "thresholds":   { "maxCyclomaticComplexity": 10, "maxFunctionLength": 80, "maxNewDependencyCycles": 0 },
  "mainSequence": { "warnDistanceAbove": 0.4, "failDistanceAbove": 0.7 },
  "coupling":     { "warnInstabilityIncreaseAbove": 0.2 }
}
```

Absent config → sensible defaults, no boundary rules enforced. Thresholds only drive
the report's risk level — they **never** fail CI or block a merge.

## Philosophy: informs, never blocks

Every report states evidence and hedges — _"this PR increased risk here"_, _"may
duplicate"_, _"should this be split?"_. It never asserts code is "wrong", and it has
no mechanism to fail a check or gate a PR. **It is a comment, not a gate** — a radar
that points human attention at the right place.

## Architecture

```
analyzer/            Deterministic Node CLI. Input: a checkout → analysis.json.
  src/
    ast.mjs          ts-morph: complexity, abstractness, LCOM4, conascence
    dependencies.mjs dependency-cruiser: cycles, Ca/Ce, instability, boundaries, graph
    mainSequence.mjs abstractness + instability → distance
    blastRadius.mjs  reverse reachability over the dependency graph
    duplication.mjs  jscpd (textual)
    index.mjs        composes every pass, degrades gracefully
scripts/
    run-pr.mjs       gh + two git worktrees + analyzer×2 + churn → delta.json
    delta.mjs        before/after diff + semantic-dup shortlist
    churn.mjs        git-log churn for hotspots
SKILL.md             the LLM step: interpret delta.json, render + post the report
```

The analyzer is decoupled from the trigger, so a hosted **GitHub Action** wrapper is a
drop-in addition (future work). Today it runs locally, or via an agent following
`SKILL.md`.

## Tech stack

Node 20 (ESM, no build step) · `dependency-cruiser` · `ts-morph` · `jscpd` ·
`typescript` · `gh` CLI · built-in `node:test` (29 tests).
**Language scope:** TypeScript / JavaScript.

## License

MIT
