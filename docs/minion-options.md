# Campaign minion search

The page and CLI rank generated count/support configurations from [data/minions.yml](../data/minions.yml), using the shared [calculator](../web/src/minion-budget.ts). Fixed army presets, owned gem inventory and historical baseline evaluations are outside the search. Comparisons start from the neutral default planning journal in [minion-planning.ts](../web/src/minion-planning.ts) and never write repository files.

The modeled pool contains Sniper, Warrior, Frost Mage, Storm Mage, Frost Wraith, Lightning Wraith, opt-in Vaal Guard and Gargantuan Wasp Spectres, Arsonist, Reaver, Brute, Cleric, Infernal Hound, Wolf Pack and Rhoa Companion profiles at effective levels **1–20**, with **20 supports** including Heavy Swing, Heft, Brutality I and Rage I. Gear/tree stay fixed. Only automatic attacks, native minion pools and Cold-hit Freeze pressure are scored. Commands, player damage, aggro, actual survival and unrecorded gear/passive effects remain outside the model. Ranked DPS includes typed target resistance and hit-size armour. Freeze pressure includes effective target Cold resistance and assumed Shock; a separate first-Freeze projection is target-calibrated.

## Planning input contract

`normalizeMinionPlanning(journal, research, overrides)` in [minion-planning.ts](../web/src/minion-planning.ts) validates the catalog and produces scoped Spirit modifiers, skill inputs, eligibility and diagnostics. It imports no filesystem, YAML or Solid code. Browser, worker and CLI use the same contract.

