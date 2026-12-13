# Path of Summoner

Minion setup optimizer for Path of Exile 2

Path of Summoner runs an exact Spirit-budget search across modeled minions, companions, Spectres, and support gems to rank the strongest automatic setups for your Spirit pool, gem levels, gem quality, unlocked pool, and reservation modifiers.

## What it does

- **Exact Spirit-budget search**: Evaluates feasible minion counts and support loadouts across 20 modeled minion, companion, and Spectre profiles (effective levels 1–20) and 22 support gems without heuristic shortlists.
- **Three-step web workflow**: Set your Spirit pool (with an optional gear, campaign, and Beidat's Will Spirit helper) and your sceptre type (Rattling Sceptre for 2 free Skeletal Warriors, Stoic Sceptre with an optional Discipline aura for flat minion Total Energy Shield at 0 native Spirit, or Other / no sceptre), configure your unlocked minions, levels, optional owned uncut skill gems by level (`Lv 1`–`Lv 20`), quality, support sockets, support gem limit or owned uncut support gems by level (`Lv1`–`Lv5`), optional Strength, Dexterity, and Intelligence limits for supports, and assumptions, then inspect your top ten lineups with per-lineup Spirit budget bars, per-level skill gem, support gem, and attribute usage when set, and one-click text summaries. When Rattling Sceptre's free Warriors are active in partial-support mode without a custom Target Life, generated ranked lineups always include those free Warriors instead of repeating dominated Warrior-free rows, while Target Life overrides, Require full support sets, and Check my current army still allow Warrior-free armies. Wide screens also pin a sticky right-gutter sidebar with quick-edit controls for Spirit, Gem level, + Minion skill levels, Support gem limit (and jump links when Skill gems by level, Support gems by level, or Support attribute limits are set), a Minion pool jump button, a Priority selector, Compare and Save buttons, and the current #1 lineup.
- **Level-scaled costs and scoped reservation**: Applies level-scaled base Spirit costs with per-allocation rounding for Bones of Ullr (Undead skills only), passive presets (Lord of Horrors, Easy Going), and custom reservation efficiency modifiers.
- **Flexible ranking and sensitivity cases**: Switch between `averageDps`, `singleTarget`, and `multipleMobs` metrics, pick a score priority (Balanced, Pure DPS, DPS + Freeze control, or Defensive) that every ranked card explains as a weighted formula, compare five uptime and Shock sensitivity presets, enter owned uncut skill gems by level (`skill_gems_by_level` in planning files, `skinv` in share links, where each distinct Uncut Skill Gem minion or Bind Spectre species uses one owned gem at or above its unlock level with exact optimal level assignment across Spirit cost and DPS, while Uncut Spirit Gems Ravenous Swarm, Wolf Pack, and Rhoa Companion, sceptre Warriors, and Infernal Hound stay outside skill-gem matching), cap total filled support gems or enter owned uncut support gems by level (`support_gems_by_level` in planning files, `supinv` in share links, where a Level N gem cuts any support of Tier N or lower and any level can be marked `'unlimited'` / `inf`), set optional cumulative Support attribute limits (`attributes` in planning files, `attr` in share links, where each socketed support adds +5 Str, Dex, or Int across the lineup), or toggle partial (default) vs. full support sets. Empty armies are never ranked, and impossible skill-gem, full-set, attribute-limit, or pin constraints show an explicit explanation instead of empty cards.
- **Honest model assumptions**: Surfaces active data provenance, partial-profile warnings (such as Skeletal Brute basic attacks, Storm Mage base Arc, Skeletal Cleric capacity and Muster credit without healing or revival, Wolf Pack basic attacks, unmounted Rhoa Companion attacks without riding, and Ravenous Swarm steady-state hits plus Poison without Armour Break or spawn ramp-up), and explicit exclusions (commands, aggro, actual survival, and unrecorded passives or gear) beside every result.
- **In-game cost and level overrides**: Enter the base Spirit shown on any modeled minion, companion, or Spectre gem before reservation efficiency under Custom base Spirit on your gems in Advanced assumptions to replace the catalog table or pre-1.0 Spectre cost. Bones of Ullr and passive reservation efficiency apply on top. Adjust individual minion levels or the shared Bind Spectre level directly in the Minion pool, or leave them on auto to follow Gem level plus + Minion skill levels from gear. For Skeletal Warrior, custom mode takes the level printed on your sceptre (`warrior_sceptre_level` in planning files, `wsceptre` in share links) and adds `+ Minion skill levels` on top automatically (so a Level 2 sceptre with +1 scores as Level 3). Other custom per-skill levels are final and include bonuses. Custom levels survive Gem level edits and never unlock a skill above your Gem level. Planning files and share links store other per-skill overrides as `groups` settings, while legacy `wlvl` links and `groups.warrior.effective_level` files preserve their exact effective level without gaining extra levels on load.
- **Pinned minions and support pool**: Pin minions to require at least one in every ranked lineup, and uncheck supports in the Step 2 support pool to keep them out of ranked lineups and utility fills. Excluding Muster skips every Muster scenario. Unavailable pins, two pinned Companions, or pins that exceed your Spirit return no lineups with an explicit explanation instead of silently unpinning. Planning files use `required_groups` and `excluded_supports`, and share links use `pin` and `nosup`.
- **Check my current army**: Enter the minions, counts, and supports you run now, or load any ranked lineup with `Load into sandbox` and tweak it. A feasible army gets the same Score as the ranked list with Boss DPS, Pack DPS, Spirit, first Freeze, and capacity differences against #1. An army that breaks the current inputs, such as going over Spirit or adding a second Companion, lists the exact reasons with an unranked preview and no score. Sandbox edits stay on the page and never rerun the search or change saved inputs.
- **PoB2 and in-game Build Planner export**: Import a Path of Building PoE2 code in Step 1, copy a minimal PoB2 code from any ranked lineup or the sandbox with `Copy PoB`, or export a ranked lineup as GGG's experimental `.build` JSON file with `Download .build` (place in `Documents/My Games/Path of Exile 2/BuildPlanner` or upload at `pathofexile2.com/my-account/builds`). Granted skills (`Skeletal Warrior`, `Infernal Hound`) are noted in `description` to stay within GGG's Uncut Gem schema, and Bind Spectre entries carry their target species in `additional_text`.
- **Shareable setup links**: Keeps the applied setup, ranking metric, score priority, sensitivity preset, and support-variants toggle in the page URL. `Copy share link` copies it, and opening a link restores that setup without replacing the visitor's saved browser inputs.
- **Shared browser and CLI engine**: Runs the same TypeScript calculator in a browser web worker and from the command line, with browser-local `Save inputs` and JSON or YAML export for CLI runs.

## Patch and data provenance

Active catalog patch: **`1.0.0`** (checked **`2026-12-11`** in [data/minions.yml](data/minions.yml), pinned to Path of Building PoE2 commit **`dcfa74d1`** — unreleased PoB2 `dev` HEAD, which includes PR `#2725` `"1.0 Export"`). Full evidence, per-minion and per-support diffs, direct source citations, confidence labels, and open mechanics questions live in [REFERENCES.md](REFERENCES.md).

Confirmed Content Update 1.0.0 data pinned in the calculator:

- **Skeletal minions, companions and shared level tables**: All 8 skeletal minions, Infernal Hound, Wolf Pack, Rhoa Companion, Ravenous Swarm, all 22 modeled supports, and shared ally/monster level tables are pinned directly to extracted 1.0.0 GGPK data (`dcfa74d1`).
- **Skeletal Brute**: +20% general damage on modeled basic attacks (`damage = 2.4`).
- **Infernal Hound and Loyal Pack**: Infernal Hound is a non-Companion minion (coexists with Wolf Pack and rejects Loyalty), with an optional Loyal Pack toggle for 3 total Infernal Hounds sharing one skill setup at 0 Spirit.
- **Rhoa Companion**: Opt-in at gem level 14 for 100 Spirit. Scores unmounted beak attacks and native Life with quality and Loyalty. Riding stays unmodeled. Wolf Pack and Rhoa share the default limit of one Companion.
- **Ravenous Swarm** ([gate](REFERENCES.md#ravenous-swarm-poe2-qdq11-checked-2026-12-12)): Opt-in Tier 4 Uncut Spirit Gem reserving 30 flat Spirit (`max_count = 1`, non-Undead, non-Companion, coexists with Wolf Pack or Rhoa Companion, receives Lord of Horrors but not Bones of Ullr or Easy Going). Scales from 3 Swarms (Lv 1–8) to 4 (Lv 9–16) and 5 (Lv 17–20) with no duration in 1.0.0 and no extra swarms from quality. Scores steady-state Physical melee hits (`0.84` damage, `±30%` spread, `0.7 s` attack time, `5%` crit, melee uptime) plus 100% Poison Chaos DoT (`20%/s` pre-mitigation Phys+Chaos, `4 s` base duration, shared 1-stack cap per target). Armour Break on hit (`1–127`), `0.5 s` spawn ramp-up, slow movement (`24`), unexported attack AoE radius (follows `unknown_pack_coverage`), and untargetable `0` defensive capacity (even with Meat Shield I) stay explicit and unscored.
- **Passive reservation presets and Beidat's Will (GGG `73854d1d` and PoB2 `dcfa74d1`)**: Lord of Horrors (+12% Minion) and Easy Going (+25% Companion) are active presets. The Soul Meridian (node 52971) affects non-Minion Skills only in 1.0.0 and gives modeled minions 0% (legacy saves and share links load cleanly with a notice). Beidat's Will reserves 33% of maximum Life and grants +1 maximum Spirit per 25 maximum Life in the Spirit helper.
- **Controlled Destruction**: 30% more Spell hit damage.
- **Brutality I**: Gains 25% of damage as extra Physical damage and deals 50% less Elemental damage, preserving Cold Freeze buildup and native Lightning Shock.
- **Rage I**: Tier 1 melee support granting 3 Rage per melee hit to the supported minion (up to 30 Rage, 1% more Attack Damage per Rage). Scored at sustained-combat steady state (×1.30 more Attack Damage across all damage types of melee attack hits). Reaching 30 Rage takes 10 melee hits and decays at 5/s after 4 s without gaining Rage or taking damage, so short boss openers earn less. First-Freeze timing also uses the 30-Rage steady state, as if Rage carried over from earlier fights. Skeletal Reaver's intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored.
- **Rapid Attacks I**: Tier 1 Dexterity attack support (+5 Dex) granting 15% increased Attack Speed with no damage penalty across all 13 modeled Attack minion groups. With zero other modeled increased minion attack speed it multiplies action rate by ×1.15 (stacking multiplicatively with Heavy Swing ×0.9 and Multishot I or II ×0.8). Unmodeled passive or gear increased minion attack speed stacks additively and lowers its relative marginal gain. Under the model's one-grenade-per-2 s-cooldown cadence (1.5 s attack time), Rapid Attacks I gives 0% grenade speed gain on Vaal Guard and speeds only unscored basic attacks. Paired with Rage I, faster swings shorten the unmodeled 10-hit ramp-up by about 13% without changing the 30-Rage steady state.
- **Multishot I and Multishot II** ([gate](REFERENCES.md#multishot-i-tier-1-support-gem-pos-ov8m-checked-2026-12-12)): Both share the `Additional Projectiles` gem family (mutually exclusive on one skill), require `+5 Dex`, add `+2` projectiles (distinct pack targets only, no single-target overlap), and apply `20%` less attack and cast speed (`×0.80`, cooldown-bound at `0.5/s` on Vaal Guard). `Multishot I` is **Tier 1** (`35%` less damage, `×0.65`) and is selected when your owned uncut support gem inventory only has Level 1 gems or when `Multishot II` is excluded, while `Multishot II` is **Tier 2** (`25%` less damage, `×0.75`).
- **Muster**: Supports Undead minions only (`CreatesUndeadMinion`) and counts Undead reviving minion types only (excludes Infernal Hound, Wolf Pack, Rhoa Companion, and Ravenous Swarm).
- **Stoic Sceptre and Discipline aura (`dcfa74d1`)**: Choosing Stoic Sceptre in Step 1 clears Rattling Sceptre's 2 free Skeletal Warriors and reveals an optional Discipline aura toggle (`discipline_level` 1–20 in planning files, `disc` in share links). Discipline reserves 0 Spirit natively, grants pinned 1.0.0 flat Total Energy Shield (`+18` at Level 1 through `+328` at Level 20, such as `+41` at Level 5 and `+62` at Level 7) to every targetable minion assumed in your Presence before Meat Shield I, and is not raised by `+ Minion skill levels`. Persistent supports socketed into Discipline (such as Clarity or Vitality) remain unmodeled.
- **Opt-in Skeletal Frost Mage Command: Ice Armour (`dcfa74d1`)** ([gate](REFERENCES.md#skeletal-frost-mage-command-ice-armour-poe2-hj86-checked-2026-12-12)): Off by default (`combat.ice_armour_uptime: 0`), configurable from `0%` to `100%` in Advanced assumptions beside Shock uptime (with a one-click `66.7% (4/6 recast)` helper for the pinned 1.0.0 4 s duration / 6 s cooldown base recast ceiling). Requires at least one active Skeletal Frost Mage able to act in the lineup and applies 40% less Hit damage taken (`×(1 - 0.40 × uptime)` Hit damage taken, stacking multiplicatively with Meat Shield I and Discipline ES) to Durability only across targetable minions assumed inside the 4.0 m area (never untargetable Ravenous Swarm). DPS and Freeze stay strictly unchanged, and 4 m area coverage, 1 s cast-time displacement, Damage over Time, Cold retaliation damage, and counts-as-Frozen remain explicitly unscored.

Remaining Bind Spectre estimates (recorded in [REFERENCES.md](REFERENCES.md#content-update-100--ggpk-data-re-pin-checked-2026-12-11)):

- **Bind Spectre spell damage**: Frost Wraith, Lightning Wraith, Powered Zealot, and Unearthed Runecaster spells use the exported 1.0.0 Summon Spectre `+25%` final damage modifier without the pre-1.0 attack-damage ratio (matching GGG's stated reductions of about 25% at gem level 10 and 55% at gem level 20). PoB2's Lua calculation engine has not yet updated Spectre scaling, so lineups with a Spectre carry a `Spectre · 1.0 estimate` label.
- **Vaal Guard, Gargantuan Wasp, and Plague Harvester Spectres** ([gate](REFERENCES.md#content-update-100--most-used-spectres-gate-checked-2026-12-11), [Multishot II gate](REFERENCES.md#cooldown-aware-multishot-ii-on-the-vaal-guard-spectre), [Plague Harvester gate](REFERENCES.md#plague-harvester-spectre-pos-t2065-checked-2026-12-12)): Opt-in at gem level 7 using pinned 1.0.0 actor tables and pre-1.0 default Spirit costs (50 for Vaal Guard, 84 for Gargantuan Wasp and Plague Harvester). GGG's fix targets Spectre spells and flat added attack damage, so their base attack hits keep the estimated Spectre attack scaling. Vaal Guard scores Explosive Grenade only, one per 2-second cooldown. Its basic attacks and Oil Grenade Exposure are unscored. Multishot I and Multishot II use the 2-second cooldown cadence (0% grenade speed penalty from its 1.5-second attack time) and count extra grenades strictly as distinct pack targets only (single-target grenade overlap is unmodeled), while Pierce I stays excluded by model convention. Gargantuan Wasp and Plague Harvester have stat-for-stat identical pinned 1.0.0 `Spectres.lua` rows (differing only in monster name, metadata ID, and Act 4 vs. Act 2 spawns), and their combo attack is unexported, so both score as one melee Physical hit every 1.755 seconds without invented combo multipliers, melee splash, dash uptime, or Life Leech. Muster credit for these non-Undead monsters rests on the Summon Spectre Undead skill type, and every Spectre species shares one Muster type.
- **Powered Zealot Spectre** ([gate](REFERENCES.md#powered-zealot-spectre-pos-t2061-checked-2026-12-12)): Opt-in at gem level 7 using pinned 1.0.0 actor and Spark tables (`dcfa74d1`) with pre-1.0 default Spirit 55 (dagger variant 50, editable under Custom base Spirit). Unsourced modeling assumption: scores Spark only as one hit per 1.2-second cast on the primary target (`singleTarget = 1`, `pack = 1`) using ranged firing uptime and the 1.0 Bind Spectre spell estimate (`×1.25`). Spark Nova, Lightning Blast, basic attacks, wandering Spark hits per target, and AI skill rotation remain unmodeled. Multishot I, Multishot II, and Pierce I stay excluded by model convention because wandering Spark hits per target are unmodeled, and Magnified Area I is excluded because Spark has no Area tag. Powered Zealot casts native Lightning Spark (+150% increased Shock chance), so it enables the assumed Shock uptime alongside Lightning Wraith and Storm Mage when able to fire. Muster credit for this non-Undead Humanoid monster rests on the Summon Spectre Undead skill type, sharing one Muster type with every Spectre species.
- **Unearthed Runecaster Spectre** ([gate](REFERENCES.md#unearthed-runecaster-spectre-pos-t2066-checked-2026-12-12)): Opt-in at gem level 7 using pinned 1.0.0 actor and Basic Spell tables (`dcfa74d1`) with pre-1.0 default Spirit 60 (editable under Custom base Spirit). Unsourced modeling assumption: scores repeatable Basic Spell only (split Fire and Cold straight-line projectile, 1.33-second cast, 5% crit, standard `1.0x` Cold Freeze buildup, no native Lightning Shock) using ranged firing uptime and the 1.0 Bind Spectre spell estimate (`×1.25`). Rune Blast (6-second cooldown Fire AoE with +40% Ignite chance), Ignite damage, and AI skill rotation remain unscored. Accepts 15 Spell, Projectile, Minion, and Muster supports including Multishot I and Multishot II (distinct pack targets only, ×0.8 speed and ×0.65 or ×0.75 damage on single target without shotgunning) and Pierce I (optional aligned pack follow-through at 20% less damage), while excluding Magnified Area I because Basic Spell has no Area tag. Carries both the Undead monster tag and Summon Spectre Undead skill type, sharing one Muster type with every Spectre species.
- **Faridun Impaler Spectre** ([gate](REFERENCES.md#faridun-impaler-spectre-pos-t2062-checked-2026-12-12)): Opt-in at gem level 7 using pinned 1.0.0.1 actor and Basic Attack tables (`dcfa74d1` and live `.datc64`) with pre-1.0 default Spirit 67 (editable under Custom base Spirit). Unsourced modeling assumption: scores repeatable Basic Attack only (`MeleeAtAnimationSpeedComboTEMP`, 1.5-second melee Physical attack, 1.5× damage, ±20% spread, 5% crit, 1.5× Life, melee uptime) using estimated 1.0 Spectre attack scaling. Combo-stage multipliers (0.8× to 0.4×), Spear Throw (8-second cooldown), Cascade (10 seconds), Arena (30 seconds), Stab, 34% Bleed chance, and AI skill rotation remain explicitly unscored. Accepts the same 15 melee Attack, Minion, and Muster supports as Gargantuan Wasp and Plague Harvester, while keeping Multishot I, Multishot II, Pierce I, Magnified Area I, Rapid Casting I, Controlled Destruction, and Loyalty excluded. Muster credit on this non-Undead Humanoid monster rests on the Summon Spectre Undead skill type, sharing one Muster type with every Spectre species.
- **Bind Spectre Spirit costs**: Default species costs (Frost Wraith 59, Lightning Wraith 71, Vaal Guard 50, Gargantuan Wasp 84, Plague Harvester 84, Powered Zealot 55, Unearthed Runecaster 60, Faridun Impaler 67) still come from PoB2's pre-1.0 `ExperienceMultiplier` formula because neither PoB2 nor poe2db has applied 1.0.0's Spirit reduction of up to 35% per species yet. Enter observed in-game gem costs under Custom base Spirit when known.

## Quick start

Requires **Node 22.18+ or 24+** (`^22.18.0 || >=24.0.0`). The CLI, validator, and test suite import the shared TypeScript calculator directly using Node's built-in type stripping.

```bash
cd web
npm ci
npm run dev
```

Open the local address printed by Vite (default `http://localhost:5173/`).

### Commands

Run all commands from `web/`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local Vite development server |
| `npm test` | Build `web/dist`, then run unit, exact-search, copy, public-bundle hygiene, and native Chrome/Chromium tests against that build |
| `npm run smoke -- --url <URL>` | Run the desktop and phone deployed-URL smoke check in native Chrome/Chromium |
| `npm run build` | Validate [data/minions.yml](data/minions.yml), run TypeScript typechecking, and build static assets to `web/dist` |
| `npm run preview` | Preview the built static site from `web/dist` |
| `npm run estimate` | Run the exact-search CLI estimator |
| `npm run extract-data` | On-demand local PoE2 `.datc64` extractor and `--verify-pob` parity check (caches bundles in OS temp dir only) |
| `npm run data:diff -- --from <A> --to <B>` | Offline diff and range-sanity validator for derived game-data JSON snapshots (supports `--markdown`, `--json`, and `--no-range-check`) |

For the native browser test inside `npm test`, set `CHROME_BIN` to a Chrome or Chromium executable path if needed. When no supported browser is installed, the browser check skips explicitly.

For protected Vercel preview URLs, set `VERCEL_PROTECTION_BYPASS` (or `VERCEL_AUTOMATION_BYPASS_SECRET`) before running `npm run smoke -- --url <URL>` so Chrome sends the deployment protection bypass headers.

### CLI estimator

`npm run estimate` runs `node minion-estimates.mjs` using the same exact search as the website:

```bash
cd web
npm run estimate
npm run estimate -- 10 0.5 singleTarget
npm run estimate -- 10 0.5 averageDps reducedUptime
npm run estimate -- --planning path/to/planning.yml
npm run estimate -- --planning path/to/planning.yml --support-variants
```

Positional arguments (all optional, in order):

1. `spectreLevel` — Spectre effective level (for example `10`)
2. `shockUptime` — Assumed Shock uptime from `0` to `1` (for example `0.5`)
3. `metric` — `averageDps` (default), `singleTarget`, or `multipleMobs`
4. `case` — `default`, `conservative`, `reducedUptime`, `rangedDowntime`, or `equalUptime`

Options:

- `--planning PATH` — Load a JSON or YAML planning overrides file (such as one exported from the website's Advanced assumptions panel).
- `--objective MODE` — Select the score Priority: `balanced` (default), `dps`, `dpsControl`, or `defensive`.
- `--support-variants` — Rank alternative support loadouts for the same minion composition instead of keeping only the best support set per composition.

Diagnostic scripts in `web/` include `node benchmark-minions.mjs --help` for opt-in performance benchmarks and `node minion-responsiveness.mjs` for theoretical equal-DPS action-timing checks.

## Documentation

- [docs/minion-options.md](docs/minion-options.md) — Calculation formulas, exact-search contracts, support compatibility, planning overrides schema, and modeled limits.
- [REFERENCES.md](REFERENCES.md) — Official patch notes, imported game-data snapshots, confidence levels, and open mechanics questions.
- [AGENTS.md](AGENTS.md) — Repository contribution workflow and mandatory references gate.
- **On-page FAQ (`#faq`)** — Plain-language answers below the lineups for data sources, Spirit costs, Score and Durability, PoB2 import/export, privacy, and issue reporting, with linkable anchors per question (such as `#faq-data`).
- **Issue templates ([.github/ISSUE_TEMPLATE/](.github/ISSUE_TEMPLATE/))** — Guided GitHub forms for wrong numbers (`wrong-number.yml`), broken behavior (`bug.yml`), and feature or missing-minion ideas (`idea.yml`), with blank issues enabled (`config.yml`).

## Licence

The code is released under the [MIT License](LICENSE).

Path of Exile, its game data, skill and monster names and icons belong to Grinding Gear Games. Path of Summoner is a free fan project and is not affiliated with or endorsed by Grinding Gear Games.
