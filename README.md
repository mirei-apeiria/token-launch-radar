# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mirei-apeiria/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mirei-apeiria/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks the protocols that record no token yet by what their launch would be worth, and tells you how to farm each one. The valuation is peer-calibrated, not hand-waved: the sealed DefiLlama snapshot itself contains 100+ protocols that already trade, and each pre-token protocol is priced at the market-cap / TVL multiple the market already pays its category's live peers (median, shrunk toward the global median, and only trusted with three or more peers), adjusted for its 7-day TVL momentum and for how long it has run with no token recorded. Wrapped, staked and bridged products of tokens that already trade are excluded at every size, so size alone never tops the board. The board covers all 40 watchlist protocols plus 109 early-radar rows the watchlist rule left out, 149 rows in all, each with a five-step farm plan that names its cost, its time, its total budget and the specific risk to watch. The static dashboard renders with no network: a sortable, filterable board, a detail view per protocol that shows every factor behind its number (and recomputes it in the page), and the live comp table the multiples come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only. The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory; open `dashboard/index.html` from there to use the radar.

---

<sub>Entered on [make.fun](https://make.fun/?ref=7c79hra0&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
