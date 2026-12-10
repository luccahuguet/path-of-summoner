# Repository instructions

## Mandatory references gate before starting any bead

**Do not claim or implement a bead until this gate passes.** A bead's description, acceptance criteria and confidence labels are proposals to verify, not evidence that its premise is correct.

1. Read the complete bead, relevant dependencies, [REFERENCES.md](REFERENCES.md) and the affected code/docs. State the problem and the factual premises the proposed change depends on. Confirm the problem exists in the current code.
2. Check those premises against sources that actually establish the behavior. For game mechanics, prefer GGG statements and pinned game data, and seek direct observations for runtime behavior. Check patch/version applicability and look for evidence that disproves the proposed model. Existing code, gem wording and PoB calculations alone do not prove every live-game interaction.
3. Reuse documented evidence only when it covers the exact claim and applicable version. Browse for missing, stale, conflicting or uncertain mechanics. For beads without game-mechanics changes, current repository code and authoritative technical documentation can satisfy the gate. Do not research unrelated mechanics.
4. Before implementation, update `REFERENCES.md` with relevant findings: rule, direct source links, source date/patch, date checked, confidence, uncertainty and any mismatch with the calculator. Separate official statements, imported data, firsthand observations, calculator behavior and modeling assumptions. Never promote an assumption into a confirmed mechanic.
5. Record a short gate result in the bead through `br`: the premises checked, supporting references and whether the proposed scope remains valid. Claim the bead only after its essential premises have adequate evidence.

**If an essential premise is contradicted or unsupported, do not implement it.** Correct the bead's scope or close it as invalid through `br`, recording the evidence. Leave unresolved mechanics explicit rather than inventing numerical benefits or probability models. A peripheral unknown may remain unmodeled only when the authorized scope still works without it. Passing tests for an invented model does not validate the underlying game mechanic.

### Muster example

In Content Update 1.0.0, Muster supports **Undead minions only** and counts **Undead reviving minion types only** (`L850`/`L1870`, `L1256`; see [the 1.0.0 modeled support gems audit](REFERENCES.md#content-update-100--modeled-support-gems-audit-checked-2026-12-09)). Non-Undead minions such as Infernal Hound and Wolf Pack neither receive Muster nor contribute reviving-type credit. Configured Undead reviving types retain Muster credit while dead according to the evidence and limits in [the Muster references](REFERENCES.md#muster). Death or firing downtime does not justify a conditional living-type bonus. Do not revive cancelled `poe2-k2s.6` or build a partial-Muster model from marginal presence fractions. Distinguish a disabled/zero-count type from a configured type with zero living availability. The calculator's former zero-presence mismatch was corrected by `poe2-k2s.14`.

## Workflow and verification

Follow this workflow for all changes:

- **Beads and references gate:** Track all work in Beads (`br`). Pass the mandatory references gate above before claiming or implementing a bead.
- **Isolated builders:** Use one fresh builder per bead in an isolated git worktree.
- **Review before landing:** Complete an independent cross-lab review and a fresh-eyes pass before merging to `main`.
- **Verification:** Run the full test suite (`cd web && npm test`) and production build (`cd web && npm run build`) before landing. Land only when clean (`git diff --check`).
- **Public copy style:** Authored public website copy and README prose contain no semicolons (website copy and data are checked by `web/test-website-copy.mjs`).
- **Hard lines:** Never run `git push`, change GitHub repository visibility, rename the remote, touch `v*` tags, or deploy without explicit user approval. Never name private work projects in public files.
