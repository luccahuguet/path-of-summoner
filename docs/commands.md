# Commands and local development

Requires **Node 22.18+ or 24+** (`^22.18.0 || >=24.0.0`). The CLI, validator, and test suite import the shared TypeScript calculator directly using Node's built-in type stripping.

```bash
cd web
npm ci
npm run dev
```

Open the local address printed by Vite (default `http://localhost:5173/`).

## Commands

Run all commands from `web/`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local Vite development server |
| `npm test` | Build `web/dist`, then run unit, exact-search, copy, public-bundle hygiene, and native Chrome/Chromium tests against that build |
| `npm run smoke -- --url <URL>` | Run the desktop and phone deployed-URL smoke check in native Chrome/Chromium |
| `npm run build` | Validate [data/minions.yml](../data/minions.yml), run TypeScript typechecking, and build static assets to `web/dist` |
| `npm run preview` | Preview the built static site from `web/dist` |
| `npm run estimate` | Run the exact-search CLI estimator |
| `npm run extract-data` | On-demand local PoE2 `.datc64` extractor (`--verify-pob` parity check and `--recommended-supports` for Tier 1–5 `SkillGemSupports`, caching bundles in OS temp dir only) |
| `npm run data:diff -- --from <A> --to <B>` | Offline diff and range-sanity validator for derived game-data JSON snapshots (supports `--markdown`, `--json`, and `--no-range-check`) |

For the native browser test inside `npm test`, set `CHROME_BIN` to a Chrome or Chromium executable path if needed. When no supported browser is installed, the browser check skips explicitly.

For protected Vercel preview URLs, set `VERCEL_PROTECTION_BYPASS` (or `VERCEL_AUTOMATION_BYPASS_SECRET`) before running `npm run smoke -- --url <URL>` so Chrome sends the deployment protection bypass headers.

## Documentation and repository surfaces

- [docs/minion-options.md](minion-options.md) — Calculation formulas, exact-search contracts, support compatibility, planning overrides schema, and modeled limits.
- [docs/cli.md](cli.md) — Exact-search CLI estimator arguments, options, and diagnostic scripts.
- [docs/data-provenance.md](data-provenance.md) — Pointer to the [For tool developers](https://summoner-of-exile.vercel.app/wiki/developers/) wiki page, which carries the pinned upstream sources and catalog provenance.
- [REFERENCES.md](../REFERENCES.md) — Official patch notes, imported game-data snapshots, confidence levels, and open mechanics questions.
- [AGENTS.md](../AGENTS.md) — Repository contribution workflow and mandatory references gate.
- **Built-in static wiki (`/wiki/` and `/wiki/minions/`)** — Static build-time reference pages for all 21 modeled minions, companions, ascendancy minions, and Bind Spectre species generated directly from the calculator catalog with strict data-parity checks (`web/test-wiki-minions.mjs`) and `/sitemap.xml`.
- **On-page FAQ (`#faq`)** — Plain-language answers below the lineups for data sources, Spirit costs, Score and Durability, PoB2 import/export, privacy, and issue reporting, with linkable anchors per question (such as `#faq-data`).
- **Issue templates ([.github/ISSUE_TEMPLATE/](../.github/ISSUE_TEMPLATE/))** — Guided GitHub forms for wrong numbers (`wrong-number.yml`), broken behavior (`bug.yml`), and feature or missing-minion ideas (`idea.yml`), with blank issues enabled (`config.yml`).
