# Working in SMT

The shared engineering wiki lives in SMV: [engineering entry](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Engineering-entry.md). Start from the route
`community-annotation` ([Tagging-model](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Tagging-model.md), [Community-annotation](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Community-annotation.md)).
Project status for both repositories, including this one, is kept in the same wiki:
[Project-status](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Project-status.md) · [TODO](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/TODO.md). There is no separate wiki here; update those pages when SMT changes.
With both repositories cloned side by side, the same pages are local files under `../scholar-meta-visulization/docs/wiki/`.

Picking up from an earlier session? Read [Project-status](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Project-status.md) first: where things stand, what is left and why it needs a person, local setup.

Behaviour is specified before it is built: read [spec/README.md](spec/README.md). Promised behaviour lives in `spec/*.feature`; a change of behaviour starts with a scenario, then a failing test carrying `// @spec <ID>`, then the code. `pnpm test` runs the traceability gate (`pnpm check:spec` on its own); it is deliberately not part of `pnpm check`, which the data pipeline runs on every export.

Where to add things:

| To add | Change | What goes red if you miss a step |
|---|---|---|
| A file in the published export | one row in `EXPORT_FILES` (`scripts/lib/export-run.ts`) | `scripts/export.test.ts` compares the output folder with that list |
| A check on repository data | one rule in `DATA_RULES` (`scripts/lib/check-data.ts`), plus a broken example in `scripts/check-rules.test.ts` | the test needs one failing example per registered rule |
| A check on the export | one rule in `EXPORT_RULES` (`scripts/lib/check-export.ts`), plus a broken example in `scripts/check-rules.test.ts` | same |
| A kind of assertion | the engine first; then a builder in `ITEM_BUILDERS` and its operations in `OPS` (`scripts/lib/intake-core.ts`) | `pnpm typecheck` |
| An abstract-reading task | one row in `TASKS` (`scripts/lib/abstract-runs.ts`) and a prompt in `prompts/` | `scripts/abstracts.test.ts` |
| A section on the work page | one file in `site/src/pages/work/` that takes the context, placed in `site/src/pages/work.ts` | `scripts/repo-hygiene.test.ts`, and the page structure snapshot in `site/test/` |
| A sentence on the page | the section's file in `site/src/i18n/`, Chinese and English together | `pnpm typecheck`, `scripts/repo-hygiene.test.ts`, `scripts/site-text.test.ts` |

Structure limits (functions of at most 80 lines, lines of at most 160 columns) are enforced in `scripts/repo-hygiene.test.ts`; long functions, the frozen file and text files kept over the limit are listed there with a reason; other wide lines are counted per file and may only decrease. The export size limits live in `scripts/lib/check-size.ts`, outside the rule table.

Boundaries:

- Rules and shapes come from the `scholar-meta` package (pinned release tarball in `package.json`). Do not re-implement normalisation, quorum rules, intake validation or export shapes here — call the engine. If the engine lacks something, change the engine first.
- Verification nodes (append-only gate, daily archive, browser tests, bulk import, quality evaluation) and their goals are in the shared wiki page [Verification-baseline](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Verification-baseline.md); the batch tagging pipeline and its nine detection nodes are in [Tagging-at-scale](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Tagging-at-scale.md). Keep both in step when you change them.
- `imports/` holds each model's current answers; the ledger keeps history. After changing `vocab/tags.json`, `model_min_confidence`, the per-work tag limit or the pinned engine version, run `pnpm tag` in the same commit — `pnpm tag --check` requires the generated packages to match a recomputation byte for byte.
- Bot pushes do not trigger other workflows: any check that must guard a write belongs inside the workflow that writes (`import`, `intake`), not only in `check`.
- This repository stores data (`data/`, `vocab/`, `config/`, `imports/`), runs Actions (`scripts/`) and serves a static page (`site/`). It has no server process and no API for hosts; hosts consume the published export through the engine.
- Never store abstracts, quoted passages, emails or anything beyond `gh:<numeric id>` + login snapshot. Keep derived exports out of `main` (Pages artifact + Release assets).
- Never commit names, domains or internal details of any site that integrates the engine. Run `pnpm check` before committing.
