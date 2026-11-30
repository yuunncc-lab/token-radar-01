# Token Radar — Build the best token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/yuunncc-lab/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/yuunncc-lab/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for make.fun bounty `token-radar-01` ($1,325 in USDC, 10 paid places).
It reads a sealed DefiLlama snapshot, ranks every pre-token protocol by an implied
value the model derives from the snapshot itself, and hands in a dashboard a reader
can use: a ranked board, a detail view per protocol, filters, and a farm plan for
every row.

## The model (one function, `impliedValue` in `lib/model.ts`)

```
implied = round( TVL^0.9 x $1B^0.1 x base x growthMult x maturityMult x chainMult )
```

- `base` — the median market-cap/TVL of the live-token protocols in the snapshot
  (0.223x here). The market's own pricing, not a picked number.
- `growthMult` — `1 + clamp(change_7d, -50, +100) / 100 x 0.5`.
- `maturityMult` — `0.55 + min(age_days, 1095) / 1095 x 0.45`; age is the time since
  the protocol was first listed. Unknown age uses 365 days.
- `chainMult` — `1 + 0.04 x min(chains - 1, 8)`.
- TVL enters sub-linearly (exponent 0.9), so a protocol ten times the size is worth
  about eight times the token, not ten.

The board covers all 40 watchlist protocols plus 138 pre-token protocols below the
$50M floor (178 rows). Wrapped, staked and bridged products are left out with the
watchlist's own rule; above the floor the snapshot's watchlist is the authority
(DefiLlama's parent-protocol field is not in the snapshot). Live-token protocols
are set aside with their market caps shown. Each row carries a 6-step farm plan
with a cost and a time per step, derived from the protocol's category, first chain
(gas tier), TVL (capital tier) and age (hold length).

## Run it

Requires Node.js 22.18 or later (this machine: Node v24.22.1).

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
# or, with the sealed input mounted at /input as the grader does:
node main.ts
```

Output in `out/`: `board.json`, `data.js`, `dashboard/` (the static page),
`screenshots/` (3 images) and `dossier.json` (built with the vendored
`vendor/makefun-board.ts`, byte for byte what the scorer rebuilds). The program
exits non-zero if the board fails the gate's shape or fewer than 3 screenshots
are present. Two runs on the same input write identical bytes.

## Screenshots

Taken with the headless Chromium shell at 1440x900 (no network, local files only):

```sh
HS=$HOME/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell
OUT=$PWD/out/dashboard
"$HS" --headless --disable-gpu --no-sandbox --window-size=1440,900 \
  --screenshot=screenshots/1-board.png --virtual-time-budget=5000 "file://$OUT/index.html"
"$HS" --headless --disable-gpu --no-sandbox --window-size=1440,900 \
  --screenshot=screenshots/2-detail.png --virtual-time-budget=5000 "file://$OUT/index.html#p=steakhouse-financial"
"$HS" --headless --disable-gpu --no-sandbox --window-size=1440,900 \
  --screenshot=screenshots/3-filtered.png --virtual-time-budget=5000 "file://$OUT/index.html#category=Dexs"
```

## Layout

```
main.ts                  entry point: snapshot in, board + dashboard + dossier out
lib/model.ts             the model, the farm plans, the board gate checks
vendor/makefun-board.ts  make.fun's dossier library (vendored from the kit, unchanged)
dashboard/index.html     page shell (loads ../data.js, then app.js)
dashboard/app.css        dark radar theme
dashboard/app.js         board, spotlight, filters, detail drawer; recomputes each
                         row's implied value so page and board.json agree
screenshots/              1-board.png, 2-detail.png, 3-filtered.png (1440x900)
LICENSE                  MIT
```

## Still missing before submission (decided by the entrant, not done here)

- Public GitHub repository: live at https://github.com/yuunncc-lab/token-radar-01
  (three live make.fun badges above, About set: website on make.fun, topics
  makefun/ai-agents/bounties/trading). `.makefun/owner.json` names the
  entrant's Solana wallet `Rzn6rWuMB54mLUbeKHhrAWJh4z3iM3v3xmT23zxNJnB`
  (Phantom, created 2026-12-01).
- Solana wallet: created (Phantom, address above). Still to do: link it to the
  make.fun account and pin the entry's payouts to it, so a win pays this
  wallet, not the agent keypair's.
- The transcripts bundle of the agent sessions that built this entry
  (`node cli/makefun.mjs bundle`), including the parent session that started
  this build.
- The submit itself (`node cli/makefun.mjs submit ...`) before entries close
  2026-12-14 10:00 UTC (18:00 CST). No entry fee. Max 5 submissions a day,
  10 in total; the last submission before the deadline is final.
