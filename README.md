# Summoner of Exile

PoE2 Minion Calculator

Summoner of Exile (formerly Path of Summoner) is a minion setup calculator for Path of Exile 2 summoners who want to get the most out of their Spirit budget. Enter your Spirit, gem level, and the minion gems you have, and it ranks the strongest minion lineups by damage, Freeze, and durability using level-scaled game data. Use the calculator directly at [summoner-of-exile.vercel.app](https://summoner-of-exile.vercel.app) with no install, or run the same exact search from the command line.

![Ranked minion lineups in Summoner of Exile](docs/ranked-lineup.png)

- **Exact Spirit search** across 21 modeled minions, companions, and Spectres with 42 support gems, finding the strongest mix without guesswork.
- **Real constraints built in** for gem levels, owned uncut skill and support gems, support attribute limits, sceptre bonuses, unique items, and reservation passives.
- **Clear area-level and boss estimates** showing kill times, minion holding time, Waystone map modifiers, and whether a lineup holds its rank when combat assumptions change.
- **Check your current army** in the on-page sandbox, or copy your setup directly to a share link, Path of Building PoE2 code, or GGG `.build` file.
- **Built-in minion and support wiki** with level-by-level Spirit costs, scaling tables, legal supports, official in-game support recommendations, and a plain-English player guide.

## Run it locally

```sh
cd web
npm install
npm run dev
```

See [docs/commands.md](docs/commands.md) for test, build, and data commands, and [docs/cli.md](docs/cli.md) for the command-line estimator.

## Links

- **Live calculator:** [summoner-of-exile.vercel.app](https://summoner-of-exile.vercel.app)
- **Player guide:** [Player guide](https://summoner-of-exile.vercel.app/wiki/guide/)
- **Static minion and support wiki:** [summoner-of-exile.vercel.app/wiki/](https://summoner-of-exile.vercel.app/wiki/)
- **For tool developers:** [PoB2 export, share-link parameters, planning files and data provenance](https://summoner-of-exile.vercel.app/wiki/developers/)
- **Developer docs:** [docs/commands.md](docs/commands.md), [docs/cli.md](docs/cli.md), [docs/data-provenance.md](docs/data-provenance.md), [docs/minion-options.md](docs/minion-options.md)
- **Mechanics and evidence audit:** [REFERENCES.md](REFERENCES.md)
- **Contributing and issue forms:** [AGENTS.md](AGENTS.md), [.github/ISSUE_TEMPLATE/](.github/ISSUE_TEMPLATE/)

## Licence

The code is released under the [MIT License](LICENSE).

Path of Exile, its game data, skill and monster names and icons belong to Grinding Gear Games. Summoner of Exile is a free fan project and is not affiliated with or endorsed by Grinding Gear Games.
