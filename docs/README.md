# SiteLenz x Concordium: Build Pack v2 (verified)

Hackathon: Concordium Trusted Agents Hackathon (Encode Club). Deadline 9 Dec 2026 23:59 UTC [C1]. Target submission: 8 Dec.

This pack replaces v1 entirely. v1 had wrong and unverified claims; `08-CHANGES-FROM-V1.md` lists each one.

## For the coding agent: rules of use

1. Read in this order: `03-GUARDRAILS.md`, `00-CONTEXT.md`, `01-PRD.md`, `02-ARCHITECTURE.md`, `04-VERIFICATION-LEDGER.md`, then the current phase file in `phases/`.
2. Work on ONE phase at a time. At the end of a phase, stop and report. Do not start the next phase without Daniel's approval.
3. Claims are tagged with ledger IDs like `[C30]`. If a claim is UNVERIFIED, verify it before relying on it. If you cannot verify it, stop and ask. Never guess.
4. If the code differs from what the pack says, stop and report the difference. The code is the truth; the pack gets corrected.
5. If you need a package or API you do not know, research it online (official docs, npm, the package source) before using it. Report what you found and where.
6. Steps marked **[HUMAN]** are for Daniel. Prepare everything around them, then wait.
7. Never break existing behaviour. Algorand production must keep working exactly as today.

## Files

| File | Purpose |
|---|---|
| `00-CONTEXT.md` | SiteLenz today (from the P0 audit) and the hackathon rules |
| `01-PRD.md` | What we build and why, with acceptance criteria |
| `02-ARCHITECTURE.md` | How it fits into the codebase |
| `03-GUARDRAILS.md` | Hard rules |
| `04-VERIFICATION-LEDGER.md` | Every claim, its status, its source |
| `05-ROADMAP.md` | Phases, dates, cut order, go-live plan |
| `06-TESTING.md` | Acceptance checks per phase |
| `07-OPEN-QUESTIONS.md` | Decisions for Daniel and office-hours questions |
| `08-CHANGES-FROM-V1.md` | What v1 got wrong |
| `phases/P0-result.md` | P0 audit outcome (done) |
| `phases/P1..P7` | Step-by-step phase guides |

## Status

- P0 audit: done.
- Next: P1 (foundation), after Daniel answers the decisions in `07-OPEN-QUESTIONS.md`.
