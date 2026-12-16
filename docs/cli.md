# CLI estimator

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
- `--stage ID` — Apply one of the four editable starting progression-stage assumptions (`early-campaign`, `late-campaign`, `early-maps`, or `endgame`), populating Gem level, `+ Minion skill levels`, Total Spirit, and Rattling Sceptre (`2` free Warriors) with zero hidden modifiers.
- `--objective MODE` — Select the score Priority: `balanced` (default), `dps`, `dpsControl`, or `defensive`.
- `--support-variants` — Rank alternative support loadouts for the same minion composition instead of keeping only the best support set per composition.
- `--area-levels` — Print an absolute `Power: area level N` headline (with limiter and low-medium confidence monster-DPS note) plus an area-level kill-time, discrete-hit cadence/overkill, and baseline minion hold-time table (offence and minion pool only) for each ranked lineup.
- `--rare-kill-seconds N` — Set the Rare kill-time target in seconds (`0.5`–`120`, default `5`) used by `--area-levels`.
- `--hold-seconds N` — Set the Minion hold target in seconds (`1`–`600`, default `30`) used by `--area-levels`.
- `--map-ele-res N`, `--map-life N`, `--map-ailment N`, `--map-crit-red N`, `--map-dmg N`, `--map-speed N`, `--map-extra-dmg N` — Apply optional pinned `1.0.0.1` Waystone map modifiers (`0` by default) to DPS, Freeze, kill time, discrete cadence, holding time, and Power level.
- `--boss-preset ID` — Target one of the 8 pinned PoE2 `1.0.0.1` endgame boss presets (`map-boss-t15`, `map-boss-t16`, `arbiter-of-ash`, `xesht`, `olroth`, `king-in-the-mists`, `trialmaster`, or `zarokh`) and print Boss kill time, discrete hits, Armour Break time, and low-confidence boss hold readouts.
- `--target-chaos-res N` — Override target effective Chaos resistance (`-100` to `100`, default `0` or the active boss preset's Chaos resistance) for Poison Chaos DoT, Corrosion Armour Break speed, and Chaos hits such as Lich Unholy Might without affecting elemental resistances or Freeze.
- `--rage-mode MODE` — Switch Rage supports between `ramped` (default, hit-by-hit over the fight horizon) and `steady` (flat 30 Rage).

Diagnostic scripts in `web/` include `node benchmark-minions.mjs --help` for opt-in performance benchmarks and `node minion-responsiveness.mjs` for theoretical equal-DPS action-timing checks.

See [Commands and local development](commands.md) for local setup and test commands, and [Calculation reference](minion-options.md) for the full planning overrides schema and share-link format.