Skill availability follows the **common engraving level before gear bonuses**: Sniper unlocks at 1, Arsonist at 3, Frost Mage at 5, all four Bind Spectre species at 7, Wolf Pack at 8, Reaver at 9, Storm Mage at 11, Brute and Cleric at 13, and Rhoa Companion at 14. [Availability references](../REFERENCES.md#skill-availability) distinguish acquisition tiers from combat-level coverage and record source confidence. Locked skills are excluded before fixed validation, search, Muster type counting and reference maxima. Warrior equipment grants and Hound ascendancy checks remain separate. Compatible support copies are available within the optional total support budget, regardless of acquisition tier. The same support may be used on several skills, and several Spectre species can be present. Owned gems, uncut stock, purchases and character/attribute requirements do not restrict proposals. Each active skill, including Warriors, defaults to **four support slots** and accepts a configurable common `support_sockets` override (`2`–`5`) or optional per-skill `groups.<id>.support_sockets` override (`2`–`5`). Empty slots remain possible in partial mode.

Overrides support `spirit`, `free_warriors_from_sceptre`, `support_sockets`, `max_support_gems`, `require_full_supports`, `loyal_pack`, shared `effective_level`, `gem_level_bonus`, optional boolean `warrior_follows_common_level`, common `quality`, `combat`, `target`, and `groups` keyed by catalog ID. The existing shared `effective_level` key declares common engraving progression. The nonnegative integer `gem_level_bonus` defaults to 0 and adds to it for the common combat level. This shared bonus assumes it applies to every minion using the common combat level. An absolute per-group level includes its bonuses already. For example, engraving 7 plus bonus 2 calculates at level 9 but keeps Reavers locked. Effective levels above 20 remain outside this snapshot. Each group accepts `effective_level`, `summoned`, `base_spirit: [min, max]`, and `presence: { present, acting, evidence? }`. Either shared level field takes precedence over general CLI/caller level arguments. Specific group levels are absolute effective levels and take precedence over the shared sum for combat calculations only. When `warrior_follows_common_level` is true, Warriors instead use common engraving (default 7) plus bonus (default 0), even if a valid absolute Warrior override is present. Omitted/false retains absolute-level precedence. This flag declares a planning relationship, not automatic gear-modifier applicability. Sensitivity presets apply last. Per-group levels, caller damage overrides and sensitivity presets cannot raise engraving progression. Neither can Spirit, Enemy level, journal observations or `summoned: true`. Quality applies to every minion and defaults to **0%**; any nonnegative integer is valid. `defaultPublicJournal` / `createDefaultPlanningJournal()` provide neutral public defaults (`spirit: 100`, `bones_of_ullr_efficiency_percent: 0`, `free_warriors_from_sceptre: 0`, sceptre grant available, `infernal_hound` unlocked and excluded until checked) with zero personal journal data. Positive unmodeled levels produce coverage diagnostics; malformed levels, negative quality, invalid free-Warrior counts, invalid reservation ranges and unsupported controls throw errors. Old `attributes`, `purchases`, group `base_level` and group `quality` fields are accepted but ignored for existing files; the website removes them from restored inputs.

The browser requires **Gem level** (shared `effective_level`) and defaults it to 7, which excludes Reavers, alongside **+ Minion skill levels** (`gem_level_bonus`, default 0) for gear bonuses such as `+1 to Level of all Minion Skills`. CLI files and older saved inputs without a shared level also use 7 for engraving progression; per-group combat-level exceptions remain supported in files. Direct normalizer callers without either shared level field retain observed/research combat levels. Saved common levels and bonuses take priority over defaults. A blank bonus uses its saved value, otherwise 0. Per-skill combat levels live directly in the **Minion pool**: every eligible non-Spectre row has a compact `[- Lv N +]` stepper (1–20), and all Bind Spectre species share one `Bind Spectre` level control in the Spectres fieldset legend. Locked rows show no level control. Unchanged skills display `Lv N auto` (Gem level + Minion skill levels). Clicking the auto label or pressing `-`/`+` switches that skill to a custom level and reveals its per-row reset button; a **Reset all levels** button appears in the pool actions whenever any level is custom. For Skeletal Warriors, auto maps to `warrior_follows_common_level: true` (updating both free and paid Warriors), and a custom level sets `warrior_follows_common_level: false` with `groups.warrior.effective_level`. For Bind Spectre, the shared legend control updates `groups.<id>.effective_level` across every modeled Spectre species and clears them on reset. Editing Gem level or + Minion skill levels preserves all custom per-skill levels (including custom Warriors) while updating every auto skill live, along with pool Spirit badges and Wolf Pack wolf counts. Fresh browser setups and Reset put every skill on auto (`warrior_follows_common_level: true` and no per-skill level overrides). Existing saves, share links, planning files and PoB imports retain their manual Warrior or per-skill levels, and browser exports include the resolved Warrior level as well as `warrior_follows_common_level` so the CLI resolves the same sum. Older saves without a Warrior override retain their former calculated Warrior level once. Unsupported positive levels stay visible with coverage diagnostics. Reset restores 7, and a blank form level cannot be applied or saved. Common quality is a planning assumption, separate from journal observations; blank uses 0%. The sceptre's printed Warrior grant can exceed its usable level, so a Warrior effective level of 10 remains valid with a printed level-18 grant. Confirmed weapon Warriors contribute their free count (overridable via `free_warriors_from_sceptre`); replacing that grant removes free Warriors without excluding the modeled paid skill.

An explicit `summoned: false` excludes a group. Ascendancy minions additionally need explicit availability (`summoned: true`). Hound needs a confirmed ascendancy grant and level as well as an enabled pool checkbox; it uses common quality. Inclusion makes it available rather than requiring it in every proposal. Incomplete groups remain excluded without invalidating armies that omit them. Unknown total Spirit yields an unavailable search, while zero Spirit remains a known budget.

Reservation divides the base cost by `1 + applicable efficiency / 100` and rounds **per paid allocation** before multiplying counts. An allocation is one summon or one Wolf Pack, regardless of its actor count. Only undead-creating skills receive Bones of Ullr efficiency. Final journal reservation observations are not discounted again. At effective level 10, sourced base costs are **22 Warrior / 33 Sniper / 43 Frost Mage / 42 Arsonist / 33 Reaver / 0 Hound**. Wraith costs use species constants. The declared ceiling is 255 per species and one Hound.

### Reservation efficiency

`reservation_efficiency` accepts `passives: number[]` and `custom: object[]`. Omission leaves the existing Ullr-only model. The browser presets start unchecked and use stable GGG node IDs from GGG's `1.0.0 preview` tree export (`73854d1d`): **33240 Lord of Horrors / +12% minion skills** and **10315 Easy Going / +25% Companion skills**. **52971 The Soul Meridian** changed in Content Update 1.0.0 to `10% increased Reservation Efficiency of non-Minion Skills`, so it is retired from active presets and gives modeled minions **0%** (legacy saved inputs and share links referencing `52971` still load without error with a visible notice). Presets include only the stated efficiency effect. They do not prove allocation, prerequisites or the node's other effects. [Evidence and patch limits](../REFERENCES.md#content-update-100--passive-skill-tree-reservation-audit-checked-2026-12-11) record the official `1.0.0 preview` export and preview status alongside historical runtime observations and additive-bucket arithmetic in [scoped reservation efficiency inputs](../REFERENCES.md#scoped-reservation-efficiency-inputs).

Every custom row requires a stable unique `id`, readable `name`, finite signed `percent` and `scope`. Scopes are `minion` (all modeled Minion skills), `undead` (skills creating undead minions), `companion`, or `group` with a required catalog `group` ID. Fractions are preserved. Positive means increased efficiency and negative means reduced efficiency. Distinct sources may share a label and value. Names alone prove neither ownership nor conditions. These rows do not model more/less efficiency, reservation-cost multipliers, Mana Cost Efficiency, maximum Spirit, extra sockets or other source penalties.

Applicable percentages add once before dividing the base cost. For example, Lord of Horrors 12% plus Ullr 25% makes a 50-Spirit undead allocation cost **36**, so three paid summons cost **108**. Lord of Horrors plus Easy Going gives Wolf Pack 37% efficiency, so its 60-Spirit pack costs **44**, regardless of wolf count. Ullr does not affect Wolves. Hound's zero base cost and free Warriors remain zero. Presence never refunds Spirit or removes configured Muster credit. Invalid scopes/identities, totals at or below −100%, and non-finite or unrepresentable costs reject the input. Positive base costs that would round to zero are rejected rather than treated as free summons.

The shared `reservationEfficiency` resolver feeds fixed validation and prepared per-allocation costs, so count feasibility, optimistic bounds, reference maxima, worker and CLI use the same costs. Source order is canonical by identity for fractional addition and candidate identity. Reordering rows does not change costs or ranks. Value/scope changes refresh search contexts, while source-name edits refresh provenance. Current/Saved summaries show each source, expanded results and CLI show per-group efficiency/costs, and Copy includes applied sources plus each selected group's total when extras exist. Enabled zero-cost and inactive scopes receive explicit feedback.

Future equipment/passive adapters use this same input block without adding matching manual sources again. An explicit manual `passives` list replaces the imported preset selection, and a manual custom `id` replaces the same imported source identity. Adapters map known nodes into the preset list once and retain the existing manual Ullr-field precedence. Custom `node_id` is optional for other passives: duplicate node IDs reject, and known preset node IDs must use the named checkbox instead. A label is never a deduplication key. For sources without matching identities, adapters must expose explicit source selection rather than infer overlap or sum manual aggregates with their constituent equipment. No automatic importer is implemented here.

## Presence, ability and firing

Optional per-group `presence.present` and `presence.acting` are finite encounter fractions with **0 ≤ acting ≤ present ≤ 1**. Present means the selected minion exists, including idle time; acting means it is able to act. They are mean fractions per selected unit, not probabilities that any copy or type exists. Omitted present defaults to 1; omitted acting follows present. Omission is an explicit low-confidence, unmeasured assumption. No deaths, revival schedule, exposure or player survival are inferred.

`combat.uptime_basis` is `conditional` by default: firing uptime is conditional on ability, so the effective firing fraction is **acting × firing**. `encounter` declares firing measured/assumed across the whole encounter, including inability to act; the firing fraction is used directly and must not exceed acting. Aggregate measurements must explicitly choose `encounter`. At present 0.5 / acting 0.25, conditional firing 0.8 and encounter firing 0.2 produce the same output. Neither gets another presence multiplier. Target mitigation still uses the supported hit size; availability changes rates, not hit size. Presets retain the chosen basis and must satisfy the same constraints.

Full-count raw capacity uses the existing native pool, standard Storm Mage quality ES, Hound quality, Wolf Pack Loyalty and Meat Shield proxy. **Available capacity = sum(group raw capacity × present)**; `metrics.durability` and its reference/score use available capacity. `calculateArmyCapacity` exposes `{ raw, available }`, and decorated rows/CLI show both. This is not current HP, death probability or measured player protection. Fractional mean counts never alter selected integer counts, reservation, free units, maximum counts, composition or army code; missing minions do not refund Spirit.

Zero-present groups remain legal selected allocations and retain supports/reservation and full Muster type credit. [Configured reviving types retain credit while dead](../REFERENCES.md#muster), including at zero living presence. Zero-count or disabled groups supply no type credit. Present-but-idle and zero-present groups cannot fire or supply automatic Shock. Shock uptime remains a separate whole-encounter assumption without inferred presence correlation. No defensive utility acquires an invented numerical score.

A file can attach `presence.evidence: { source, patch, confidence, note }`, with nonempty strings and confidence `high`, `medium` or `low`. The normalized input and proposal retain this metadata without turning it into a journal observation. Editing fractions in the browser discards evidence for the previous value. Omitted evidence uses low-confidence declared-input provenance. Presence values and evidence returned with candidates are owned copies; replayed search rebuilds type scenarios and keys contributions by the complete calculator inputs.

## Regular minion search

`searchRegularMinions(snapshot, assumptions, policy?, onCandidate?, onProgress?)` enumerates absence/presence, legal support subsets up to each group's configured socket capacity (`2`–`5`, default `4`), and every affordable count. `evaluateMinionCandidate` validates a fixed `{ group, count, supports }[]` proposal and returns `{ candidate, reasons }`. Malformed allocations/policies throw errors; infeasible proposals return `candidate: null` with reasons.

Policies support `allowedGroups`, `allowedSupports`, `requiredGroups`, `allowedTypes`, `requiredTypes`, `fixedSupports` and `damageMultipliers`. Catalog names and aliases canonicalize before family, compatibility and model-exclusion checks. There is no implicit Mage requirement. Required types need one feasible enabled group of that type with a positive selected count, regardless of living presence, allowing either Spectre species or both. A granted Warrior group contains all its free Warriors when active; it may be absent.

Candidates contain full configuration identity, allocations, units, reviving types, raw metrics, Spirit use and assumption provenance. IDs include supports, counts, effective levels, quality, base reservation, free counts, damage multipliers, presence/acting fractions, firing basis, combat inputs, source commit and scoped efficiency. Returned arrays belong to their candidate. Per-unit cache keys serialize the **complete calculator argument tuple**, including every minion field and combat assumption.

Ranking factories also reuse validated group loadouts, contributions, reservation costs, Shock capability and raw maxima across scenarios and passes. Replay checks the content of combat/resource/support inputs and each group's calculator unit, maximum count, Companion status, reservation scope and allowed/fixed supports. The unit includes the resolved damage multiplier. Reference-dependent ordering, equivalence classes and Score maxima have separate keys. Caller mutation between replays remains supported, while candidates receive owned output values and current provenance. Bound composition data contains only group IDs and counts, without cached support arrays. This preparation cache changes neither the traversal nor public validation. Its [references gate](../REFERENCES.md#prepared-exact-search-loadouts) records the dependencies and ownership limits.

Comparison owns a structured clone of its prepared inputs before searching. Its synchronous scenario batches validate the complete shared cache context once per pass and each selected group's base content once per batch. Prepared storage separates that base from the checked scenario multiplier and allowed/fixed supports. An omitted multiplier remains distinct from explicit 1 because contextual support legality requires a supplied value. Every policy is still validated, and numerical-miss keys are unchanged. Batch entry points require inputs to stay fixed throughout the batch. Existing standalone and public exhaustive factory calls retain their per-scenario content checks, and later batches rebuild group lookups from current inputs. Progress callbacks cannot alter an active comparison through caller-owned catalog or override aliases. The next comparison reads those edits. The [batch references gate](../REFERENCES.md#shared-cache-context-per-comparison-pass) and [group-projection gate](../REFERENCES.md#group-projections-within-a-scenario-batch) record this ownership boundary and the finite-number safeguards.

Native actor/target tables and catalog data ship with the static site for every visitor. Computed search caches belong to one comparison and are discarded afterward. The [shared-precomputation experiment](#shared-precomputation-and-cache-contexts--2026-10-10) found no benefit from an additional generated support-list preload. Saved and custom inputs continue through exact live search.

Public regular/Muster enumerators stream **every feasible candidate** when given a callback, leaving their collected candidate array empty. Without a callback they collect the full domain. They never impose a shortlist or heuristic cap. Completion and model coverage are separate; a legal empty army can appear when no group/type is required.

## Wolf Pack

Wolf Pack is opt-in at common engraving level 8, using an Uncut Spirit Gem. Effective levels 1–6 supply 3 wolves, 7–12 supply 4, 13–18 supply 5 and 19–20 supply 6. Standard quality adds `floor(quality / 20)` wolves. A pack reserves 60 Spirit, receives one shared four-support setup and is non-Undead, so under Content Update 1.0.0 it cannot socket Muster and supplies no Undead reviving-type credit to Muster. Bones of Ullr does not discount this non-undead skill.

Allocation count means packs for this skill. Actor count drives damage, capacity and displayed headcount. One pack consumes the default single Companion slot. In Content Update 1.0.0 (`L736`), Infernal Hound is not a Companion, so Hound and Wolf Pack can coexist in a generated army (and opt-in Loyal Pack grants 3 Infernal Hounds total sharing one skill setup at 0 Spirit). Increased Companion limits from gear, supports or ascendancy passives are not modeled.

Basic melee attacks use the pinned 0.7 damage multiplier, 20% spread, 0.8s interval, 5% crit and 1.1 Life multiplier. The neutral `[0, 0]` default added attack Cold (with optional `added_attack_cold`) and melee uptime assumptions apply per wolf. Compatible basic melee supports and Loyalty are available. Standard quality changes pack size, without adding per-wolf speed or Life. Leap Slam, its displacement of basic swings, Pounce-generated wolves, player commands and alternate quality remain unmodeled. Results are partial gameplay estimates, not a verified lower bound. Evidence and uncertainty are in [REFERENCES.md](../REFERENCES.md#wolf-pack-companions).

## Rhoa Companion

Rhoa Companion is opt-in at common engraving level 14 (gem Rhoa Mount). It reserves a flat 100 Spirit at every level. Bones of Ullr does not discount it, while Easy Going and general minion efficiency do. It is a Beast Companion, so under Content Update 1.0.0 it cannot socket Muster and supplies no Muster type. It shares the default limit of one Companion with Wolf Pack, so a lineup holds one Wolf Pack or one Rhoa, never both. Infernal Hound coexists with either.

Only the **unmounted** automatic beak attack (`MinionMelee`) is scored, using the pinned 2.0 damage multiplier, 20% spread, 1.23s interval, 5% crit and 2.0 Life multiplier with the shared melee uptime. Standard quality is 1% more Life per point. Loyalty is 30% less Life. Both are MORE multipliers, and PoB rounds their product to two decimals before applying it, so quality 20 with Loyalty gives `round(Life × 0.84)`. Quality never changes damage. The 13 legal supports match Wolf Pack. Riding, its Bow or Spear requirement, mounted movement and Heavy Stun buildup are **unmodeled**, and a mounted Rhoa makes no beak attacks. Base tables are pre-1.0 (0.5.5). Evidence and uncertainty are in [REFERENCES.md](../REFERENCES.md#rhoa-companion-unmounted-automatic-attacks-checked-2026-12-10).

## Vaal Guard and Gargantuan Wasp Spectres

Both are opt-in Bind Spectre species at common engraving level 7, using the shared Spectre effective level and Bind Spectre quality. They reserve the pinned 0.5.5 `spectreReservation` constants (**50** Vaal Guard, **84** Gargantuan Wasp), labeled pre-1.0 because 1.0.0 lowers Spectre Spirit by up to 35% without a per-species table. Bones of Ullr applies, and Custom base Spirit replaces the catalog cost.

GGG's 1.0.0 fix (L851–L853) targets Spectre spells and flat added attack damage. Base attack hits therefore keep the pinned Spectre path: `floor(monster_damage[actor]) × damage`, floored ±20% endpoints, then MORE `round(ally_damage / monster_damage × 1.25, 2)` ([CalcActiveSkill](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcActiveSkill.lua#L983-L988), [CalcPerform](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcPerform.lua#L1093)). This is a modeling assumption. Flat added attack Cold is not applied to these two Spectres.

- **Vaal Guard** (`VaalGuardMortarLiving`) scores **Explosive Grenade** only: base multiplier 4.4, 20% Physical converted to Fire, 5% crit, 18-unit (1.8 m) area radius, and one grenade per 2-second cooldown on the ranged uptime. Basic attacks between grenades, Oil Grenade (25% slow, 10% Exposure) and on-death grenades are unscored. At gem 20 (actor 40) a grenade hits for 896.5–1344.8 before supports.
- **Gargantuan Wasp** (`TwilightOrderPlagueBringer`) scores its unexported combo attack as **one full hit every 1.755 s** with damage multiplier 2, 5% crit and Life multiplier 2 on the melee uptime. At gem 20 a hit is 407.52–611.28. Dash and 125% Physical Attack Damage Leech are unscored.

Both accept Muster and supply the shared `spectre` Undead reviving type. They are not Undead monsters, so Muster eligibility rests on the Summon Spectre Undead skill type (medium confidence, [gate](../REFERENCES.md#content-update-100--most-used-spectres-gate-checked-2026-12-11)). Vaal Guard takes the attack, minion and area supports but not Heavy Swing. Its grenade carries the `Projectile` and `ProjectileNumber` skill types, so the game allows Multishot II and Pierce I. The calculator excludes both by model convention: the grenade is bound by its 2-second cooldown, so Multishot's 20% attack-speed penalty and extra-grenade overlap need a cooldown-aware model, and Pierce on a bouncing area grenade is unverified. Gargantuan Wasp takes the melee attack and minion supports, including Heavy Swing.

## Target and progression assumptions

The default target is a **generic campaign boss assumption**, with fixed 30% effective Cold, Fire and Lightning resistance. It is not a verified named enemy. `target` accepts `level` (integer 1–85), nonnegative `armour`, `cold_resistance`, `fire_resistance`, `lightning_resistance` (−100% to 100%), and positive `freeze_threshold`. Zero armour/resistance is explicit, and negative resistance increases the corresponding damage. These inputs are assumptions with source/patch/confidence metadata. Missing direct-calculator defenses mean explicitly unmitigated output, not verified zero monster defenses.

Blank Enemy level estimates progression from the midpoint of the common engraving level's character-level requirement band: gem 7 corresponds to levels 22–25, yielding enemy level 24; gem 10 corresponds to 36–40, yielding 38. Character level, Spirit and minion actor level do not enter this estimate. Delayed gem upgrades can invalidate the proxy. The requirement bands extend through engraving 20. Engraving 19 yields midpoint 87, outside the supported enemy tables (1–85), and engraving 20 has no next natural engraving band. In either case, blank Enemy level uses an explicitly assumed **level 80**, with armour **4803** and generic Unique Freeze threshold **1281810**. Results and evidence distinguish this default from inferred progression. Supplying Enemy level or individual defenses overrides those defaults. The requirement-band estimate is never clamped to 85. Effective combat coverage through 20 remains available regardless of whether progression can be inferred. A sensitivity preset changing only Spectre level does not change the shared target or skill unlocks.

Pinned [Misc.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Misc.lua) supplies level-based armour and Poise. The assumed boss threshold is **base Poise × 6** (PoB's Unique modifier), excluding PoB's Map Boss ×3.13 and named-boss multipliers. Pack targets are modeled as **Normal** monsters and use **base Poise** with no rarity multiplier. Datamined pre-1.0 rarity stats give Magic ×1.26 and Rare ×2.25, which this model leaves unmodeled. Level 38 gives armour **364**, boss threshold **12558** and pack threshold **2093**; those are model defaults, not a measured calibration. A supplied Freeze threshold replaces both. The fixed elemental default follows PoB's [standard-boss configuration](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/ConfigOptions.lua).

Armour reduction is `min(75%, armour / (armour + 10 × Physical hit))`. Following pinned [CalcOffence.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcOffence.lua), each critical/noncritical pass uses its own Physical mean. [CalcDefence.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcDefence.lua) supplies the formula; [Modules/Data.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/Data.lua) supplies ratio 10 and the monster reduction cap. Quality, supported damage and Muster scale hit size **before armour**; speed, counts and coverage scale hit rates/totals afterward. Counts remain additive, preserving the existing exact reference and pruning proofs. Shock is a damage-taken multiplier after defenses and applies once.

`calculateArmyHits` exposes typed Physical/Cold/Fire/Lightning min/max endpoints before defenses and Shock, mitigated endpoints, separate critical/noncritical rates, pack coverage and native Freeze buildup factors. `calculateArmyMetrics` derives DPS and Freeze from these same components. Final top-ten rows also expose `hitComponents` and `rawDamage`; the page and CLI show single-target output before defenses and Shock alongside ranked DPS. Raw hit data supplies the ailment basis for later Shock work without reconstructing hits from DPS. Fractional support endpoints retain the existing rounding approximation; full per-type game rounding remains outside this bounded snapshot.

Legacy `combat.enemy_cold_resistance` retains its effective percentage and affects **DPS and Freeze**. A Cold-only file explicitly assumes zero/unmitigated missing Fire, Lightning and armour, with legacy calibration retained when supplied. Supplying a target level or defense opts into the generic defaults for its missing fields, while preserving any legacy Cold/threshold values until replaced. Blank target fields and Freeze-threshold edits alone preserve legacy defenses. Undefined optional caller inputs behave like omitted inputs. Original files and target values are validated before sensitivity cases apply. All resolved defenses, level and threshold participate in calculator cache/configuration identity. Pack output explicitly assumes homogeneous target defenses; a named boss is never treated as a pack fixture.

## Damage math

The bounded calculator reproduces the automatic attacks from [PoB2 snapshot 2450f2fc](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src), checked against PoE2DB. Minion actor level is twice effective gem level in that snapshot, covering actors 2–40 for effective levels 1–20. The [level-20 references gate](../REFERENCES.md#effective-gem-levels-through-20) records the source tables, rounding checks and remaining live-game uncertainty. At effective level 20, ally damage is 204.04 and ally Life is 2490. Base reservation is 20 Warrior / 30 Sniper / 39 Frost Mage / 39 Arsonist / 30 Reaver / 39 Storm Mage / 48 Brute / 20 Cleric / 0 Hound, with Wraith species constants unchanged. This extends the existing pool without claiming every campaign summon is modeled.

```text
E = 3.885209 × base_effectiveness
    × (1 + incremental_effectiveness × (actor_level − 1))
    × (1 + damage_growth)^(actor_level − 1)
average_base_hit = (round(E × min_coefficient) + round(E × max_coefficient)) / 2
```

| Automatic component | Base | Incremental | Growth | Min / max | Firing interval |
| --- | ---: | ---: | ---: | --- | ---: |
| Mage projectile | 1.05 | 0.25 | 0.0345 | 0.8 / 1.2 | 1.25 s |
| Mage explosion | 0.85 | 0.25 | 0.0345 | 0.8 / 1.2 | Triggered |
| Frost Wraith explosion | 2.8 | 0.10 | 0.0175 | 0.8 / 1.2 | **1.5 s** |
| Storm Mage base Arc | 1.2 | 0.25 | 0.038 | 0.1 / 1.9 | 1.25 s |
| Lightning Wraith spell | 5.0 | 0.10 | 0.0175 | 0.5 / 1.5 | 1.5 s |

For Mage level 7 / actor 14, rounded average base hits are **27 and 21.5**. Before quality, the boss-profile projectile gives `27 / 1.25 × 1.25 × 1.25 × 1.15 = 38.8125 DPS`; one explosion raises that to **69.71875**. Recorded 20% standard quality multiplies both components by `1.2`, producing **83.6625 single-target DPS per Mage**. The same multiplier applies to the supported Cold hits used for Freeze pressure, before their native 2× buildup bonus. Crits have a modeled +100% damage bonus from the monster and player-minion intrinsic constants. [Skill data](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/minion.lua), [effectiveness formula](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcTools.lua#L178).

Pre-1.0 PoB2 applied the Spectre correction `round(ally_damage[level] / monster_damage[level] × 1.25, 2)`, which gives `round(35.42 / 29.93 × 1.25, 2) = 1.48` at actor 16. Content Update 1.0.0 removes the base Physical Attack scaling from Spectre spells. The calculator therefore uses a **derived 1.0 estimate**: Wraith spell hits keep only the `1.25` modifier, matching GGG's stated reductions of about 25% at gem level 10 and 55% at gem level 20. This is a modeling assumption, not datamined 1.0.0 data ([derivation](../REFERENCES.md#content-update-100--bind-spectre-spell-damage-derivation-checked-2026-12-10)). At actor 16, Frost/Lightning Wraith average hits are **43.75 / 79.375**. Matching Attunement, Controlled Destruction, and Rapid Casting give **54.51 / 98.89 DPS each**. The generic monster attack-damage multiplier is not applied again to these spells. Spectre Spirit costs stay at pre-1.0 species constants. [Spectre correction](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcActiveSkill.lua#L984-L985), [constants](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Misc.lua).

Frost Wraith's launcher deals no direct damage and has a **1.5-second firing interval**. The explosion's 1-second trigger entry is not another independent attack. Its area hit counts once per nearby enemy. Lightning Wraith's pack estimate counts distinct hits within its listed ten-chain budget, up to eleven enemies; repeated hits on the same enemy are excluded. Nova is not credited, and movement can reduce practical firing uptime. [Frost Wraith skills](https://poe2db.tw/us/Frost_Wraith), [Lightning Wraith skills](https://poe2db.tw/us/Lightning_Wraith).

Warrior/Arsonist attacks use the ally damage table, a 0.7 multiplier, floored ±30% damage endpoints, and `[0, 0]` added attack Cold by default (optional `added_attack_cold` can model flat Cold gear modifiers). Warrior level 7 gives `20 × 1.05 × 0.65 × 0.5 = 6.825 DPS` with Meat Shield and the melee-uptime assumption. Arsonists convert 70% Physical to Fire; Fire Attunement and Elemental Armament apply to elemental attack portions. Ignites and hidden ground damage are excluded.

Reaver and Hound ordinary attacks use native damage multipliers **0.46 / 1.25**, attack intervals **0.83 / 0.75 seconds**, and 5% crit chance. Warriors, Reavers, Brutes, Hound and wolves share the `warrior_attack_uptime` assumption (default 50%); melee pack DPS equals single-target DPS. Reaver’s second weapon type does not add a second hit in the pinned basic-attack calculation. Reaver Enrage/Rage and its quality bonus are excluded under the no-command rule. Hound’s nearby burning/ignite aura can materially affect real damage but remains outside these hit metrics. [Native profiles](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Minions.lua#L327), [attack construction](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcActiveSkill.lua#L984).

At effective level 10 / actor 20, ally damage is 50.39 and ally Life is 886. Reaver Physical endpoints are `floor(floor(50.39) × 0.46 × 0.7) = 16` and `floor(50 × 0.46 × 1.3) = 29`; their mean is 22.5. With the default `[0, 0]` added Cold and expected crit multiplier 1.05, unsupported DPS is `22.5 × 1.05 / 0.83 × 0.5 = 14.231928`; Cold pressure is **0** without Cold supports or explicit `added_attack_cold`. Hound endpoints are 43–81 Physical (mean 62), yielding **43.4 DPS / 0 Cold pressure**. Native base Life is **620 Reaver / 779 Hound**, floored before modifiers. [Base Life](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcPerform.lua#L1060).

Reaver base Spirit at levels 1–10 is `[90, 65, 50, 41, 37, 37, 35, 35, 35, 33]`; recorded undead efficiency gives `round(33 / 1.22) = 27` at level 10. Hound has no flat Spirit cost, is not a Companion in Content Update 1.0.0 (`L736`, so it rejects Loyalty and coexists with Wolf Pack), and supports opt-in `loyal_pack` (`L737`) for 3 Infernal Hounds total sharing one skill setup at 0 Spirit. Its standard quality grants 1% more Life per point. Final Hound Life is `max(1, round(base Life × (1 + quality / 100)))`: quality 20 gives 935, and adding Meat Shield gives `935 / 0.65 = 1438.461538` durability potential per Hound. Quality does not increase ordinary hit DPS. [Reaver reservation](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/act_int.lua#L18543), [Hound cost, limit and quality](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/other.lua#L17865), [Life rounding](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcDefence.lua#L95).

The calculator reads every support name, applies its supported damage/speed/crit effects, and rejects unknown gems instead of silently treating them as neutral. Utility-only supports are recognized with no direct hit multiplier. Priority order does not alter mechanics. This remains a bounded snapshot for the listed minions and gems, including one Attunement per skill.

Skeletal Sniper uses only its **ordinary bow attack**, with native damage multiplier **1.15**, 30% damage spread, **1.5-second** attack interval and 5% crit chance. It shares ranged firing uptime. At effective level 10, Physical endpoints are **40–74**, with `[0, 0]` default added attack Cold. Unsupported, unmitigated DPS is `57 × 1.05 / 1.5 = 39.9`, or **47.88** at quality 20. Quality adds 1% more damage per point to both the Physical and any explicit added Cold portions, without changing Spirit or Life. Native Life is `floor(886 × 0.55) = 487`. Base reservation is **33** at level 10, or **27** with 22% undead efficiency. Ordinary arrows hit one target, or at most three distinct primaries with Multishot II, without area or shotgun credit. Optional aligned Pierce follows the contract below. Gas Arrow, its poison cloud and explosions are excluded. [Sniper references and uncertainty](../REFERENCES.md#skeletal-sniper-ordinary-attacks) record the imported data and explicit assumptions. Commands are tracked separately in **poe2-hj8**.

Skeletal Storm Mage unlocks at engraving 11 and scores **base Arc only**. At effective level 11 / actor 22, its rounded Lightning endpoints are **6–121**, 9% crit and 1.25-second base cast time give **55.372 unmitigated boss DPS** before supports and Shock. Standard quality adds no hit damage or cast speed. Base pool is `floor(1007 × 0.53) = 533`. Native 15% ES conversion gives **453 Life + 80 ES**. Quality 20 adds `round(453 × 0.2) = 91 ES`, for **624 combined capacity** before Meat Shield and presence. At level 20, endpoints are **21–408**, boss DPS **187.044**, capacity **1319 at quality 0 / 1543 at quality 20**, and base Spirit **39**. No Spectre spell correction or actor weapon-damage multiplier applies.

Arc chains twice to at most three distinct targets, never back onto one boss. Its sourced **3.5m chain jump distance** covers a pack disk with diameter at most 3.5m. Wider or unspecified layouts use the declared primary/all coverage bound, including explicit primary-only overrides in ideal formation. This is a sensitivity policy rather than measured chain delivery. Multishot, Pierce and Magnified Area are excluded from this bounded hit profile. Cold Attunement can supply Cold-hit Freeze. **Shocked-target pulses, alternate cast-speed quality and Death Storm remain unmodeled**, with a visible warning whenever Storm Mage is eligible and allowed, even if it does not fit or reach the top ten. Results, affected copied lineups and CLI share the warning text. Native Lightning Wraith or Storm Mage hits can enable the existing whole-encounter Shock assumption if able to fire (under Content Update 1.0.0, Brutality I halves Elemental damage rather than zeroing it and no longer blocks native Lightning Shock). Native chance modifiers do not establish uptime. See the [Storm Mage references gate](../REFERENCES.md#skeletal-storm-mage-base-arc).

Skeletal Brute unlocks at engraving 13 and is a **partial automatic gameplay profile: basic attacks only**. Native damage multiplier **2**, 30% spread, **1.75-second** interval and 5% crit produce Physical endpoints **112–208** at effective level 13. With default `[0, 0]` added Cold and continuous firing, unmitigated boss DPS is `160 × 1.05 / 1.75 = 96`, or **48** at the default 50% melee uptime. Pack basic DPS equals boss DPS. Native Life is `floor(1272 × 1.2) = 1526`, and base Spirit is **51**. At level 20, endpoints are **285–530**, continuous-firing DPS **244.5**, Life **2988** and Spirit **48**. Per-unit Ullr rounding, Meat Shield, availability and configured-type Muster reuse the shared rules. Standard quality affects Stun buildup, so it changes none of the scored damage, Freeze or Life metrics. Alternate Life quality is excluded.

**Bonebreaker initial strikes/shockwaves, Stun/control and Shattering Roar remain unmodeled**, with visible omissions in the pool, affected results, Copy and CLI. Bonebreaker is separate automatic conditional gameplay, not the command. Its cooldown does not establish AI cadence or priming frequency, and adding its strike/shockwave at every basic swing would invent damage. Omissions can undervalue Brutes, while continuous basic swings omit actions displaced by Bonebreaker. Basic DPS is neither full output nor a verified lower bound. [Brute references](../REFERENCES.md#skeletal-brute-basic-attacks) record official changes, pinned values and unresolved runtime conditions. Commands remain in **poe2-hj8**.

Skeletal Cleric unlocks at engraving 13 and is a **capacity and Muster-type profile**. Its actor lists only Heal Buff, skeleton resurrection and an idle skill, so it has **no modeled hits, no Freeze pressure and no Shock**. Native capacity reuses the Storm Mage pool arithmetic at zero quality. Base pool is `floor(allyLife × 0.53)`, split into `round(85%)` Life and `round(15%)` ES. That gives **674** at level 13, **1011** at level 17 and **1319** at level 20 before Meat Shield and presence. Base Spirit is **21** at level 13 and **20** at level 20, with Undead Ullr scope. A selected Cleric is a distinct configured Undead reviving type, so it adds 7% Muster damage to every supported Undead minion, including while dead. Only Meat Shield I, Elemental Army, Last Gasp, Rapid Casting I, Magnified Area I and Muster are legal. Meat Shield is the only one with a scored Cleric effect. Standard quality (revived-skeleton immunity) has no scored effect.

**Healing, skeleton resurrection, alternate quality and the Abyssal Lich Cleric buff remain unmodeled**, with visible omissions in the pool, results, Copy and CLI. No healing uptime, revival availability or survival multiplier is applied to other minions. Rankings therefore undervalue Cleric's main purpose. [Cleric references](../REFERENCES.md#skeletal-cleric-native-capacity-and-muster-type-checked-2026-12-10) record the pinned data, the 1.0.0 Undead type and the unresolved runtime behavior.

### Poison damage over time

Poison is groundwork. No modeled minion has a sourced Poison chance, so every current ranking is unchanged. A catalog skill can declare `poison` with a sourced chance, optional duration and magnitude. Each hit pass then applies `rate × chance` Poisons per second, each lasting **4 seconds** (Content Update 1.0.0) and dealing **20%** per second of the pre-mitigation Physical + Chaos hit, weighted by crit. Elemental damage never scales Poison. Armour never reduces it. Enemy Chaos resistance (default 0%) and assumed Shock do.

Expected stacks are `applications × duration`. A target holds **one** Poison by default, and every modeled minion shares that cap, so single-target Poison is `uncapped × min(1, 1 / stacks)`. For example, 1, 3 and 5 level-7 Warriors at 20% chance and full melee uptime apply 0.8, 2.4 and 4 stacks on one target. Their boss Poison is 3.36, 4.2 and 4.2, never 5 × 3.36. Pack Poison allows `pack_targets` Poisons spread evenly, so `uncapped × min(1, pack_targets / stacks)`. Faster attacks raise Poison only below the cap. The shared cap, the even spread and the rate-weighted mix of sources are modeling assumptions. See [the Poison references](../REFERENCES.md#poison).

Exact search stays exact. Each loadout's own capped Poison is at least its share of any army, so linear bounds remain admissible. Leaves combine uncapped Poison loads before applying the cap, and the reference pass keeps every loadout of a Poison group. Attribution splits the capped total by each minion's uncapped share. Results, Copy and CLI show a Poison line and component Poison chance only when Poison DPS is positive.

### Searchable support audit

Support effects are checked against the catalog's pinned PoB commit, rather than the current development branch:

| Supports | Scored effect / retained limit |
|---|---|
| Cold / Fire / Lightning Attunement | Gain 25% of base damage as the chosen element; halve the other two elements. One Attunement remains a calculator restriction. |
| Rapid Casting I | 15% increased cast speed in the model's otherwise unscaled speed bucket. |
| Controlled Destruction | 30% more Spell hit damage (1.0.0 L1181, previously 25%) replaces native expected critical-hit damage. |
| Multishot II | Two extra projectiles, 25% less damage and 20% less speed; unique-target overlap remains capped by the existing model. |
| Elemental Armament II | 25% more elemental attack damage; Physical is unchanged. |
| Heavy Swing | 35% more Melee Physical damage and 10% less Attack Speed. Only Warrior, Reaver, Brute, Hound, Wolf Pack, Rhoa Companion and Gargantuan Wasp melee attacks qualify; speed also reduces their Cold-hit Freeze pressure. |
| Heft | 30% more maximum Physical hit damage, before averaging endpoints. Legal on all modeled damage skills; pure elemental hits receive no bonus. |
| Brutality I | Gain 25% of Damage as Extra Physical Damage and deal 50% less Elemental damage (1.0.0 L1166, replacing pre-1.0 elemental removal). Halved Cold still builds Freeze, and a Brutality-supported Lightning Wraith or Storm Mage still enables native Lightning Shock. |
| Rage I | Tier 1 melee support granting 3 Rage per melee hit to the supported minion (up to 30 Rage, 1% more Attack Damage per Rage from `PlayerMinionIntrinsicStats.dat`). Scored at sustained-combat steady state (×1.30 more Attack Damage across all damage types of melee attack hits, including Cold Freeze buildup and Poison base damage) on the same 7 melee attack minions as Heavy Swing. Reaching 30 Rage takes 10 melee hits (7.5–17.6 s base) and decays at 5/s after 4 s without gaining Rage or taking damage, so short boss openers and minion deaths earn less. First-Freeze timing also uses the 30-Rage steady state, as if Rage carried over from earlier fights. Skeletal Reaver's intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored. |
| Meat Shield I | 35% less damage dealt and taken; durability divides the native pool by 0.65. |
| Loyalty | Companion (Wolf Pack or Rhoa Companion) has 30% less maximum Life; player hit redirection stays unscored. |
| Muster | 7% more damage per distinct summoned **Undead** reviving minion type (1.0.0 L850/L1256), supporting Undead minions only (excludes Infernal Hound, Wolf Pack and Rhoa Companion). Cold-hit Freeze pressure scales with damage; durability is unchanged. |
| Deep Freeze / Elemental Army / Last Gasp | Freeze duration / elemental resistance / delayed death remain unscored utility. |
| Pierce I | One additional aligned Mage or Sniper direct target per projectile, at 20% less damage before mitigation. Alignment is an explicit assumption. No extra explosions or Arsonist direct hits. |
| Magnified Area I | 35% increased area, converted to rounded radius. Changes expected pack coverage for known radii. Unknown Frost Wraith radius grants no benefit. |
| Maim | Enemy slow remains unscored utility. |

The corresponding primary records are [Intelligence supports](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_int.lua), [Strength supports](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_str.lua), and [Dexterity supports](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_dex.lua). None of the searchable ordinary supports changes the attack/spell/projectile compatibility categories used by this catalog; Last Gasp adds Duration without changing those categories. Final support configurations still enforce catalog compatibility, actual gem families and the separate Attunement restriction. Loyalty applies to Companion skills (Wolf Pack and Rhoa Companion) and models its 30% less maximum Life penalty. Infernal Hound is not a Companion in 1.0.0 (`L736`) and rejects Loyalty, and player hit redirection remains unscored. Utility effects are not zero-valued game effects simply because these numerical metrics omit them.

The pinned [gem records](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Gems.lua) place Heavy Swing at tier 4, Heft at tier 5 and Brutality I at tier 1. Tiers are source metadata; inventory and attribute gates remain outside planning. Their families are `HeavySwing`, `Heft` and `Brutality`. Heft and Brutality require a damage skill rather than a melee attack, so elemental casters can legally link them even though Heft is neutral on pure elemental hits and 1.0.0 Brutality I gains 25% of base damage as Extra Physical while halving Elemental damage.

[CalcOffence](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcOffence.lua#L141) converts and gains base damage before applying type-specific modifiers. Physical modifiers affect remaining Physical damage; they do not amplify Arsonist's converted Fire or Attunement-gained elements. At level 10, Arsonist's base 24–45 becomes 7.2–13.5 Physical and 16.8–31.5 Fire. Heft makes remaining Physical average `(7.2 + 13.5 × 1.3) / 2 = 12.375`; the Fire average stays 24.15. Attunements and 1.0.0 Brutality I gain-as-extra use the original 34.5 total base damage (with default `[0, 0]` added attack Cold, plus any explicit `added_attack_cold`); Brutality I then halves Elemental damage rather than removing it. The snapshot retains average-hit support arithmetic; per-type final integer rounding and a general conversion engine remain outside this model.

## Reach and action timing metadata

Each catalog skill has a version-one `delivery` record identifying its actor, automatic skill, action type, hit components and numeric fields. Field names define units. Each value carries sourced/measured/assumed/unknown provenance, confidence, a note and a source-file reference with optional line numbers. Commit and patch come from `planning_catalog.source`. Unknown values use `null`, never zero. These records describe mechanics separately from character observations and saved planning inputs.

| Group | Modeled base interval | Raw actor `attackRange` | Base impact radius |
|---|---:|---:|---:|
| Warrior | 1 s | 12 units | Unknown / no modeled area hit |
| Sniper | 1.5 s | 80 units | Unknown / no modeled area hit |
| Reaver | 0.83 s | 14 units | Unknown / no modeled area hit |
| Brute basic attacks | 1.75 s | 16 units | Unknown / Bonebreaker unmodeled |
| Cleric (no modeled hits) | 1 s Heal Buff cast, unscored | 80 units | Unknown / healing and revival unmodeled |
| Hound | 0.75 s | 10 units | Unknown / no modeled area hit |
| Wolf Pack basics, per wolf | 0.8 s | 12 units | Unknown / Leap Slam unmodeled |
| Rhoa Companion, unmounted | 1.23 s | 16 units | Unknown / riding unmodeled |
| Frost Mage | 1.25 s | 80 units | 8 units / 0.8 m |
| Storm Mage base Arc | 1.25 s | 80 units | Unknown / pulses unmodeled |
| Arsonist | 1 s | 80 units | 16 units / 1.6 m |
| Frost Wraith | 1.5 s, assumed | 6 units | Unknown |
| Lightning Wraith | 1.5 s | 6 units | Unknown |
| Vaal Guard Explosive Grenade | 2 s cooldown, assumed | 10 units | 18 units / 1.8 m |
| Gargantuan Wasp combo as one hit | 1.755 s, assumed | 12 units | Unknown |

The actor's `attackRange` becomes weapon data in [CalcActiveSkill](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcActiveSkill.lua#L984-L1018). It does not establish spell reach or AI acquisition distance. Effective firing, acquisition and melee reach remain explicitly unknown. PoB applies a contact margin to strike range, and Warriors/Reavers/Brutes use a conditional step, so raw melee range is not a measured target-center engagement distance. Wraith actor range 6 must not be presented as a 0.6 m spell limit. [Actor records](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Minions.lua#L205-L449), [Wraith records](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Spectres.lua#L5273-L5357).

Frost Wraith's launch skill is listed by its actor but absent from the exported skill tables. Its modeled 1.5-second cycle comes from actor `attackTime` and stays an assumption. The triggered explosion's 1-second `castTime` does not establish launch cadence. Lightning Wraith's automatic spell has `castTime = 1.5`. Its ten chains do not establish chain jump distance. Frost Mage's 180 ms projectile lifetime override does not establish flight distance without speed and behavior. Arsonist has a 2,000 ms base detonation time and an on-hit explosion, so its fuse does not establish a guaranteed hit delay. [Automatic skill records](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/minion.lua#L508-L815), [Wraith spell records](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/spectre.lua#L6764-L6856).

`minionActionTiming` shares base intervals and supported-speed arithmetic between the hit calculator and displayed action rates. Rates describe each minion while acting, before presence/firing uptime. Frost Mage projectile and explosion share one cast schedule, with separate damage components. Rates do not estimate first-hit windup, travel, retargeting or staggered army timing. Catalog validation rejects an interval that differs from the calculator's baseline.

Browser **Inputs & model coverage → Reach & action timing** and CLI output show every modeled group with evidence. Each proposal's expanded evidence and copied summary show its supported action rate. Sourced impact radii determine limited pack coverage. Actor range, firing distance, AI and travel metadata grant no damage or uptime bonus. Bead `poe2-k2s.13` owns finite-window responsiveness diagnostics.

## Equal-DPS responsiveness diagnostic

From `web/`, run `node minion-responsiveness.mjs` for a JSON report containing every input, result and timing convention. This is **theoretical calibration**, isolated from the website and production optimizer. It adds no speed/range preference, score or support-selection rule. The [references gate](../REFERENCES.md#equal-dps-responsiveness-diagnostics) separates pinned cadence from unsupported live timing.

The synthetic comparison uses **100 post-defense sustained DPS** throughout: one fast actor deals 50 every 0.5 seconds, one slow actor deals 100 every second, and two slow actors each deal 50 every second. These are normalized mathematical profiles, not legal builds or observed minions. All have identical target defenses already absorbed into hit damage, full presence/firing availability, constant buffs and single-target coverage. No second armour, speed or uptime factor is applied.

| Declared scenario | Faster actor | Slower actor | Interpretation |
| --- | --- | --- | --- |
| 0.75s window, first hit after one cycle | 50 damage, first hit 0.5s | 0 damage | Faster wins only under this opening convention |
| 0.75s window, both start immediately | 100 damage | 100 damage | Same finite-window damage |
| 0.25s window, both start immediately | 50 damage | 100 damage | Larger opening hit wins |
| 2s, repeated 30-Life targets, 0.1s retarget | 4 kills, 120 useful, 80 wasted | 2 kills, 60 useful, 140 wasted | Faster wastes less despite identical 200 emitted damage |
| 80-Life target, immediate opening | First kill at 0.5s | First kill at 0s | Burst can kill sooner at equal sustained DPS |
| 100s, 1,000,000 Life, immediate opening | 10,000 damage | 10,000 damage | Both recover the same sustained rate |

Two slow actors synchronized at time zero keep the 100-damage opening burst and select the same enemy. Stagger them by 0.5s and their army hit schedule matches the one fast actor. Neither count nor average action speed establishes actual in-game staggering. The compound-action example emits 30 damage immediately and 70 after 0.25s on one shared action clock. With 20-Life targets, the first component kills and the delayed component stays assigned to the dead target. It cannot acquire a new enemy on its own. This single-target convention does not claim how a real area explosion interacts with surrounding enemies.

The projection uses `[0, windowSeconds)`: an arrival exactly at the endpoint is excluded. First action times and arrival offsets are separate explicit inputs. At equal timestamps, all starts select their target before any hit resolves. Every component retains its action's target. Following a kill, the next identical target becomes selectable after the declared retarget delay. Fixed clocks continue during this delay and skip starts without a selectable target. These are **assumed scheduling/targeting conventions**, not AI observations or deductions from mean uptime. Different delays and phases can change the result.

`deliveredDamage` is emitted component damage before Life caps, including arrivals assigned to an already dead target. `usefulDamage` is capped by the assigned target's remaining Life. `wastedDamage` is the difference. Skipped actions emit nothing and are counted separately. `firstHitSeconds` means the first **positive-damage** component arrival, excluding zero-damage arrivals by diagnostic convention. It and `firstKillSeconds` are null when no qualifying event occurs inside the window. Compensated per-target Life subtraction limits accumulation drift without a kill tolerance or game-damage rounding. Damage totals retain ordinary floating-point precision. Unknown Life leaves useful/wasted damage, kills and kill time unavailable. Unknown first action or arrival timing makes the temporal projection unavailable, while sustained DPS remains available. Invalid values and more than 100,000 in-window scheduled events (starts and arrivals) are rejected by this diagnostic only. Arrivals outside the window do not consume this limit. Production search has no such cap.

The separate sourced example uses **one level-10 Frost Mage, quality 0, no supports, 30% elemental resistance, 364 armour, zero Shock and one target**. Its imported nominal cycle is 1.25s. The shared evaluator gives mean post-defense projectile damage `45 × 1.11 × 0.7 = 34.965` and explosion damage `36 × 1.23 × 0.7 = 30.996`, or **52.7688 sustained DPS**. Both components share one cast schedule. Simultaneous time-zero arrivals in the report are hypothetical, not imported data. Critical/noncritical mitigation is reused before converting rates to component means. A mean-hit trace does **not** compute expected stochastic kill time or overkill, since damage rolls and crit outcomes are nonlinear at Life thresholds.

**Recommendation:** do not add a universal action-speed bonus or tie-break. Speed can improve weak-target efficiency and delayed openings, but burst and army phases can reverse or remove that advantage. A future preference needs applicable encounter observations from `poe2-k2s.19`, representative Life/arrival/retarget distributions and separate integration with exact search bounds. These examples establish conditional arithmetic only. Movement, range benefits, survival, area overlap, ailments and realistic AI remain outside the diagnostic.

## Pack coverage

**Advanced assumptions → Pack coverage** and CLI `combat` inputs share the following contract. `pack_targets` is encounter size, not the number hit by every component. The default `pack_formation: ideal` retains the previous full area coverage assumption. It is an optimistic case, not measured typical clearing. `compact` and `spread` place other targets uniformly in a disk of radius **1 m** or **3 m** around impact. Positive `pack_radius_metres` overrides either preset, including ideal. These distances are declared sensitivity inputs, not player measurements or conclusions from qualitative range reports.

For a known impact radius `r`, disk radius `R`, encounter size `N` and distinct primary projectile targets `P`, expected area targets are:

```text
P + (N - P) × min(1, (r / R)²)
```

`P` is one, or at most three with Multishot II. The contract assumes those primary targets are reached, then applies the representative footprint to remaining enemies. This is a small expected-target model, not coordinates, independent explosion centers or a spatial simulation. Each enemy receives each component at most once, with no repeated explosion overlap. Direct Mage projectiles remain separate from their blast. Melee covers one enemy. With three compact targets, a Mage blast covers **2.28** expected enemies at 0.8 m or **2.62** at 0.9 m with Magnified Area. A single Arsonist blast covers all three in the compact case at 1.6 m. Spread and custom radii expose different coverage opportunities without changing boss damage, capacity, action cadence or engagement uptime.

Frost Wraith radius and Lightning Wraith chain distance remain unknown. Storm Mage has a sourced 3.5m chain distance, but wider pack disks do not establish a chain path. The same declared bound applies to those wider layouts, capped at three distinct Storm Mage targets. `unknown_pack_coverage: primary` assumes only the first enemy is reached, while `all` assumes all encounter enemies are within reach, capped at **11** for Lightning's first hit and ten chains. Omission uses all in ideal coverage and primary in limited formations. These are explicit sensitivity bounds, not inferred distances. Magnified Area grants no benefit to an unknown radius, and a blast radius never establishes chain jump distance. Changing raw actor/firing-range metadata has no scoring effect. Existing presence, acting and firing inputs model engagement. Whole-encounter firing already includes it and receives no further penalty from coverage.

[Magnified Area I](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_int.lua#L6691-L6728) grants **35% increased area**, not 35% radius. The pinned [radius calculation](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcOffence.lua#L237-L246) floors `100 × sqrt(area multiplier)`, then floors base radius times that percentage. This makes Mage radius **9 units / 0.9 m** and Arsonist **18 units / 1.8 m**. Catalog validation binds base radii to the pinned calculator snapshot, and generated units consume the delivery records.

[Pierce I](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_dex.lua#L3648-L3688) grants one additional pierce and **20% less projectile damage after piercing**, according to the [stat mappings](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/SkillStatMap.lua#L1824-L1845). Default `pierce_followthrough: false` grants no speculative follow-up. True assumes one distinct second target behind each Mage or Sniper projectile within its unknown travel reach. Primary direct hits plus follow-ups are capped by encounter size and twice the projectile count. The follow-up is a pack-only hit, with its 0.8 damage multiplier applied before crit and mitigation. It adds damage and Cold pressure only to pack totals. One enemy gives no follow-up or shotgun credit.

The [exported Mage and Arsonist explosion stat sets](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/minion.lua#L508-L815) carry area/hit flags rather than projectile-damage flags, and [PoB initializes flags per selected stat set](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcActiveSkill.lua#L164-L179). The model keeps their existing one-hit-per-enemy coverage, without applying the projectile-only penalty or inventing extra explosions. Whether piercing changes their explosion occurrence is **unverified**, so bonus and suppression remain unmodeled. Arsonists have no sourced direct hit in this snapshot and receive no invented Pierce benefit. Neither Wraith has catalog Pierce compatibility, so a Pierce/chain combination is rejected rather than added to native chain count. These limits are retained in support coverage and proposal evidence.

Pierce and Magnified Area participate in the exact support search and compete for one of each skill's configured support sockets (`2`–`5`, default `4`). Their effects contribute to ranking before the top-ten cutoff. Per-unit expected coverage stays independent of counts and other groups, preserving separable reference objectives, contribution caches and safe bounds. Bounded exhaustive tests compare reference maxima and both top-ten modes against independent arithmetic with all eight relevant Mage support opportunities and slot tradeoffs. Browser saves/imports, worker results, CLI output and copied summaries use the same coverage inputs. Proposal evidence reports expected targets per component and supported impact radius.

Boss/pack average still gives equal weight to **one-target DPS and combined pack DPS**, not average damage per enemy. Pack Freeze and kill time use combined pressure/DPS divided by encounter size, retaining the homogeneous average-target simplification. No weights are changed to force a coverage winner.

## Freeze calibration and uptime sensitivity

Combat assumptions and model simplifications in `data/minions.yml` carry a **source, patch, confidence and note**. Generated proposals expose the resolved evidence in the browser and CLI. Evidence is bound to its declared input value; direct search or proposal re-evaluation replacements receive unverified caller provenance. Planning replacements are labeled user assumptions with low confidence; sensitivity replacements identify their preset. Sourced mechanics do not make assumed target values or AI uptime reliable. High confidence describes a pinned mechanic or explicit scope rule, medium describes a simplified source-derived model, and low describes an unmeasured input or preference.

`ranged_firing_uptime` multiplies Frost Mage, Storm Mage, Frost Wraith, Arsonist and Sniper automatic damage and Cold pressure. `lightning_firing_uptime` independently controls Lightning Wraiths. Melee uses `warrior_attack_uptime` for Warriors, Reavers, Brutes and Hound. These firing multipliers leave capacity unchanged; separate presence fractions weight available capacity. Browser **Ranged uptime** sets both ranged fields together; CLI files can separate Lightning Wraith firing. Shock uptime remains independent while an unblocked Lightning Wraith or Storm Mage fires; no capable firing source grants no Shock. A firing-downtime preset is not a bound on real output or survival. [Firsthand range/pathfinding reports](https://www.reddit.com/r/pathofexile2builds/comments/1i2uj0z/minion_types_deep_dive_all_minions_compared/) motivate testing both kinds of downtime but do not validate 50% or 75% values. Those January 2025 reports are older than the pinned 0.5.5 model.

The [pinned PoB Freeze calculation](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcOffence.lua) uses mitigated Cold hits, native buildup modifiers and a **2.1** scale from [Misc.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Misc.lua). The shared calculator includes Frost Mages' 2× native buildup, assumed Shock and the input `enemy_cold_resistance`. DPS also uses target Fire/Lightning resistance and Physical armour; unrecorded passives remain outside the model.

```text
weighted Cold pressure = supported Cold damage / second × native buildup bonus
                         × assumed Shock factor × (1 − effective Cold resistance / 100)
buildup % / second = 100 × 2.1 × single-target weighted Cold pressure / freeze_threshold
projected first-Freeze seconds = freeze_threshold / (2.1 × single-target weighted Cold pressure)
```

Zero buildup has no projected Freeze time. Pack timing divides combined pressure and DPS by `pack_targets`, assuming homogeneous average targets with the same defenses and Life. It does not treat combined pack pressure as one target's hit stream. Timing uses constant average output from the start of contact, omitting attack scheduling, buildup decay, immunity, target switching and resistance after previous Freezes. It is **not sustained Freeze uptime**. Deep Freeze duration remains unscored.

Timely control is an absolute **0–100 preference**, independent of the feasible-domain Freeze maximum. The declared `combat.freeze_window` defaults to **5 seconds** and must be positive and finite. Optional `target.life` must also be positive and finite; when supplied, it limits each encounter's useful window to `Life / per-target DPS`. Unknown Life leaves kill-before-Freeze unmodeled, without inventing target Life. Unknown threshold or zero Cold earns zero timely credit.

```text
useful window = min(declared window, modeled kill time when Life is known)
timely control = 100 × clamp(2 × (1 − first-Freeze seconds / useful window), 0, 1)
```

Freeze within the first half of the useful window receives full credit; credit fades linearly to zero at the end. Freeze at or after death receives zero. Boss and pack modes use their own per-target projection; **Average mixes boss and pack control equally, with rounding only for display**. Damage still averages isolated boss DPS and combined pack DPS. The window and curve are low-confidence modeling preferences, not measured protection probabilities. Native buildup bonuses and the sourced 2.1 scale remain separate mechanics. Raw Cold pressure, its feasible-domain maximum and projected timing remain visible as diagnostics.

An explicitly assumed fixture illustrates the curve: threshold **210**, window **5s**, three pack targets, boss DPS **200**, pack DPS **300**, boss weighted Cold pressure **40** and combined pack pressure **60**. Boss Freeze takes `210 / (2.1 × 40) = 2.5s`, earning 100; each pack target takes `210 / (2.1 × 20) = 5s`, earning zero; Average earns 50. Supplying Life **600** shortens the boss window to **3s**, reducing boss credit to 33.33 before rounding. These values are a formula check, not a named-monster calibration.

The provisional thresholds scale with estimated/supplied enemy level: level 38 gives a boss threshold of **12,558**, from base Poise 2,093 times the Unique factor of six, and a pack threshold of **2,093** for Normal monsters. [PoB enemy configuration](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/ConfigOptions.lua) also applies a Map Boss ×3.13 to standard bosses and separate named-boss modifiers. The projection excludes them, since whether campaign bosses carry the Map Boss modifier is unresolved, and does not claim to describe a named boss. Repeated Freeze, buildup decay and post-Freeze threshold growth stay unscored (see [REFERENCES.md](../REFERENCES.md#freeze)). Default effective Cold resistance is the assumed generic-boss 30%. Both target inputs are editable and saved with planning inputs. A supplied threshold applies to boss and pack, so supply the threshold of the target you tested.

[Firsthand Xesht Freeze testing](https://www.reddit.com/r/pathofexile2builds/comments/1nseb5n/freeze_testing_data_t1_xesht/) informs the validation method, not our numerical defaults: name the target, record patch and active modifiers, measure buildup per hit and first-Freeze timing, and repeat with one modifier changed. Its older endgame measurements are not campaign calibration. The rate model needs that target-specific evidence before claiming actual control uptime.

Use **Sensitivity preset** to rerun the complete exact search at different uptimes, or **Default / custom inputs** with saved combat values. Compare winning compositions, raw DPS and projected timing. Each case normalizes damage and capacity against its own exact maxima, so Score values from different cases are not directly comparable. No preset shortlists support loadouts.

## Observed encounter baseline — 2026-10-11

**Research outcome: useful partial mechanics evidence, no qualified campaign encounter traces.** `poe2-k2s.19` remains incomplete. The historical revival test and official changes below constrain future modeling, but supply no replacement firing, Freeze or availability values. The [references gate](../REFERENCES.md#observed-encounter-baseline-research) separates observations, imported data and calculator behavior. No executable observation fixtures or replay helper are added without a usable trace.

### Public-source screening

All sources were checked on **2026-10-11**. Screening used published pages and descriptions. No original combat segment was frame-counted, and no chapter marker below is a measurement anchor.

| Source | Date and applicability | Admission result |
| --- | --- | --- |
| [GGG 0.5.5 event FAQ](https://www.pathofexile.com/forum/view-thread/4000430) | Posted 2026-08-31, announces 0.5.5 alongside the event on September 4 at 1PM PDT | Version boundary only. It cannot identify the recording patch of a guide |
| [FORSA minion guide](https://rutube.ru/video/729a1ccaaa32dcdd8b766b90606b407c/) | Published 2026-09-02, title says 0.5.5. Description lists gameplay 00:00, gear 07:07, passives 14:33 and unmodeled Spectres | Publication predates the announced launch. Recording patch, matching boss/pack and attributable actions unresolved. Not admitted |
| [BlazeworksTV campaign guide](https://mobalytics.gg/poe-2/builds/minion2win-varashta-campaign-build-guide) | Updated 2026-10-08, labeled 0.5.5. Describes grenades/Exposure, Djinn commands, Offering and other buffs | Described damage sources exceed the automatic-only model. No isolated matching segment established. Not admitted |
| [KaidGames2 original video](https://www.youtube.com/watch?v=8MbD_rX0IJU), found through a [secondary summary](https://exile.codex-wiki.com/builds/the-craziest-minion-infernalist-build-in-poe2-so-far-poe-2) | Summary labels 0.5.5 and September 6. Original publication/recording date and setup not independently verified | Original video fetch failed, and no browser surface was available. Discovery lead only. Summary claims are not encounter observations |
| [Firsthand T1 Xesht Freeze experiment](https://www.reddit.com/r/pathofexile2builds/comments/1nseb5n/freeze_testing_data_t1_xesht/) | 2025-09-28, recording patch unspecified, player attacks on an endgame target | Useful repeat/per-attack measurement method. No current campaign timing, minion availability or transferable target numbers |

This bounded search does not establish that suitable public footage does not exist. The blocker is the absence of an **admitted, accessible trace with a matching setup**, rather than evidence that the current numerical defaults are wrong by any particular amount.

### Usable partial evidence: revival

Checked **2026-10-11**. These findings are admitted only for the claims listed, rather than as complete encounter observations. Full provenance and confidence are recorded in [Revival evidence](../REFERENCES.md#revival-evidence).

| Source and date | Retained evidence | Allowed conclusion and limit |
| --- | --- | --- |
| [GGG 0.2.0e notes](https://www.pathofexile.com/forum/view-thread/3754474), 2025-04-10 | First death starts a 7.5s countdown. Subsequent deaths extend it by progressively less time, capped at 7.5s | Historical shared-countdown behavior. Neither a full reset on every death nor independent per-unit timers follows. Exact increments and current applicability remain unresolved |
| [Original in-game Sacrifice test](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/1468#issuecomment-3355035883), 2025-10-01 | Reported setup: level 14, 66% more slowly. Reported result: revival took approximately three times as long. Absolute times, repeats, frame anchors and explicit patch unavailable | Historical support for inverse-speed semantics. `1 / (1 - 0.66) = 2.941176…` agrees at the report's rounded precision, not as an independently measured precise ratio |
| [GGG 0.4.0 notes](https://www.pathofexile.com/forum/view-thread/3883495), 2025-12-04 | Sacrifice's level 14–20 penalty changes from 66–60% to 46–40% | The old level-14 timing cannot be carried forward unchanged. Current pinned level 14 has 46% slower, giving a formula-only multiplier `1 / 0.54 = 1.851852…` |
| [Pinned Frost Mage stat set](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/act_int.lua#L18489-L18496) and [PoB calculation](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcOffence.lua#L1614-L1624), 2026-09-29, catalog 0.5.5 | The skill declares 12000 ms. PoB prefers its mapped base-time override over the 7500 ms global field, then divides by the revival-speed modifier | Imported fields and software behavior only. This discrepancy prevents treating the global 7.5s constant or old patch note as a verified current skeleton delay |
| [Firsthand Last Gasp report](https://www.pathofexile.com/forum/view-thread/3755416), 2025-04-11, explicitly 0.2.0e | Reports the revival timer waiting for Last Gasp to end | Historical counterevidence to automatic overlap. Pinned duration is 4s, but current death/timer ordering and actual acting time remain unmeasured. The author's estimated explosion cycles are not retained as timed observations |

The reported Sacrifice ratio is retained as a historical observation with missing metadata, not discarded for failing the campaign protocol. The arithmetic checks a compatible interpretation, not a fitted availability value. No absolute revival time is derived by multiplying that ratio by an unrelated base. No current encounter death rate, Last Gasp score or player-protection benefit follows.

For the next narrow observation, record a current-patch skeleton death through revival with its skill, revival modifiers, timer display and other deaths visible. A separate repeated-death segment can test countdown extension. Last Gasp needs a comparable fatal-wound-to-death-to-revival sequence with and without the support. These can settle individual runtime questions without first documenting an entire boss build. They still cannot calibrate typical encounter availability alone.

### Fixed collection protocol

Use **Blackjaw, the Remnant's campaign encounter** and **the first isolated ordinary pack on the entrance route in Jiquani's Machinarium**. Exclude Ritual versions, rare/magic enemies, reinforcements and edited combat. At source admission, record the exact pack species/count, route and layout anchor before measuring timing. Repeats must match those conditions. The exact pack is still unselected because no source passed admission. If it cannot be repeated, revise the selection prospectively and record why, rather than selecting a faster-looking pack after timing it.

Start with a Frost Mage-heavy army and a diverse melee/ranged alternative. The .19 bead records the current model's example compositions, but those are planning outputs, not observed characters. Lock actual counts, supports and encounter conditions from the admitted sources before timing. Do not require a public character to match the historical 344-Spirit setup. Different gear, levels or unmodeled actions may permit a limited timing observation while excluding a numeric army comparison.

| Planned case | Required comparison | Retained repetitions | Current result |
| --- | --- | ---: | --- |
| Blackjaw, Frost-heavy | Opening delivery, first Freeze/duration, deaths/revival and kill time | 0 | Unavailable |
| Blackjaw, diverse | Same target and comparable setup, with differences explicit | 0 | Unavailable |
| Machinarium pack, Frost-heavy | Per-target delivery, engagement/retargeting, Freeze and clear time | 0 | Unavailable |
| Same pack, diverse | Same identities/count and comparable spacing/setup | 0 | Unavailable |

For each admitted segment retain the original URL, publication and recording dates, patch evidence, timestamp/frame bounds, original playback rate and frame resolution. Record minion skill allocations **and actors per allocation**, effective levels, quality, supports, relevant gear/passives, buffs, player actions and target modifiers. Record target level, defenses, Life and Freeze threshold only when independently established. A boss name or health-bar percentage does not establish those numbers. Unknown stays unavailable.

Keep an event ledger with actor/target IDs and raw frame bounds for engagement, automatic action starts, attributable hit arrivals, first Freeze and its end, deaths, revival and encounter end. Frost Mage projectile/explosion are two components of one cast. Record visibility gaps and ambiguous events rather than guessing attribution. Absence of visible Freeze is right-censored at death or segment end, not a zero-second Freeze. An offscreen minion is not a confirmed death. No deaths can be recorded as zero only with adequate continuous visibility.

Define the full encounter from the documented first attackable engagement boundary to the final target death or observation cutoff. Keep cinematic/invulnerable intervals explicit and report both full elapsed time and any separately selected vulnerable segment. Record starting spacing and player movement. If attackability or exact contact is ambiguous, retain a frame interval for the boundary. Do not silently remove chase time or add it to a whole-encounter downtime penalty again.

Use the existing [presence contract](#presence-ability-and-firing). For `N` actors over `T` seconds, present and acting fractions use summed actor-seconds divided by `N × T`. Ability to act must be established separately from whether an actor attacks. If footage cannot distinguish inability from idle/pathfinding behavior, acting is unavailable. A count of completed actions alone does not establish a literal busy-time fraction. Any rate-equivalent firing estimate must state its independently known supported cadence, complete-cycle boundaries, cancellations and finite-window correction.

An established encounter firing fraction `F` uses `uptime_basis: encounter` directly, with `F ≤ acting`. A conditional fraction uses `acting × firing`. Never multiply by presence again. Conditional firing is unavailable when the acting denominator is unknown or zero. Group averages establish neither independent deaths, actor phases, per-target hit distribution nor Shock correlation. The current shared melee/ranged inputs also cannot encode arbitrary different firing fractions for every skill. Replay only an actually matched subset, without averaging incompatible groups into a purported exact army replay.

Select the earliest eligible continuous segment, keep all admitted repeats and list exclusions with reasons. Independently recount at least one retained segment. For fitted inputs reserve a separate repeat or condition for validation, chosen before fitting. A single trace may provide descriptive events but cannot independently validate values fitted to itself. The initial two encounters cannot establish population averages or survival probabilities.

### Replay admission and downstream decisions

No matched replay or observed-versus-projected discrepancy is available yet. Once a trace qualifies, preserve its raw ledger and explicit observed/assumed/unavailable fields alongside the existing `web/test-minion-*.mjs` fixtures. Pin calculator/catalog sources, the full normalized input and fixed allocations. There is currently no standalone fixture directory or encounter replay command. Add the smallest reproducible fixed-evaluation command only when it has a real admitted input.

Reuse `prepareMinionComparison` and `evaluateMusterCandidate` for matching fixed counts/supports, then `calculateArmyHits`, `minionFiringUptime`, `calculateFirstFreeze`, `calculateFreezeControl` and `calculateArmyCapacity`. Ordinary CLI estimation optimizes a new army, so its winning row is not a replay of filmed allocations. Do not allow journal fallbacks or generic target defenses to stand in for missing observed inputs. Unsupported gear/player effects exclude the affected quantitative result without blocking an independently observable event time.

Compare projected first Freeze from the **same time origin** with observed bounds. Keep whole-encounter delivery loss and opening delay separate so neither is charged twice. A known target Life permits a modeled kill time, while unknown Life leaves that projection unavailable even when the actual kill is visible. Report frozen duration as an observation until .11 verifies duration/inflictor semantics. Report capacity alongside measured availability/deaths without converting either into player protection or validating the 20% weights. Keep the 3s/5s/10s windows labeled preference stresses, never measured durations or accepted calibration.

| Consumer | Reusable evidence today | Evidence still required |
| --- | --- | --- |
| .11, Freeze usefulness/duration | Protocol and exclusion ledger only | Matching first-Freeze and duration bounds, target/Cold setup, remaining encounter time and an independent repeat for fitted parameters. Its duration/inflictor mechanics gate remains separate |
| .9, defensive exposure | Presence denominators, historical inverse-speed observation, official modifier change and countdown constraints | Current base/timer ordering, Last Gasp interaction and actor death/revival intervals under documented exposure/recovery. Gear .2 remains deferred. Capacity alone cannot derive survival |
| .13, responsiveness | Existing theoretical faster/tie/slower diagnostic remains valid within its assumptions | Attributable starts, arrivals and retargets at documented spacing. No universal speed/range preference follows |
| .8, scenario stability | Existing assumed stress cases can stay explicitly assumed | Completed admissible observed scenarios. Zero admitted cases provide no observed-case percentage, and .9/.10/.11 prerequisites remain |

**Remaining empirical blocker:** accessible original 0.5.5 footage for the fixed boss and repeatable pack, with identifiable automatic actions, sufficient setup/target evidence for each proposed numerical comparison, and comparable contrasting rosters. Raw footage/frame anchors and independent repeats are missing. This blocks the encounter comparison, not continued claim-by-claim research or admission of useful partial evidence. No replacement uptime, threshold, duration or ranking change is justified, and `poe2-k2s.19`'s empirical milestone stays open.

## Muster scenarios

[minion-muster.ts](../web/src/minion-muster.ts) prepares the regular branch and reviving-type/Muster-placement combinations whose groups are individually feasible, then rechecks joint feasibility through the ordinary search. `evaluateMusterCandidate` derives placements/types from a fixed army before rechecking feasibility.

Private bounded comparison partitions nonempty compositions by their exact configured reviving types. Each context validates ordinary supports and Muster supports at its fixed type multiplier, then considers their placements together instead of restarting count search for every placement subset. The regular context covers the empty army and retains the ordinary group's preflight diagnostics. Each legal allocation belongs to one context, including ordinary allocations without Muster. Candidate IDs, multiplier evidence and regular/Muster origins still describe the actual selected supports. Ordinary and Muster support states remain separate during numeric-equivalence sharing, even when dead minions give both zero output. The [composition references gate](../REFERENCES.md#composition-search-within-configured-type-contexts) records the correspondence and limits.

Required-type subsets that necessarily exceed the existing Companion limit are rejected before loadout preparation. A required type forces a Companion only when every individually feasible supplier is a Companion. Non-Companion alternatives remain searchable. This does not infer requirements from optional groups, living presence or the number of wolves in a pack. Public exhaustive preparation/search and ordinary factory calls retain their placement scenarios, streams, reports and progress. Private comparison reports aggregate type contexts with IDs `["context", types]`, plus the empty regular context. Their empty `supportedGroups` arrays do not fix a placement. `feasibleScenarios` counts feasible type contexts, and work counters/progress refer to this traversal. They cannot be compared directly with historical placement-scenario counts. See the [Companion proof](../REFERENCES.md#early-companion-scenario-rejection).

Muster's factor is `1 + 0.07 × distinct configured reviving types`, from pinned [SupportMusterPlayer](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Data/Skills/sup_int.lua#L7113) and persistent summon-effect identities in [CalcPerform](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1/src/Modules/CalcPerform.lua#L1348). Configured reviving types retain their credit during death and revival according to firsthand reports. A conditional living-presence model is therefore inappropriate. Every Spectre species shares one type. Extra copies add no stacks, and zero selected counts contribute no type. Temporary minions can receive supported damage without supplying a reviving type. See [REFERENCES.md](../REFERENCES.md#muster) for evidence strength, patch limits and the distinction between official statements and player observations.

Type credit depends on positive selected counts and skill availability, independently of `presence.present` and ability to act. A selected dead Undead type still supplies credit while its own output and available capacity are zero. **poe2-k2s.6 is cancelled as invalid.** Reaver supplies a configured Undead type when enabled with complete inputs. In Content Update 1.0.0 (`L850`/`L1256`), non-Undead Infernal Hound and Wolf Pack neither receive Muster nor contribute reviving-type credit. Unknown inputs add no assumed credit.

Each exhaustive Muster placement scenario fixes configured required types, allowed groups and supported groups. Zero-present groups satisfy their configured type like other selected groups. There are no zero-type Muster placements. Only supported groups gain the multiplier, including their Cold-hit Freeze pressure; durability is unchanged. Muster uses one of four slots and can appear on several skills without inventory restrictions. Whole-army Lightning Shock applies once to damage and existing Cold Freeze pressure; pure Lightning damage creates no Cold buildup. Each candidate's `scenario` reports its configured reviving types, actual supported groups and multiplier.

## Generated top ten

`compareMinionOptions(journal, research, options?, onProgress?)` in [minion-comparison.ts](../web/src/minion-comparison.ts) returns up to ten distinct nonempty minion compositions (types and counts), keeping the highest-ranked support setup per composition. Empty armies (zero paid minions and zero free minions) are never ranked in either the browser or the CLI. When no nonempty lineup fits, `rows` is empty and `diagnostics` explains the blocking constraint (such as impossible pins, insufficient Spirit, all minions disabled, or a support gem limit below the sockets required by full support sets). `includeSupportVariants: true` returns ten distinct support configurations instead. Options are `metric`, `objective`, `case`, `includeSupportVariants`, `overrides`, and `damageOverrides`. Metrics are `averageDps`, `singleTarget`, and `multipleMobs`; objectives (Priorities) are `balanced` (default), `dps`, `dpsControl`, and `defensive`; cases are `default`, `conservative`, `reducedUptime`, `rangedDowntime`, and `equalUptime`. **Require full support sets** is off by default (`overrides.require_full_supports: false`). Partial mode searches legal numeric sets using `0` up to each skill's configured socket count (`2`–`5`, default `4`) and adds utility within the remaining budget afterward. Enabling full mode (`overrides.require_full_supports: true`, share-link `full=1`) searches complete legal support sets matching each skill's configured socket count, including unscored utility. The optional `overrides.max_support_gems` accepts any nonnegative safe integer, with omission meaning unlimited. The cap counts actual filled slots across active groups. Copies within a group share supports. Granted skills and separate Spectre species consume their actual supports independently of Spirit costs and Muster identity. At the default 4 sockets in full mode, a budget of 5 allows one selected group using four supports, while a limit below the minimum configured sockets leaves no legal minion (the browser warns next to the limit field and offers a one-click fix in results). Zero permits no lineups in full mode, or unsupported skills in partial mode. Both browser controls support Save/restore/import/export and reset, with Reset returning Require full support sets to off while explicit saved, shared, or planning-file values keep their setting. Clearing the cap restores unlimited. Results, Copy and CLI show the cap, socket count and mode. Grouping happens before the ten-row cutoff, so lower-ranked compositions can fill the list.

The reference pass computes global damage, durability and raw Freeze maxima. Damage and durability normalize against their maxima; raw Freeze maximum is diagnostic only. With unlimited supports these raw objectives separate across skill groups: replacing a group's supports with its best per-unit set for that objective cannot lower the army's objective at any count. A finite support budget retains the best per-unit set at each support cost, then searches their legal allocations across groups. Full sets each cost that group's configured socket count (`2`–`5`), so each group has one reference optimum per objective in full mode. Tied per-unit reference contributions prefer a set that preserves shared Shock. Fixed support-independent presence and acting fractions preserve additive per-count reference objectives; available capacity replaces raw capacity in that reference. Absolute timely control does **not** use this shortcut. Full mode excludes skills without a complete legal support set. Partial mode retains all legal numeric sets using zero up to each group's socket count. Both include multiple Muster placements. Default ranking shares exactly matching numeric states within a group/context: all three damage and Freeze dimensions, durability, Shock capability and Muster status must agree. Under a finite cap, filled-slot costs must also match. Group, counts, reservation/free units, levels, quality, presence/acting fractions, firing basis, type and contextual multipliers remain fixed within each class. Support alternatives are retained for full-ID ties. Prepared classes are reused only when their checked input/reference keys match, including the support cap. Support-variants mode preserves every support identity in its chosen domain. Fixed diagnostic evaluation and public enumerators retain partial loadouts and enforce the actual filled-slot budget regardless of the generated full-set option.

Per-unit raw contributions are cached across scenarios/passes; calibration inputs, including window and Life, belong to cache/configuration identities. Nonlinear control is calculated for the combined army. Reference counts prioritize the current raw objective per paid Spirit, without deferring paid counts to groups that cannot spend more Spirit. Ranking fixes counts before choosing supports: numeric supports do not change reservation costs, while their filled slots consume the optional shared support budget. Each scenario or configured-type context prepares one count-bound context with unresolved support maxima. Private comparison contexts include both ordinary and Muster support choices at their fixed type multiplier. Count branches retain legal minima, free units, zero-cost groups, optional absence and underfilled armies. Once counts are fixed, support prefixes combine selected contributions with unresolved per-metric maxima and optimistic shared Shock. The additive damage/durability portion of Score determines support ordering only. Grouped ranking can compare every support prefix with its composition's retained winner; variants use the global cutoff and retain all support identities. Bounds overestimate every completion, with floating-point slack preserving ties. Public enumerators still emit every feasible configuration.

Count bounds prepare metric values and fractional ordering once, reusing them with each prefix's current minima and maxima. Fixed count vectors compare directly with the ten retained ordered allocations, avoiding composition-key serialization for rejected variants. Differently ordered producers use the weaker global cutoff; actual candidates still use canonical composition keys, preserving arbitrary producer order and grouping. Before applying a score cutoff to count prefixes, each scenario establishes at least one legal composition so losing branches cannot erase its feasibility. Candidate resources belong to each emitted candidate; consumer edits cannot affect later support variants.

When a fractional bound permits a branch, budgets up to **1,024 Spirit** also use lazy integer completion tables. Reference discovery tightens each raw metric independently; ranking tightens only the additive damage/durability part, retaining fractional bounds for Cold pressure and other individual metrics. Each suffix table tries every affordable whole-unit addition above the mandatory/free counts, with finite count ceilings and zero-cost units. Count traversal subtracts fixed-prefix spending before consulting its suffix. Reference support prefixes include selected groups whose counts remain unresolved as well as possible remaining groups; unresolved supports and required-type constraints are relaxed upward. Tables belong to that prepared bound's exact inputs, scenario, metric and reference, with storage per bound limited to metrics × groups × (Spirit + 1). Changed suffix domains and larger budgets retain the fractional path without limiting the search domain. Pruning changes private traversal counters; public exhaustive streams remain unchanged. Table setup can outweigh pruning on smaller domains, so performance claims require completing benchmark cases.

Required groups/types are checked at each prefix. Dropping the only remaining supplier of a required Muster type skips that impossible subtree before exploring its supports. At count prefixes, ranking bounds the additive `w.damage × normalized DPS + w.durability × normalized durability` from the active Priority's shared weights (`rankingObjectives`) with the Spirit relaxation, using each unresolved group's best combined contribution from an actual legal loadout. Fixed-count support prefixes sum selected contributions and each remaining group's best legal combined contribution at those counts. Both add `w.timelyControl × optimistic timely control` from maximum Cold pressure and the declared window, **ignoring Life in bounds** (and skipping the control-bound calculation when `w.timelyControl === 0` while still retaining raw durability and Cold pressure bounds for exact Protection tie-breaks). Maximum DPS can kill before Freeze while a slower completion earns control; using that maximum-DPS kill time would underestimate the branch. Average-mode bounds retain both boss and pack pressure. Scores remain unrounded throughout these bounds, with conservative floating-point slack preserving ties. Every legal loadout remains in the domain.

Numeric supports affect damage, Freeze buildup or durability. Full mode includes utility in complete legal sets before ranking, with its effects unscored. Partial mode fills spare slots deterministically after numeric ranking and revalidates the whole army, including the remaining support budget. Deep Freeze needs Cold pressure on its own minion in either mode. Utility variants occupy distinct top-ten places only in full support-variants mode. Ties use Protection / Control, then the domain's configuration ID, with a canonical scenario origin for duplicates. Partial-mode displayed IDs also include suggested utility. Both passes enforce the chosen mode and filled-slot budget; safe upper bounds may relax the support budget upward.

Damage and durability scores retain full-precision percentages of global maxima, capped at 100. Control retains its absolute timely credit, and Protection / Control is the unrounded mean of durability and control scores. Safety is `(2 × Protection / Control + DPS) / 3`, kept unrounded internally. Score uses the active Priority's shared weight contract (`rankingObjectives`): **Balanced** (default, **60% damage / 20% durability / 20% control**, equivalent to 40% DPS plus 60% Safety), **Pure DPS** (**100% damage**), **DPS + Freeze control** (**75% damage / 25% control**), or **Defensive** (**40% damage / 35% durability / 25% control**). Boss/pack damage averages isolated DPS with combined pack DPS, so pack totals have greater numerical influence; control averages the two per-target credits equally. Ordering uses full-precision Score, then full-precision Protection, then canonical numeric configuration ID. Card UI shows **Durability** (`durabilityScore`) to match the Score formula. CLI and Copy retain composite **Safety** (`safetyScore`) and **Protection** (`protectionScore`). Browser, Copy and CLI round Score, Durability/Safety and formula breakdown terms to one decimal and standalone component scores to whole numbers only for presentation. Equal displayed scores can have different ordering scores. Scores describe modeled potential, not measured survival probabilities. Damage/capacity normalization and weight differences make different-case and different-Priority scores incomparable.

Case inputs apply before normalization and legality. Conservative fixes Spectres to level 7 and zero Shock; `reducedUptime` fixes only Lightning Wraith firing to 75%, leaving Storm Mage on the general ranged input; `rangedDowntime` sets all ranged firing to 75%; `equalUptime` sets melee and all ranged firing to 75%. Every case retains the configured support socket counts (`2`–`5`, default `4`) and the shared progression target. Explicit group levels precede shared levels, then general damage overrides; case policy takes precedence over those inputs. Original overrides are validated before a case can replace them. Counts, supports, reservation and reference maxima are searched again.

`statistics.countVectors` counts final-pass numeric leaves reached after prefix pruning. `referenceCandidates` and `rankedCandidates` count constructed contenders; `evaluatedCandidates` sums them. `prunedBranches` counts skipped count/support branches across passes. In count-first ranking, `loadouts` counts legal compositions whose support traversal was entered. Reference and public exhaustive traversals count legal support-loadout branches instead, so those counters are not directly comparable. Default ranking counts shared equivalent states once, without inventing alternate IDs or skipped proposals. Timings include contender identity selection and utility decoration. A feasible scenario remains marked feasible when later branches are pruned.

Historical benchmark captures below use partial support sets and unlimited supports. Their timings do not establish performance for full-set mode or a finite support budget.

Example CLI planning file:

```yaml
spirit: 342
free_warriors_from_sceptre: 2 # Optional; 0 in defaultPublicJournal. CLI omission uses the journal value.
support_sockets: 4 # Optional: 2 to 5 sockets per active skill (default 4). Per-group groups.<id>.support_sockets also accepted.
max_support_gems: 5 # Optional: total filled supports. Any nonnegative integer. Omit for unlimited.
require_full_supports: false # Default: false (0 up to configured sockets per skill). True requires every socket filled.
effective_level: 10
gem_level_bonus: 0 # Added for combat only, without unlocking skills.
quality: 20 # Common planning value for all minions (default 0); not a journal update.
bones_of_ullr_efficiency_percent: 22 # Optional; 0 means unequipped. CLI omission defaults to 0.
reservation_efficiency:
  passives: [33240, 10315] # Lord of Horrors and Easy Going (52971 The Soul Meridian gives minions 0% in 1.0.0).
  custom:
    - id: companion-rune
      name: Declared Companion efficiency source
      percent: 8.5
      scope: companion
    - id: mage-adjustment
      name: Declared skill-specific reduction
      percent: -5
      scope: group
      group: frost-mage
combat:
  uptime_basis: conditional # Or encounter for aggregate measurements, already including inability to act.
  warrior_attack_uptime: 0.75
  ranged_firing_uptime: 0.75
  lightning_firing_uptime: 0.75
  shock_uptime: 0.5
  pack_targets: 3
  pack_formation: compact # ideal, compact or spread. Default ideal is optimistic.
  # pack_radius_metres: 2.5 # Positive custom disk radius overrides formation.
  unknown_pack_coverage: primary # primary or all, with Lightning capped at 11.
  pierce_followthrough: false # True assumes an aligned second Mage or Sniper direct target.
  freeze_window: 5 # Positive finite usefulness window in seconds.
target:
  level: 38 # Optional; blank/omitted infers enemy 38 from common gem 10.
  cold_resistance: 30 # Optional; defaults to 30 for each element.
  # armour and freeze_threshold default from Enemy level.
  # life: supply a positive per-target Life only when known; omitted leaves kill time unmodeled.
groups:
  warrior:
    effective_level: 8 # Final usable level, including bonuses. Independent of common level.
  frost-mage:
    presence:
      present: 0.8 # Mean encounter fraction each selected Mage exists.
      acting: 0.6 # Able to act; ranged firing 0.75 gives 0.45 effective firing.
      evidence:
        source: User planning assumption
        patch: '0.5.5'
        confidence: low
        note: Unmeasured example, not a death or revival estimate.
  hound:
    summoned: true
```

### Website planning and proposals

[GeneratedMinions.tsx](../web/src/GeneratedMinions.tsx) runs the shared producer in a module worker. **Show support variants** defaults off; changing it reruns the search while preserving applied and draft inputs. **Build inputs** contains Total Spirit, Common gem level before bonuses, Gem level bonus, Common gem quality, Enemy level, Bones of Ullr efficiency, Warrior effective level and support-budget controls. **Advanced assumptions** contains nested sections for reservation efficiency, pack coverage, target defenses/uptime and minion presence/ability. Both main sections and all nested sections are closed by default. Quality defaults to 0% and applies to all minions. Warriors have the only separate level control. Other per-skill level exceptions remain CLI planning-file inputs. There are no per-skill quality controls, inventory fields or baseline selectors. The expandable **Minion pool**, closed by default, splits ordinary minions and Spectres into icon-labeled inclusion checkboxes, including Infernal Hound. It follows draft eligibility and the selected sensitivity preset, and stays outside Build inputs and Advanced assumptions together with Compare, Save inputs, Reset and validation feedback. **Show unavailable** reveals disabled entries and their missing requirements. Pool choices use the existing per-group `summoned` input, preserve saved choices, and apply only on Compare or Save inputs. Campaign acquisition locations do not constrain this version. **Enemy level** optionally overrides inferred progression. **Target defenses & combat uptime** expands to armour, target threshold, effective elemental resistances, optional target Life, Freeze usefulness window and melee/ranged/Shock uptime inputs plus a firing-basis selector. Uptime controls accept fractional percentages and convert to 0–1 CLI values. Cold resistance accepts fractional percentages; threshold, Life and window accept any positive finite value. Blank window uses 5 seconds; blank Life remains unknown. **Pack coverage** exposes formation, encounter size, custom disk radius, Wraith and wide Arc chain-layout coverage bounds and aligned Pierce follow-ups. **Minion presence & ability** exposes optional per-group percentage inputs. Blank presence assumes 100%; blank ability follows presence. No main-flow control is required to use defaults.

**Current overrides** is a single expandable input summary, closed by default. It reflects edits immediately, using readable labels and units for percentages, firing basis and per-minion inputs. The saved/unsaved status remains visible outside the toggle. The saved configuration changes only on Save; it has no duplicate summary or raw JSON panel.

The browser defaults to **100 Spirit** and **0% Bones of Ullr efficiency**, with saved values taking priority when either field is blank. **Bones of Ullr efficiency %** is an optional nonnegative finite percentage; **0** means unequipped. It changes undead reservation efficiency, including the modeled Wraiths, using per-allocation rounding. **Spirit reservation efficiency** contains the two active passive presets (Lord of Horrors and Easy Going) and Add/Remove custom rows described above, plus a removable notice when legacy inputs include retired node 52971 (The Soul Meridian). Those extras preserve signed fractional values, scopes and source names through unrelated level, quality and pool edits. Inputs, copied proposals and CLI output show the applied sources and applicable totals rather than a universal Ullr discount.

**Compare** applies the current overrides temporarily. **Save inputs** stores validated inputs in this browser, restoring them on future visits. Default hints and placeholders stay fixed at 100 Spirit and 0% Bones of Ullr efficiency. Saved inputs take priority when their fields are blank and are reflected in **Current overrides**; temporary comparisons do not change them. **Reset default assumptions** clears saved values and reservation extras and restores the original defaults and required common level 7. The browser has no planning-file picker. **Export JSON / Export YAML**, inside Advanced assumptions, downloads validated current inputs, including presets/custom rows, without applying or saving them. Failed saves/exports preserve earlier inputs. Restore drops obsolete inventory/base-cut and per-group quality fields while retaining Spirit, efficiency, level, common quality and presence settings. Older saved inputs without reservation extras retain their defaults.

Card faces label the headline **Score**, omit the internal 3-letter army code, and show visible labels on every stat chip (`Avg DPS` / `Boss DPS` / `Pack DPS`, `Durability` out of 100, `minions`, `skill gems`, and `support gems`). Rows expand immediately to the active Score formula, Muster bonus, each skill's configured support slots (`2`–`5`, default `4`), per-minion share bars, next Spirit breakpoints, and unscored utility suggestions. Per-minion reservation/presence lines, raw metrics (`Raw minion HP pool`, `Available minion HP pool`, `DPS / Durability scores`), boss/average-pack first-Freeze timing and useful windows, hit coverage, and action timing stay inside a collapsed **Details for theorycrafters** toggle, without raw JSON assumption dumps. Support slots have equal width. Minions with the most shared supports appear together first; each pair aligns shared supports before differing supports. The header, expanded lineup, **Load into sandbox**, and **Copy** use the same order. Copy includes a short text summary (retaining the 3-letter army code and composite Safety score): lineup, levels, quality, filled supports per skill, support limit, Spirit use, selected DPS metric, Score/Safety/control scores, target defenses/Life, window/threshold, combat assumptions/basis, presence/acting fractions, raw/available capacity and credited Muster bonus. It works with the row collapsed and reports clipboard success or failure. No cuts, purchases, historical baseline deltas or preset evaluations are shown. Results do not select or write the character's build.

The native progress bar shows checked/ranked contenders, elapsed time and approximate total/remaining time. **Cancel search** terminates the worker and timer; **Search again** restarts applied inputs from the beginning. Scenario/loadout/count traversal shares estimate work and include pruned branches. Candidate totals are unknown while running; estimates begin after one second and 0.1% progress. Worker updates are throttled to 250 ms, with immediate stage changes. Input changes, terminal messages and leaving the page clean up earlier workers/timers. Unknown Spirit and worker errors have explicit states.

Each combination shows skill-gem and support-gem totals even when collapsed, and includes them in Copy. Each selected skill or bound Spectre species needs one skill gem; sceptre and ascendancy grants need none. Supports count every filled slot, including repeated copies on different skills. Empty slots and summoned copies add no gems. Totals describe the full setup, without deducting owned gems. Stat cards highlight on hover to signal their explanations.

The page always starts from the neutral default planning journal. Comparison and planning saves stay in browser storage and never write repository files.

The public layout organizes inputs into three steps (**1. Your Spirit**, **2. Your unlocked minions and options**, **3. Your best lineups**), defaulting to 100 Spirit, 2 Free Warriors from sceptre, 0% Bones of Ullr efficiency, and Gem level 7. Step 1 includes collapsed **Bones of Ullr & gear reservation** and **Calculate Spirit from gear and campaign** helpers (including Beidat's Will using the `1.0.0 preview` 1-per-25 conversion rate alongside its confirmed 1.0.0 33% maximum Life reservation). Step 2 places **Support gem limit** beside **Support sockets per skill** (stacked on phones) above **Require full support sets**. Sliders cover Gem level (1–20), + Minion skill levels (0–10), common quality (0–23%, highlighting 21–23% as **Corrupt / bonus**), and Bones of Ullr efficiency (0–30% in 1-point whole-number steps); higher whole-number values remain directly editable. Per-skill combat levels and the shared Bind Spectre level live directly in the **Minion pool**, while custom base Spirit inputs for every modeled minion, companion, and Spectre live under **Advanced assumptions**. On wide screens (`>= 1280px`), the sticky right-gutter **Setup summary** sidebar provides synchronized quick-edit controls mirroring the same draft state as the main form: a `[- N +]` Spirit stepper (preserving the free-Warriors note), a `[- Lv N +]` Gem level stepper with an inline `+ Minion skill levels` field on the same row, a `[- N +]` Support gem limit stepper (blank for Unlimited, showing `limit · N sockets` and a compact full-sets warning when active), a Minions button that opens and scrolls to the Minion pool, and a Priority selector synchronized with the Step 3 toolbar. Narrow and phone viewports keep the static in-column setup summary card. Minion and support icons are served locally from [web/public/icons](../web/public/icons), with artwork credits and source URLs in [sources.json](../web/public/icons/sources.json) (Path of Building PoE2 assets, PoE2DB support art, Game8 Frost Wraith portrait, and Bind Spectre art for Lightning Wraith; minion colors are sampled from each icon and support colors follow Strength/Dexterity/Intelligence).

## Reproduce

```bash
cd web
npm run estimate
npm run estimate -- 10 0.5 singleTarget
npm run estimate -- 10 0.5 averageDps reducedUptime
npm run estimate -- 10 0.5 averageDps rangedDowntime
npm run estimate -- 10 0.5 averageDps equalUptime
npm run estimate -- --planning ../planning.yml
npm run estimate -- --planning ../planning.yml --support-variants
npm run estimate -- --planning ../planning.yml --objective dps
npm test
npm run build
```

The positional arguments set Spectre level, Shock uptime, encounter metric and case. `--objective` selects the score Priority (`balanced`, `dps`, `dpsControl`, or `defensive`, defaulting to `balanced`). `--support-variants` matches the browser toggle; default output keeps the best supports for each composition. The page and CLI use the same generated producer and scoring reference for matching inputs. There are no historical preset tables or separate scoring references. Effective levels beyond the modeled 1–20 range produce explicit coverage diagnostics. `npm test` also checks native Chrome/Chromium rendering when available; set `CHROME_BIN` to an executable path if needed, or let the browser check skip explicitly when no supported binary is installed.

Independent bounded tests compare exhaustive configurations, raw metrics, score maxima, all ten winners, duplicate origins and full-precision ties against the optimized search. Worker/CLI/rendering parity, saved-input compatibility, cancellation and native Chrome rendering are also checked. Presence fixtures cover independent firing/capacity arithmetic, aggregate firing without double scaling, unchanged Spirit, configured Muster credit at zero presence, zero-firing Shock exclusion, source metadata, replay/cache identity and exhaustive full-precision top-ten ties in both modes. Source-derived fixtures at levels 10, 11, 13, 16 and 20 cover the eight preceding profiles, with level-1 Sniper/Reaver/Hound and combined quality/Loyalty/Meat Shield checks. Sniper fixtures also cover level 7, distinct projectile targets and optional Pierce mitigation. Storm Mage fixtures cover levels 1, 7, 11, 13, 16 and 20, standard-quality ES, distinct chains, explicit coverage bounds, Shock eligibility and configured-type Muster credit while dead. Wolf fixtures cover native basic hits/Life, pack and quality breakpoints, scoped reservation, Loyalty, presence and default Companion exclusion in exhaustive regular/Muster ranks for all metrics and both grouping modes.

Brute fixtures independently cover levels 1, 7, 13, 16 and 20, basic-only single-target delivery, native Life, standard-quality non-effects, Physical/elemental supports, engraving versus bonuses and configured Muster credit while dead. Bounded exact ranking covers Brute/Warrior at 13 and Brute/Storm Mage at 20 in both grouping modes.

Rhoa fixtures in `test-minion-rhoa.mjs` cover damage and Life at levels 1, 14, 17 and 20, quality and Loyalty rounding, flat reservation with Easy Going and minion passives, the 13 legal supports across 2–5 sockets, Muster exclusion and an independent exhaustive Wolf Pack/Rhoa/Hound/Warrior domain in both grouping modes.

Cleric fixtures in `test-minion-cleric.mjs` cover native capacity at levels 1, 13, 17 and 20, zero hits/Freeze/Shock, quality non-effects, reservation with Ullr and minion passives, the six legal supports across 2–5 sockets, configured Muster credit while dead and an independent exhaustive Cleric/Reaver/Warrior domain in regular and Muster contexts.

## Performance benchmarks

From `web/`, `node benchmark-minions.mjs` runs one small `bounded` sample. Every case uses the unchanged catalog and shared `compareMinionOptions` producer, common quality **20%**, the default encounter case and `averageDps`. Existing cases use common level **10**. The opt-in `level20-*` cases use engraving **20**, bonus **0**, **500 Spirit**, **0% Ullr**, explicit Enemy level **85** and explicit inclusion choices for the full catalog, with the opt-in Rhoa Companion kept off so the historical domains stay comparable. Group exclusions in the small cases are explicit benchmark domains, not production shortlists. Hound is off except in the named `hound` case, where its confirmed unlocking remains required.

| Case | Spirit | Domain |
| --- | ---: | --- |
| `bounded` | 40 | Warrior and Frost Mage; default quick check |
| `current` | 344 | Current eligible groups; best supports per composition |
| `variants` | 344 | Same inputs with support variants included |
| `presence` | 344 | Full eligible roster; zero-present Warriors, 75% / 50% Mage presence / ability, idle Frost Wraiths, 50% / 25% Lightning Wraiths |
| `hound` | 344 | Current eligible groups with Hound enabled |
| `large` | 500 | Separately labeled larger-budget case |
| `warrior-mage` | 100 | Warrior and Frost Mage |
| `warrior-mage-lightning` | 100 | Warrior, Frost Mage and Lightning Wraith |
| `empty` | 0 | Every group disabled; legal empty army |
| `zero-spirit` | 0 | Current eligible groups; free Warriors remain possible |
| `level20-wolf` | 500 | Full eligible pool with Wolf Pack, Hound off, explicit Warrior level 20 |
| `level20-no-wolf` | 500 | Paired level-20 case with Wolf Pack disabled, explicit Warrior level 20 |
| `level20-wolf-warrior7` | 500 | Wolf Pack enabled with the browser's independent Warrior default 7 |
| `level20-wolf-hound` | 500 | Full eligible pool with Hound and Wolf Pack available, explicit Warrior level 20 |
| `level20-hound` | 500 | Paired Hound case with Wolf Pack disabled, explicit Warrior level 20 |

These late-game cases keep the best support setup per composition. Common level 20 does not add to the absolute Warrior override. Historical Wolf validation omitted that override and resolved Warrior to 20 through CLI semantics. Explicit inclusion/level overrides can change provenance and IDs relative to those historical inputs, so compare freshly captured baselines rather than assuming an old result hash applies. Other combat defaults and the modeled pool remain visible in each record's effective context and source fingerprints.

```bash
BENCHMARK_OUT=/absolute/path/outside/repo
node benchmark-minions.mjs --help
node benchmark-minions.mjs --case current --runs 3 --timeout-ms 15000
node benchmark-minions.mjs --case warrior-mage --runs 3
node benchmark-minions.mjs --case warrior-mage --runs 3 --warmup 1
node benchmark-minions.mjs --case current --timeout-ms 120000
node benchmark-minions.mjs --case level20-wolf --runs 1 --timeout-ms 900000 > "$BENCHMARK_OUT/level20-wolf.jsonl"
node benchmark-minions.mjs --case level20-no-wolf --runs 1 --timeout-ms 900000 > "$BENCHMARK_OUT/level20-no-wolf.jsonl"
node benchmark-minions.mjs --case level20-wolf-warrior7 --runs 1 --timeout-ms 900000 > "$BENCHMARK_OUT/level20-wolf-warrior7.jsonl"
node benchmark-minions.mjs --case level20-wolf-hound --runs 3 --timeout-ms 900000 > "$BENCHMARK_OUT/level20-wolf-hound.jsonl"
node benchmark-minions.mjs --case level20-hound --runs 3 --timeout-ms 900000 > "$BENCHMARK_OUT/level20-hound.jsonl"
mkdir -p "$BENCHMARK_OUT/profiles"
node --cpu-prof --cpu-prof-dir="$BENCHMARK_OUT/profiles" benchmark-minions.mjs --case warrior-mage
```

Each sample runs sequentially in a fresh Node child process. `--warmup N` performs N identical comparisons in that child before timing one comparison, warming its runtime without retaining comparison caches across calls. The parent watchdog covers child startup, warmups and measurement until a result arrives; its default is **15,000 ms**. Exit **0** means every sample completed, **124** means a sample timed out, and **1** means an argument/process/calculation error; errors take precedence over timeouts. Longer deliberate completion attempts require an explicit timeout. Keep expensive benchmarks opt-in and run timing samples separately from tests, builds and other CPU-heavy work.

Output is one JSON record per sample (`schemaVersion: 2`), including exact planning options, journal/research/catalog fingerprints, catalog source/version, benchmark/calculator code fingerprints, runtime/hardware, warmup count and exit status. Complete records include comparison elapsed time, child lifetime wall time, CPU usage, memory before/after measurement, process peak RSS, work statistics, reference and top-ten details. Peak RSS is read at comparison completion and includes startup and warmups. `phaseMs.preparing` measures context preparation, `phaseMs.searching` reference discovery, and `phaseMs.ranking` ranking through utility decoration/completion. Per-scenario support/unit preparation occurs inside the two search passes, not just the initial preparing phase. These use the producer's existing forced stage boundaries and exclude child startup, warmups and answer serialization. Their sum can be slightly below the outer `elapsedMs` measurement.

`answer.resultSha256` retains the full comparison hash, including evidence and scenario diagnostics, excluding only nested `elapsedMs` fields. It is sensitive to traversal counters as well as answers. `answer.semantics` preserves the effective context, assumptions/evidence, reference maxima, completion, diagnostics and complete ordered rows with full-precision scores, canonical IDs/origins, resources and utility. It excludes aggregate statistics and the ranking traversal's scenario report. `answer.semanticSha256` hashes this portable output with recursively sorted object keys and unchanged array order. Use it to compare exact answers across traversal optimizations, alongside the explicit input/source fingerprints. It does not replace independent exhaustive checks of public enumeration or prove game accuracy. Keep the JSON record for field-by-field diagnosis when a hash differs.

Work counters retain the producer's meanings: `scenarios`, `feasibleScenarios`, `loadouts` and `countVectors` describe the final pass. `referenceCandidates` and `rankedCandidates` count emitted contenders in their respective passes, and `prunedBranches` sums both passes. These are not a count of every feasible configuration in the exhaustive domain.

Timeouts contain only child lifetime and the last **partial** progress/memory snapshot when available. They have no completed answer, reference, winners, final work totals or comparison elapsed time. Progress reports constructed contenders rather than all checked count leaves/pruned branches. The harness uses the same throttled progress callback as the browser; `progressEnabled` records this instrumentation. None of these diagnostic limits affect the production producer or write journal observations.

[Node CPU profiling](https://nodejs.org/api/cli.html#--cpu-prof) writes separate parent and child profiles on normal exit; match a record's `pid` to the profile filename. Inspect the child, since it performs the search. Timed-out children are killed and are not promised a flushed CPU profile. Use completing bounded cases for profiles, label their limited domains, and never extrapolate their timings into a claimed full-domain completion. Keep profiles and benchmark output outside the repository.

The [2026-10-10 phase samples](../REFERENCES.md#exact-search-benchmark-controls) use the explicit `level20-wolf` inputs in separate processes and the versioned Node Inspector API. Discovery runs `compareMinionOptions` until a diagnostic-only progress exception at about 30 seconds, then saves `Profiler.stop` in `finally`. Ranking runs `rankMinionCandidates` with the real Muster producer, seeding its reference callback from a completed same-input benchmark before sampling the ranking pass. Record the seed, source/input fingerprints, stop method and incomplete status. The ranking sample starts with a fresh cache/runtime rather than the production second pass's discovery-warmed state, and both profiles cover only early work. This bypass exists only in the external diagnostic script, never in production or the benchmark cases. Self time is dominated by repeated contribution/unit preparation in these samples. It does not prove that all such time is serialization or establish an end-to-end speedup. The samples remain separate from the complete unprofiled baselines.

### Late-game baselines — 2026-10-10

`poe2-dt8.1` records one complete, unprofiled cold-process sample per explicit late-game case. Runs are sequential, separate from this repository's tests/builds and the two CPU samples, with progress enabled, no warmups and a 900-second diagnostic watchdog. Node **v24.15.0**, V8 **13.6.233.17-node.48**, Linux **7.1.5-76070105-generic** x64, Intel Core **i5-13450HX**, **16** logical CPUs and **31.05 GiB** RAM. Other system build activity was present, so these are individual observations, not medians or a controlled speed ratio. Search implementation and game mechanics are unchanged.

| Case | Total seconds | Reference discovery seconds | Ranking + decoration seconds | Peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| `level20-wolf` | 690.473 | 325.486 | 364.983 | 809.309 |
| `level20-no-wolf` | 182.116 | 75.819 | 106.293 | 489.641 |
| `level20-wolf-warrior7` | 635.012 | 251.820 | 383.188 | 472.832 |

Totals include approximately 4 ms of initial preparation. Child lifetimes are **691.742 / 182.617 / 636.229 seconds**, including startup and result serialization/transfer. Every case completes both passes and returns ten compositions. The final passes report **32,294 / 10,680 / 32,294** scenarios respectively, all marked feasible. This does not establish a benefit from infeasible-scenario rejection at these budgets with Hound off. The [separate phase profiles](../REFERENCES.md#exact-search-benchmark-controls) support investigating repeated preparation first.

| Case | `reference.damage` | `reference.durability` | `reference.freezePressure` |
| --- | ---: | ---: | ---: |
| `level20-wolf` | 10370.427878065875 | 110395.38461538461 | 16406.376755999998 |
| `level20-no-wolf` | 10370.427878065875 | 91010.76923076922 | 16406.376755999998 |
| `level20-wolf-warrior7` | 10207.441614887814 | 72398.46153846153 | 16366.921955999998 |

These are the full-precision Average-mode reference maxima, not winner metrics or cross-case Score comparisons. All **30** saved rows replay through fixed Muster evaluation with identical IDs, metrics, Spirit and scenario context. Recomputed scores also match exactly. All **six benchmark tests** pass, including normalized late-game controls, semantic-hash sensitivity, fresh/warmed engine parity, timeout/error outcomes and source fingerprints. The default bounded benchmark completes, and `git diff --check` passes. Full website/build checks are outside this harness-only change.

| Case | `answer.semanticSha256` |
| --- | --- |
| `level20-wolf` | `40426ac666ad96150cc6fe551592a5088db136699748232092b9c29b317bc2b4` |
| `level20-no-wolf` | `b591415f93ccf9549edb48f18022f02c48dbbf5bd5d658a08cb0f4a570e303f8` |
| `level20-wolf-warrior7` | `c01f96815b30161e81d6d51f2fb6ccd031c7c3adba7c49d1345bb114b5eab9e5` |

All three records share these SHA-256 input/source fingerprints. Catalog version **1**, game target **0.5.5**, imported PoB commit **2450f2fc6ff5d35ace9b35bcd9d31e648ae9d7f1**. Source paths below are relative to `web/` unless prefixed with `../`.

```text
historical fixture 035a3b6cf613efbb7b01e965784a0941c794c129037e72c82ddd42e03464d402 (archived record)
../data/minions.yml        c66d7523127cf4fbee95c89c4ca3047d5a9dcbc7d42c28e16005db8d77433000
parsed planning_catalog   ccf1835b8a8347c368450f30e1a20dc54c57baae3fb6b9fea7245a0b962dc7d4
benchmark-minions.mjs      af6e647e5b68261781965cc64d9e7548d505eb1188629c9718f0331812e0843f
src/minion-budget.ts      0eb19fc656c54e7478bef0bca19d6f93dd54b9e6fde0020255a9eb423244bc28
src/minion-delivery.ts    46ce767cf3baa51aa947fd901fdf5dab4fd130b9db198756d608a56a1d8f893e
src/minion-planning.ts    bcea594001f4833a09703072d1138fc697a754a29a1af17c3c8d586bf660f40e
src/minion-search.ts      00e372467b89b8b24487e3458eb574cd524052a97904e88e7706e585902e52cd
src/minion-muster.ts      67101d5ad3cb7f95efed03d5b64b7e653093c111967d263190b0ea6ff2377056
src/minion-comparison.ts  19b9cff42fb741c3bace1f042777d32ea6ab8f18ddeee154c584764b16c03254
```

Complete JSON records, portable semantic outputs, profiles/metadata, replay script and summary are preserved outside the repository at `$BENCHMARK_ARCHIVE/2026-10-10-dt8.1/`, where `$BENCHMARK_ARCHIVE` denotes the local benchmark archive kept outside the repository. Temporary working copies existed only during measurement. Use the named-case commands above to reproduce inputs and retain the resulting JSON for field-by-field comparison. Three-run medians and before/after speed claims belong to subsequent optimization verification.

Replay all 30 archived rows against the current workspace without repeating the searches:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.1/verify.mjs
```

The replay reads records beside the script and prints its summary without changing files. It requires this workspace and its installed dependencies, but neither a particular working directory nor the temporary copies. The archived `profile.mjs` is the historical execution transcript, retaining its original `web/` working-directory requirement and temporary paths. Do not run it as a general profiling tool or overwrite the saved profiles.

### Prepared-loadout measurements — 2026-10-10

`poe2-dt8.2` reuses legal group loadouts and reference-specific ordering across scenarios/passes. The three complete, unprofiled measurements below use the same inputs, environment and harness as dt8.1, in sequential fresh processes with progress enabled, no warmups and the same 900-second watchdog. They run separately from this repository's tests, builds and profiles. Other system build activity remains present, so these are individual observations, not medians or a controlled speed ratio.

| Case | Previous total seconds | Prepared total seconds | Reference discovery seconds | Ranking + decoration seconds | Peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| `level20-wolf` | 690.473 | 33.978 | 21.483 | 12.490 | 478.746 |
| `level20-no-wolf` | 182.116 | 11.342 | 7.232 | 4.105 | 349.879 |
| `level20-wolf-warrior7` | 635.012 | 34.461 | 22.393 | 12.064 | 484.176 |

Initial preparation is **3.855 / 5.902 / 3.948 ms**, and child lifetimes are **35.188 / 11.860 / 35.742 seconds**. Peak RSS decreases in the first two observations and increases from **472.832 to 484.176 MiB** in the Warrior-7 case. None meets the epic's ten-second goal.

All three semantic **and full result hashes** match dt8.1 exactly, preserving full-precision references, ordered top tens, IDs/origins, evidence, utility, resources, scenario reports and traversal counters. Only elapsed fields are excluded by the full hash. All **30** archived rows replay through fixed evaluation with identical IDs, metrics, resources, scenarios and recomputed scores. A separate before/after capture preserves six bounded public regular/Muster streams, their reports/progress and eighteen comparisons covering every metric and both grouping modes. Existing independent exhaustive checks and changed-input/consumer-mutation regressions pass, including nullable inputs replaced with non-finite numbers. The complete suite passes **172 tests**, and the production build passes.

All measured source/input fingerprints remain those listed for dt8.1 except `src/minion-search.ts`, whose SHA-256 is `c97c4eb8a9c1a33f59bf527218b91646c22e0ac0e4aa450e0a4016b57f8be028`. Final records, bounded captures, replay script, summary and separate profile artifacts are under `$BENCHMARK_ARCHIVE/2026-10-10-dt8.2/`. `level20-wolf-pre-guard.jsonl` is an intermediate revision and is excluded from this table. The archived audit requires that measured source revision and the sibling dt8.1 archive:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.2/verify.mjs
```

Separate final-source Inspector profiles cover the complete discovery phase (**22.823 s**, stopped at the ranking boundary) and an independently seeded complete ranking phase (**13.459 s**, fresh cache/runtime). `contributionFor`, `unitFor` and `resourcesFor` each account for less than **0.5%** of self samples in both. Coarse cache-context serialization accounts for **24.63% / 40.69%**, and count-bound `maximum` for **32.96% / 2.27%**. These identify remaining costs, rather than extending this bead's scope. The [references](../REFERENCES.md#prepared-exact-search-loadouts) retain the seed, phase-coverage limits and distinction from dt8.1's partial early profiles. Profiling timings are excluded from the unprofiled table.

The ownership review restricts bound composition payloads to group/count values and forms the shared ordering key once per invocation. Its regression fails before the fix and passes afterward for both traversal paths. All **173 tests** and the production build pass. Three separate complete cold-process checks take **33.816 / 11.200 / 33.397 seconds**, with peak RSS **481.883 / 353.016 / 485.250 MiB**, and preserve both result hashes, all counters and all **30** fixed row/score replays. These remain single observations under ambient system activity, not a controlled speed comparison. Review records and `verify.mjs` are under `$BENCHMARK_ARCHIVE/2026-10-10-dt8.2-review/`, requiring the sibling dt8.2 archive and search SHA-256 `e7b940f7de96a43516c23d679ddf77a181579b04495a7e12ec8a8678a87f48d4`. The original measurements/profiles above retain their source hash and bytes. CPU profiling is not repeated for this ownership fix.

### Shared precomputation and cache contexts — 2026-10-10

`poe2-mfn` investigates reusable work across different inputs, rather than cached default armies. Full level-20 Wolf/Warrior-20 prototypes use sequential fresh processes, the same benchmark inputs and progress callbacks. They preserve both semantic and complete-result hashes, including scenario reports and counters, with elapsed fields excluded.

| Prototype | Total seconds |
| --- | ---: |
| Unchanged prepared search | 33.875 |
| Precomputed legal support lists | 34.255 |
| Compact group cache keys | 25.289 |
| Both | 25.232 |
| Compact keys using the existing `unitFor` builder | 24.730 |

The generated lists cover all eleven groups, retaining all support identities and recursive traversal order. Their JSON occupies **657,033 bytes**, or **36,122 bytes** gzip. Import/parse/transfer costs are excluded from the timings, so the list prototype has no demonstrated benefit even before those costs. Inclusive loadout preparation accounts for only **1.29% / 2.12%** of the preceding complete-phase profiles. Target-independent hit preparation is a smaller part. The broadly useful native tables already ship. No extra preload file, persistent result cache or preset army is published.

The implementation instead keys prepared groups by the current `unitFor` projection and the remaining count/Companion/reservation/support constraints. Full shared contexts, finite-number validation and numerical-miss keys remain. Group selection and provenance are read live. This removes repeated serialization of source notes and other unused group metadata for every scenario. Reusing the existing unit builder keeps its dependencies aligned with calculation.

These prototype timings are single observations under ambient system activity, not medians or a controlled speed ratio. Their RSS includes post-search hash serialization and is unsuitable for comparing search memory. Prototype sources, results and scripts are under `$BENCHMARK_ARCHIVE/2026-10-10-shared-precompute/`. The unchanged source is pinned to search SHA-256 `e7b940f7de96a43516c23d679ddf77a181579b04495a7e12ec8a8678a87f48d4`. Historical measurements above remain unchanged. The [references gate](../REFERENCES.md#shared-precomputation-scope) records why generated lists were rejected and the exact replacement dependency boundary.

Final production-source observations use the existing benchmark harness in sequential fresh processes, separately from tests/builds, with progress enabled, no warmups and a 900-second watchdog. Inputs, environment and all source fingerprints except `minion-search.ts` match the ownership-review records above. Ambient system activity remains uncontrolled.

| Case | Total seconds | Reference discovery seconds | Ranking + decoration seconds | Peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| `level20-wolf` | 24.439 | 16.735 | 7.700 | 482.121 |
| `level20-no-wolf` | 7.637 | 5.332 | 2.301 | 349.383 |
| `level20-wolf-warrior7` | 24.649 | 16.938 | 7.708 | 487.930 |

All three semantic and full result hashes match the ownership-review records, preserving scenario reports/counters as well as ordered results and references. All **30** top-ten rows replay through fixed evaluation and score recomputation. Six public streams retain their reports/progress byte for byte, and eighteen bounded comparisons retain every metric and both grouping modes. Another **24** bounded comparisons match the unchanged producer across levels 1/8/13/20, 100/500 Spirit, quality 0/20/23, different targets, efficiency, uptime and pools, including pack/Companion constraints and zero-present configured Reavers. Replay regressions also cover scope, pack status, root Companion legality and live metadata changes. All **174 tests** pass with no skips, the production build passes and whitespace checks pass. Verification uses TypeScript **6.0.3** and Vite **8.3.1**. No fresh CPU profile or three-run median is claimed. Wolf-on cases remain above the epic's ten-second target.

The final search SHA-256 is `bd95e561f3154efc59fe0d19f476cf055896a66f734a7c6915b1fb0af4536f12`. The same archive contains the final records, exact captures, broad replay, logs and source/input/environment summary. Replay its thirty rows against this pinned workspace and the sibling ownership-review archive with:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-shared-precompute/verify.mjs
```

### Early Companion rejection measurements — 2026-10-10

`poe2-dt8.3` rejects required-type subsets that force both Hound and Wolf Pack under the pre-1.0 one-Companion constraint. The 500-Spirit combined pool retains **53,908** feasible scenarios and skips **43,484** impossible scenarios before placement expansion and loadout preparation in each pass. Final-pass count vectors (**664**), loadouts (**54,928**) and emitted contenders remain unchanged. Summed pruned branches fall from **126,144,545** to **2,953,632** because impossible scenarios never enter traversal. This avoids **86,968** scenario searches across both passes, rather than claiming that each previously rebuilt uncached loadouts.

All cases use common engraving 20, bonus 0, quality 20, Ullr 0, enemy 85 and Average DPS, with explicit Warrior levels in the named presets. Measurements use sequential cold processes, progress enabled, no warmups and a 900-second watchdog, separately from tests, builds and profiling. Node **v24.15.0**, V8 **13.6.233.17-node.48** and the previously recorded hardware are unchanged. Before values are historical single observations. After values are three-run medians for the two Hound cases and single observations for the other controls.

| Case | Before seconds | After seconds | After runs | After peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| `level20-wolf-hound` | 158.282 | 35.798 | 3 | 610.426–615.332 |
| `level20-hound` | 21.973 | 21.804 | 3 | 480.445–484.203 |
| `level20-wolf` | 24.439 | 24.743 | 1 | 479.246 |
| `level20-no-wolf` | 7.637 | 8.855 | 1 | 353.055 |
| `level20-wolf-warrior7` | 24.649 | 30.624 | 1 | 486.270 |

The three combined-pool observations are **35.798 / 35.813 / 35.266 seconds**. Hound-only observations are **21.520 / 21.865 / 21.804 seconds**. The combined pool's earlier peak RSS was **809.367 MiB**. Ambient system activity is uncontrolled, with external Rust compilation observed during the final checks. Upward variation in single controls is retained here rather than claiming unchanged timing or a controlled speed ratio. The epic's ten-second target remains unmet.

A separate same-session `level20-wolf-warrior7` check takes **35.224 seconds** with the previous scenario preparation and **26.518 seconds** with current preparation, in sequential fresh processes. The diagnostic baseline changes only the Muster preparation import, reusing current calculation/search code. Both full result hashes match the archived control, and its additional **20** rows pass fixed evaluation and score replay. This supplies no consistent evidence of the apparent slowdown in the historical single comparison, but one pair under changing system activity cannot exclude small regressions or establish a controlled speed ratio. Variant sources, fingerprints and records remain in `paired-control.json` and its adjacent diagnostic scripts.

All nine complete comparisons preserve the exact semantic hashes and complete ordered output, including references, full-precision scores, IDs/origins, evidence, utility and resources. All **90** returned rows pass fixed evaluation and score recomputation. Hound-only and the three earlier controls also preserve their full result hashes, including scenario reports and counters. The combined pool's full result hash changes intentionally with private reports/counters. Six bounded public streams retain their full reports and progress byte for byte, and **42** bounded comparisons preserve every semantic field across all metrics and both ranking modes. An independent allocation oracle identifies exactly the removable scenarios in its bounded Companion domain. Replay tests cover zero Spirit/free roots, zero living availability, changed pack actors, changed Companion tags, shared types with non-Companion suppliers and disabled alternatives. A before/after bounded reproduction reduces **20** scenarios to **10** while retaining all **15** legal candidates.

A separate complete two-pass Inspector profile preserves both final result hashes. Non-overlapping self samples put count-bound `maximum` at **22.96%**, `cacheKey` at **20.97%**, scenario preparation at **0.37%** and `prepareLoadouts` at **0.014%**. This identifies remaining software costs without comparing profiled elapsed time with unprofiled samples or claiming call counts from samples. Broader joint Spirit pruning remains deferred.

All **175 tests** pass without skips, the production build/typecheck passes and whitespace checks pass. Raw records, bounded captures, replay scripts, complete profile, source/input fingerprints and logs are under `$BENCHMARK_ARCHIVE/2026-10-10-dt8.3/`. Search SHA-256 is `f42dc6e682a7bd481d61e3df6bf0384b76735fc75314bc95156a0ec645f0c69d`, and Muster SHA-256 is `87e1aa8a924058b4249134ce0fd01edec70aeeee7c1b4777578c04ccb6869c7b`. Reproduce verification against these sources and the unchanged sibling baseline archives with:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.3/verify.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.3/verify-bounded.mjs
```

### Shared-context batching measurements — 2026-10-10

`poe2-dt8.5` checks the complete combat/resource/support cache context once per comparison pass. Comparison first takes an owned structured clone of its prepared inputs, then uses checked scenario batches. Public standalone and existing exhaustive factory invocations retain their per-scenario checks. Group projections, policy validation, numerical contributions and traversal are unchanged.

Fresh before/after measurements use 500 Spirit, common engraving 20, bonus 0, quality 20, Ullr 0, enemy 85, Average DPS, Hound off and the explicit Warrior/Wolf choices in the named presets. All samples run sequentially in cold processes, with progress enabled, no warmup and the existing 900-second watchdog, separately from tests, builds and profiling. Node v24.15.0, V8 13.6.233.17-node.48 and the recorded hardware are unchanged. Ambient system activity is uncontrolled.

| Case | Before seconds | After seconds | Runs per revision | Before peak RSS, MiB | After peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| `level20-wolf` | 24.741 | 20.943 | 3 | 481.570–482.160 | 497.727–498.227 |
| `level20-no-wolf` | 7.681 | 6.533 | 1 | 348.820 | 365.992 |
| `level20-wolf-warrior7` | 28.408 | 21.291 | 1 | 487.582 | 505.047 |

Wolf/Warrior-20 before samples are **27.560 / 24.741 / 24.427 seconds**, and after samples are **20.943 / 21.185 / 20.778 seconds**. Its three-run median improves by **3.798 seconds**, approximately **15%**, in these observations. Both controls are singles. The batch call/result arrays retain additional objects, with approximately **17 MiB** higher peak RSS. This is a measured latency/memory tradeoff, not a universal performance guarantee. The ten-second epic target remains unmet.

The median after sample spends **4.887 ms** preparing, **14.822 seconds** discovering references and **6.115 seconds** ranking/decorating. All ten complete before/after comparisons preserve both semantic and full result hashes, including scenario reports and counters, with elapsed fields excluded. Every one of their **100** rows passes fixed evaluation and exact score replay. Six bounded public streams retain full output/reports/progress, and another **42** bounded comparisons match every field in all metrics and both ranking modes. Boundary tests cover changed combat/resources/support definitions, invalid non-finite replacements, pack/allowed-support replays, consumer ownership and caller edits during progress callbacks.

A separate complete Hound-off Wolf/Warrior-20 Inspector profile preserves both result hashes. All **1,590** `cacheKey` self samples (**7.96%**) come from group projections, with no sampled shared-context key work. Count-bound `maximum` accounts for **33.68%**, and `unitFor` for **2.46%**. The complete comparison phase takes **21.320 seconds** under profiling, while profile metadata elapsed time includes later hash handling. These values are excluded from the unprofiled table. The preceding complete profile used Hound and Wolf together, so its percentages do not establish a controlled before/after CPU ratio. Group-key reuse remains a separate proposal in **poe2-dt8.6**, followed by conditional **dt8.4**.

All **177 tests** pass with no skips, including native desktop/mobile Chrome, worker/browser/CLI/Copy agreement, cancellation and semicolon-free website copy. Production build/typecheck and whitespace checks pass.

Before sources are pinned to `cbd1f30`. Input and other calculation/harness fingerprints match across revisions. After SHA-256 fingerprints are:

```text
src/minion-search.ts      8ad7e1192e1ed1d15da84cfde89236e4654122572b0f0fd426ffb423e6abcfca
src/minion-muster.ts      455d2e0d1b219d45aa7588a0f721880459579d6b0c080bffb0597f79bef1e43b
src/minion-comparison.ts  d5598c396e92a27b5d80d3e594c28bee96498e1a1eca13d77afec311dd321959
```

Raw before/after records, phase timings, full fingerprints, bounded comparison hashes, replay scripts and summary are under `$BENCHMARK_ARCHIVE/2026-10-10-dt8.5/`. The [references gate](../REFERENCES.md#shared-cache-context-per-comparison-pass) records the ownership proof, technical sources and scope. Replay the completed records against their pinned current sources with:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.5/verify.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.5/bounded-replay.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.5/broad-replay.mjs
```

### Group-projection reuse measurements — 2026-10-10

`poe2-dt8.6` separates each group's unchanged content projection from its scenario multiplier and allowed/fixed supports. Owned comparison batches validate the base once per selected group, with a fresh group lookup on every batch. Ordinary factory calls retain content checks on every invocation. The base uses `unitFor` itself, rather than a second list of numerical dependencies. Policy validation, finite-number guards, numerical-miss keys, provenance and traversal remain live.

A verified invalidation defect is also corrected: an omitted contextual multiplier and explicit 1 formerly shared a prepared key, although only the supplied multiplier resolves contextual support legality. The scenario key preserves that distinction. An extended regression fails on the preceding implementation and passes afterward. Actual comparison Muster multipliers exceed 1, so the recorded comparison domain is unaffected by this correction.

Fresh before/after samples use the same explicit named presets as dt8.5: 500 Spirit, engraving 20, bonus 0, quality 20, Ullr 0, enemy 85, Average DPS, best supports per composition and Hound off. Processes are cold and sequential, with progress enabled, no warmup and a 900-second watchdog, separately from tests/builds/profiling. Runtime remains Node v24.15.0 and V8 13.6.233.17-node.48 on the recorded Intel Core i5-13450HX machine. Ambient system activity is uncontrolled.

| Case | Before seconds | After seconds | Runs per revision | Before peak RSS, MiB | After peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| `level20-wolf` | 20.945 | 19.400 | 3 | 498.438–501.668 | 497.980–503.637 |
| `level20-no-wolf` | 6.559 | 6.000 | 1 | 362.723 | 367.234 |
| `level20-wolf-warrior7` | 22.288 | 19.650 | 1 | 505.633 | 506.637 |

Wolf/Warrior-20 before samples are **20.945 / 21.127 / 20.757 seconds**, and after samples are **19.891 / 19.314 / 19.400 seconds**. The median improves by **1.545 seconds**, approximately **7.4%** locally. Both controls are singles. Median peak RSS in the primary case is **498.836 / 503.309 MiB**, with overlapping sample ranges. No memory saving or universal timing ratio is claimed. The ten-second epic target remains unmet.

A separate complete Hound-off Wolf/Warrior-20 Inspector profile preserves both result hashes. Across **18,517** self samples, `cacheKey` is **5.05%**, `unitFor` **0.11%** and count-bound `maximum` **37.33%**. Key samples come from per-group preparation, which still checks scenario keys. These proportions identify remaining work rather than establish an elapsed-time ratio. The profiled comparison takes **19.708 seconds**, excluded from the timing table. Profile metadata elapsed time also includes later hash processing. The larger composition-first investigation in **dt8.4** remains conditional, with count-bound work the strongest measured target.

The median after sample spends **4.417 ms** preparing, **13.957 seconds** discovering references and **5.438 seconds** ranking/decorating. All ten complete comparisons preserve semantic and full result hashes, including reports/counters, with elapsed fields excluded. All **100** top-ten rows pass fixed evaluation and score replay. Six public regular/Muster streams preserve complete output/reports/progress, and **42** bounded comparisons preserve full output across all metrics and both grouping modes. Expanded replay coverage includes profiles, levels, quality, Spectre status, presence, impact radius, free counts, pack status, Companion legality, reservation scope, support policies, multiplier resolution and live provenance.

All **60** focused search/Muster/comparison tests and all **177** full-suite tests pass without skips. Native desktop/mobile Chrome, worker/browser/CLI/Copy parity, cancellation, saved inputs and semicolon-free website copy are covered. Production build/typecheck and whitespace checks pass.

The before revision is the completed uncommitted dt8.5 implementation, with search SHA-256 `8ad7e1192e1ed1d15da84cfde89236e4654122572b0f0fd426ffb423e6abcfca`. Only the search calculation-source fingerprint changes. After fingerprints are:

```text
src/minion-search.ts      8d250a45e194ecb72632c410492ef6508476c82f9b3afa862bc4689c5737e6a7
src/minion-muster.ts      455d2e0d1b219d45aa7588a0f721880459579d6b0c080bffb0597f79bef1e43b
src/minion-comparison.ts  d5598c396e92a27b5d80d3e594c28bee96498e1a1eca13d77afec311dd321959
```

Input/harness/remaining calculation fingerprints, complete answers, phases, memory and semantic/full hashes are in `$BENCHMARK_ARCHIVE/2026-10-10-dt8.6/`. The [references gate](../REFERENCES.md#group-projections-within-a-scenario-batch) records the dependency proof and verified defect. Replay the completed records against their pinned current sources with:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.6/verify.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.6/bounded-replay.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.6/broad-replay.mjs
```

### Configured-type composition measurements — 2026-10-10

`poe2-dt8.4` removes repeated placement-specific count searches from private bounded comparison. Every nonempty count composition belongs to exactly one configured-type context. Its ordinary and independently validated Muster supports share count traversal, with the context's multiplier applied before mitigation. Selecting supports determines the actual placement and canonical candidate origin. The empty army retains a regular context and ordinary preflight diagnostics. Public exhaustive enumeration and ordinary factory calls keep their existing traversal.

Fresh cold before/after processes use the explicit named presets: 500 Spirit, engraving 20, bonus 0, quality 20, Ullr 0, enemy 85, Average DPS, best supports per composition and Hound off. Each process runs sequentially with progress, no warmup and a 900-second watchdog, outside tests/builds/profiling. Before is `fd45427`. Node v24.15.0, V8 13.6.233.17-node.48 and the recorded Intel Core i5-13450HX machine match. Ambient desktop/system activity is uncontrolled.

| Case | Before seconds | After seconds | Runs per revision | Before peak RSS, MiB | After peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| `level20-wolf` | 19.196 | 1.365 | 3 | 498.609–503.203 | 219.977–223.305 |
| `level20-no-wolf` | 5.980 | 0.864 | 1 | 366.863 | 210.367 |
| `level20-wolf-warrior7` | 19.292 | 1.334 | 1 | 503.832 | 222.082 |

Primary before samples are **19.196 / 19.180 / 19.267 seconds**, and after samples **1.353 / 1.365 / 1.382 seconds**. The three-run median is about **14× faster locally**. Median peak RSS is **499.590 / 221.340 MiB**. Controls are singles. All three prescribed cases meet the ten-second target on this machine, without claiming a universal bound for other inputs or hardware.

The median after sample spends **6.275 ms** preparing, **0.992 seconds** discovering references and **0.367 seconds** ranking/decorating. The primary and Warrior-7 final passes report **512** type contexts instead of **32,294** placement scenarios, and no-Wolf **256** instead of **10,680**. `feasibleScenarios`, loadouts, count vectors, pruning and progress describe the changed private traversal. Complete-result hashes intentionally differ across algorithms. Semantic hashes match, including complete ordered candidates, IDs/origins, evidence, utility, references, scores, resources and global diagnostics. Every one of the **100** saved top-ten rows from ten completed comparisons replays exactly through fixed evaluation and scoring.

Six public streams retain candidates, reports, counters and progress. Another **66** bounded comparisons retain full semantics across all metrics and both modes, including zero/unknown Spirit, absent or incompatible Muster, pack/Companion conflicts, dead configured types, shared Spectres, mixed defenses, quality, uptime and nonlinear kill-before-Freeze control. Twelve invalid fractional-Spirit calls retain rejection. A permanent allocation-level regression compares complete private emissions with the independent public producer, proves unique context membership, checks rejected-bound feasibility/progress and reuses factories across input/type/support changes. Context-policy guards reject unsupported fixed multipliers/supports or allowed groups outside the declared types. Ordinary/Muster equivalence classes stay distinct even at zero output.

All **178 tests** pass without skips, including native desktop/mobile Chrome, worker/browser/CLI/Copy parity, cancellation, stale inputs, persistence and semicolon-free website text. The final targeted context/cache checks, production build/typecheck and whitespace checks pass.

A separate complete two-pass Inspector profile preserves the after semantic and full-result hashes. It contains **1,289 self samples**, with count-bound `maximum` **24.13%**, `contributionFor` **7.29%** and `unitFor` **4.58%**. The profiled comparison reaches completion in **1.296 seconds**, excluded from the unprofiled table. Sample percentages describe remaining work, not a controlled before/after CPU ratio. The short recording limits precision and does not justify another optimization after the target is met.

Only search and Muster calculation-source fingerprints change. After SHA-256 fingerprints are:

```text
src/minion-search.ts      6308d4e0e4f9cb50892d130fa52a4459818a95e3e7a22bcb020dc76df49076b2
src/minion-muster.ts      a74906127610a75ffa43480fc485251b55af07848f6daa09ad1c0e859fd143d4
src/minion-comparison.ts  d5598c396e92a27b5d80d3e594c28bee96498e1a1eca13d77afec311dd321959
```

The [references gate](../REFERENCES.md#composition-search-within-configured-type-contexts) records the partition proof and unchanged mechanics limits. Original before sources, all inputs/source fingerprints, completed records, row/semantic/public-stream replays, profile and validation logs are archived under `$BENCHMARK_ARCHIVE/2026-10-10-dt8.4/`. Replay against the pinned sources with:

```bash
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.4/verify.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.4/bounded-replay.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.4/broad-replay.mjs
node $BENCHMARK_ARCHIVE/2026-10-10-dt8.4/edge-replay.mjs
```

### Recorded exact-search measurements — 2026-10-07

These historical measurements precede the configured-type Muster correction in `poe2-k2s.14`. The `presence` case then excluded zero-present Warriors from Muster credit, so its answer and timing do not describe the corrected model. One completed cold-process sample on 2026-10-08 took **5.246 seconds** for comparison and **5.386 seconds** for child lifetime, with 374 feasible scenarios and ten results. This single sample does not establish a median or a comparative speed claim. The bead records its result fingerprint.

Node **24.15.0**, Linux x64, Intel Core i5-13450HX (16 logical CPUs), 31.05 GiB RAM. Each row contains three sequential samples in fresh child processes, separate from tests/builds. Warmed samples use `--warmup 1`; peak RSS includes startup and warmup.

| Case | Measurement | Median seconds | Median peak RSS, MiB | Watchdog per sample |
| --- | --- | ---: | ---: | ---: |
| `current`, 344 Spirit, Hound off | Cold process | 2.847 | 150.000 | 60 s |
| `current`, 344 Spirit, Hound off | Warmed runtime | 2.693 | 191.230 | 60 s |
| `variants`, 344 Spirit | Cold process | 2.359 | 150.305 | 60 s |
| `hound`, 344 Spirit | Cold process | 11.266 | 190.949 | 60 s |
| `large`, 500 Spirit | Cold process | 3.949 | 185.652 | 60 s |
| `presence`, 344 Spirit, mixed availability | Cold process | 1.841 | 147.066 | 60 s |
| `warrior-mage-lightning`, 100 Spirit | Cold process | 0.151 | 118.613 | 60 s |

All 21 samples completed with explicit presence inputs and separate raw/available capacity reporting. The full-catalog Hound-off grouped case meets the **≤10-second median** target; Hound-on takes longer. Cold grouped samples took 2.853, 2.832 and 2.847 seconds; warmed samples took 2.683, 2.699 and 2.693 seconds. The preceding count-first-only implementation at `d14f76f` measured 2.680 seconds cold and 2.479 seconds warmed. Reproduce them with `--case current --runs 3 --timeout-ms 60000` and `--case current --runs 3 --warmup 1 --timeout-ms 60000`. Side-case rows use their named case, `--runs 3 --timeout-ms 60000`. The `presence` row uses the full eligible roster and explicit marginals defined in the case table; it retains the same target and scoring policy.

One pre-change completion at commit `1d0cca0` took 318.603 seconds with 290.902 MiB peak RSS under a 600-second watchdog. Other checks overlapped part of that sample, so it does not establish an isolated speed ratio. Its global references and recorded numeric answers were retained by `d14f76f`. Presence revalidation matches that commit’s references, ranked allocations/supports, metrics, resources, scenarios and every previous score/detail field in all six baseline cases. Comparisons strip only the appended presence/basis fields from IDs and the additional capacity report; the literal IDs and full fingerprints therefore change. The catalog and baseline numerical inputs are unchanged. Count-first traversal avoids repeated bound setup and exposes the composition cutoff throughout support prefixes. Reusing that traversal for variants reduced a 30-second diagnostic timeout to the completed variant measurements above; the timeout supplies no completed baseline answer.

Each case's three final samples have identical full result fingerprints, including evidence, scenario diagnostics and traversal statistics. The grouped case visits 374 feasible scenarios, reaches 5,189 numeric leaves and constructs 43 reference / 5,189 ranking contenders. Bounded exhaustive parity, resource ownership, rounded ties, progress, worker cancellation/input changes and browser/CLI agreement pass in the 112-test suite; the production build passes. Presence revalidation JSON/summary records remain outside the repository; the `poe2-k2s.5` completion comment records inputs and paths. Earlier traversal records also remain outside the repository.

## Tier-8 Spirit skill comparison — 2026-10-04

Comparison of Tier-8 persistent Spirit skills for summoners evaluating automatic utility alongside persistent minions. Curse benefits and triggered payloads remain outside the optimizer's scored metrics unless noted.

| Skill | Base Spirit | Behavior and fit |
| --- | ---: | --- |
| [Wolf Pack](https://poe2db.tw/us/Wolf_Pack) | 60 per pack | Four physical melee Wolves at gem levels 7–12 before quality. Attacks automatically and occupies the default Companion slot (in Content Update 1.0.0 `L736`, Infernal Hound is not a Companion and can coexist with Wolf Pack). More bodies do not establish better damage or survival than displaced casters. |
| [Barrier Invocation](https://poe2db.tw/us/Barrier_Invocation) | 30 | Builds Energy when enemy hits damage the player's ES; manually activating it triggers socketed spells. It grants no barrier itself. Requires ES hit intake and manual activation. |
| [Cast on Minion Death](https://poe2db.tw/us/Cast_on_Minion_Death) | 30 | Automatically builds Energy from persistent minion deaths and triggers socketed spells at the threshold. Cannot socket spells that create minions, so it is not an automatic summoning engine. Utility payloads trigger only when minions die. |
| [Blasphemy](https://poe2db.tw/us/Blasphemy) | 60 per curse | Applies socketed curses automatically in an aura around the player. Gem level 8 gives 47% less curse magnitude before other modifiers; this convenience has a substantial reservation and strength cost. |

The pack counts as **one Companion** regardless of how many Wolves it contains. The default limit is one Companion, and in Content Update 1.0.0 (`L736`) Infernal Hound is not a Companion, so Wolf Pack and Infernal Hound can coexist in the same army (and opt-in Loyal Pack grants 3 Infernal Hounds total sharing one skill setup at 0 Spirit). Bones of Ullr's efficiency applies only to skills creating **Undead** minions, so its discount does not apply to Wolves or these curse/trigger reservations. Blasphemy and trigger skills have no undead-summoning function. [Companion rules](https://poe2db.tw/us/Companions), [Infernal Hound tags](https://poe2db.tw/us/Summon_Infernal_Hound), [Bones of Ullr modifier](https://poe2db.tw/us/Bones_of_Ullr).

[Enfeeble](https://poe2db.tw/us/Enfeeble) reduces cursed enemies' damage; [Elemental Weakness](https://poe2db.tw/us/Elemental_Weakness) reduces elemental resistances for elemental minions such as Frost Mages and Lightning Wraiths. Blasphemy affects enemies near the **player**, not enemies merely near a minion. Keep the actual curse gem sufficiently leveled for its enemy-level limit. Extra-curse sources permit an additional curse, though each Blasphemy curse adds another 60 base Spirit. Any curse, trigger, or meta-skill reservation reduces the Spirit available for persistent minions, and non-minion utility effects remain outside the optimizer's numeric ranking (the opt-in Wolf Pack basic-attack model above estimates only Wolf Pack's melee output).
