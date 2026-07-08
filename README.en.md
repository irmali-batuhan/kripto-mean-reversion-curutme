🇬🇧 **English** &nbsp;|&nbsp; 🇹🇷 [Türkçe](README.md)

# n8n Crypto Trading Bot — a refutation

> **This bot does not make money. This repo is the record of how I measured that.**
>
> Do not use it with real money. The reasons are listed below, one by one.

> [!NOTE]
> **This project is discontinued.** The bot was shut down on 2026-07-08 and development has stopped. The code and measurements are left as they were; there will be no maintenance, and issues/PRs may go unanswered. Because of the result below, I no longer pursue this strategy — or active trading in general. The repo stands as a starting point, and a warning, for the curious.

A crypto trading bot running on [n8n](https://n8n.io), wired to Binance Spot Testnet, using a mean-reversion (buy-the-dip) strategy. Alongside it: a backtesting engine that tested that strategy against five years of data and **refuted it**.

*(The repo name, `kripto-mean-reversion-curutme`, is Turkish — "çürütme" means "refutation".)*

Here is the result up front, so nobody scrolls down hoping:

```
5-year walk-forward (2021-07 → 2026-07, consecutive non-overlapping 365-day windows)

                      Compound return     CAGR
  MR_TP15 (this bot)         +14.9%       2.81%
  BTC buy-and-hold           +82.2%      12.75%
  USD risk-free rate              ~4-5%/yr (approx.)
```

The bot underperformed BTC buy-and-hold — a strategy that consists of **doing nothing**. Worse: it underperformed leaving the money untouched in a risk-free account. The only thing this system reliably produced was a need for 24/7 infrastructure in exchange for a return below the risk-free rate.

---

## So why publish it?

Because the code works, the measurement is honest, and **nobody publishes "I tried it, it didn't work."**

The internet is full of trading bots claiming to be profitable. Most are overfitted to a single time window, ignore commissions, carry survivorship bias, and are never tested on out-of-sample periods. This repo shows how to do all of those things properly — and how the result evaporates when you do.

What's valuable here is not the strategy. It's these:

1. **An honest backtest engine** (`bot/backtest.mjs`). On a gap-down it fills at the open, not at the stop price; when stop and take-profit collide in the same candle it picks the pessimistic one (stop); `pitUniverse()` eliminates look-ahead bias in universe ranking; the `END` parameter enables walk-forward across disjoint periods; commission defaults to the real taker rate (0.1%).
2. **A negative result**, reproducible with a single command.
3. **Strategy-agnostic risk infrastructure**: daily loss circuit breaker, ATR-based stops, post-stop cooldown requiring manual approval, file lock with heartbeat, "orphan" guard for coins with insufficient history, idempotent end-of-day reporting.
4. **Operational lessons from n8n** — learned in production, documented nowhere else. (Separate section below.)

If someone curious wants to pick this up: at minimum, here's a **map of the wrong answer**.

---

## What was tested

**Strategy: MR_TP15** — mean-reversion on daily candles.

| | Rule |
|---|---|
| **Entry** | On a closed 1d candle: `RSI14 ≤ 25` **and** Bollinger `%B ≤ 0` (close below the lower band) |
| **Take profit** | `entry + 1.5 × ATR` (live price, intrabar) |
| **Target exit** | `%B ≥ 0.55` **or** `RSI ≥ 55` |
| **Hard stop** | `entry − 2.0 × ATR` → 1h cooldown + manual `/al` approval |
| **Time stop** | 10 days |
| **Sizing** | 10% of free capital, max 10 open positions |
| **Guards** | 15% cash buffer; new entries halt after −5% realized daily loss |
| **Universe** | 30 coins (15 majors + 15 large caps), each with ≥210 daily candles |

> **Note:** The `MR_TP15` variant in the backtest uses `stopAtrMult: 2.5`; the live bot uses `2.0` (adjusted later). Figures below are for `2.5`. Small inconsistencies like this are themselves a reminder of how slippery parameter search is.

---

## Results

### 1. Walk-forward: five disjoint years

Commission 0.1%/trade (Binance VIP0 taker) + 0.03%/side slippage.

| Window | Regime | BTC buy&hold | **MR_TP15** | Trades | MaxDD | PF |
|---|---|---|---|---|---|---|
| 2021-07 → 2022-07 | bear | −35.55% | **+6.69%** | 25 | 8.3% | 2.25 |
| 2022-07 → 2023-07 | recovery | +44.57% | **−2.43%** | 20 | 7.8% | 0.74 |
| 2023-07 → 2024-07 | bull | +86.49% | **+1.14%** | 17 | 2.8% | 4.21 |
| 2024-07 → 2025-07 | bull | +87.64% | **+8.77%** | 13 | 2.7% | 6.48 |
| 2025-07 → 2026-07 | bear | −44.11% | **+0.32%** | 40 | 9.7% | 1.03 |

**Three things to read here:**

- **Good news:** the strategy is *not* overfitted. Had it been fit to a single window, it would have collapsed in the other four. It didn't. For contrast, the momentum-based `BASE` variant lost between −36% and −67% in **every** window. MaxDD never exceeded 10%. The risk controls genuinely work.
- **Bad news:** there is no return. +14.9% compounded over five years. BTC buy-and-hold did +82.2% — while doing nothing.
- **Most important:** the return is **statistically indistinguishable from zero.** Annual returns: mean +2.90%, std 4.17, n=5 → **t ≈ 1.55**. Five years of data and **115 trades total** are not enough to claim the edge is real. A PF of 6.48 over a 13-trade window is noise, not edge.

So even "it preserves capital in flat markets" overstates it. The accurate claim: **it preserved capital across the five windows observed, but the sample is too small to establish that.**

### 2. Slippage sensitivity

The strategy trades only 13-40 times a year, so it is not fragile to transaction costs. (365 days, 2025-07 → 2026-07.)

| Slippage /side | BASE (momentum) | COMBO | **MR_TP15** | PF |
|---|---|---|---|---|
| 0% | −54.94% | −1.32% | **+0.50%** | 1.04 |
| 0.03% | −55.53% | −1.47% | **+0.32%** | 1.03 |
| 0.10% | −56.89% | −1.81% | **−0.08%** | 0.99 |

The return is already so close to zero that 0.10% slippage flips its sign. But the decline is small (0.58 points) — the problem isn't cost, it's **the absence of an edge in the first place.**

### Reproducing

```bash
# Walk-forward: five disjoint windows
for E in 0 365 730 1095 1460; do
  DAYS=365 TOPN=30 END=$E VARIANTS=BASE,COMBO,MR_TP15 SLIP=0.03 node bot/backtest.mjs 1d
done

# Slippage sensitivity
for S in 0 0.03 0.10; do
  DAYS=365 TOPN=30 VARIANTS=BASE,COMBO,MR_TP15 SLIP=$S node bot/backtest.mjs 1d
done
```

Raw outputs are in `results/`. Requires only Node 18+ and an internet connection; no API key needed (Binance public endpoints).

---

## Don't fully trust this backtest either

There's no point hiding the weaknesses of my own measurement:

- **Survivorship bias — not fixable.** The coin universe is pulled from *today's* Binance listing (`backtest.mjs:141`). Coins that were in the top 30 in 2021 and later collapsed or were delisted are simply **absent** from the dataset. `pitUniverse()` fixes ranking-by-hindsight but cannot fix *membership* — the Binance API no longer returns those coins. This bias inflates mean-reversion in particular: the thesis "what falls comes back" is being tested on a sample where only the things that came back survived. **So the +2.81% above is the optimistic side.** The warning is already written in the code's own header (`backtest.mjs:18`).
- **One asset class, high correlation.** 30 coins is not "30 independent tests"; daily correlation among crypto majors is ~0.8. The effective number of independent observations is a handful.
- **Parameter search ran on the same data.** `MR_TP15` was selected from dozens of variants. Surviving five windows mitigates this; it does not eliminate it.
- **Testnet fills aren't realistic.** Sparse order book, no real slippage, no partial fills. Mean-reversion buys precisely at panic lows — that is, when liquidity is at its worst.

---

## Why it cannot be tested with real money

For the reader thinking "but what if I try a small amount?":

1. **Expected return is below the risk-free rate.** You are being paid negatively to take risk. On $10,000 that's ~$281/year; the VPS needed to run it 24/7 costs ~$60/year. What survives a survivorship correction is unknown.
2. **Uptime.** The bot only runs while the computer and Docker are up; n8n does not backfill missed cron slots. Measured real coverage in this project: **26%** (6.3 hours out of 24). The impact is asymmetric — on daily candles an *entry* signal persists all day, so short bursts catch it. But with an open position, a *stop-loss* may go unenforced for hours. A 9.7% MaxDD on paper means nothing on a sleeping laptop.
3. **Known defects remain open** (see below).
4. **The human factor.** Someone who checks the price every day and feels every drawdown will never realize the paper return — they sell at the worst moment. This is the largest slippage term the backtest cannot model.

---

## Known defects (honest list)

Full list with rationale: [`bot/YOL-HARITASI.md`](bot/YOL-HARITASI.md) (Turkish).

| # | Status | Issue |
|---|---|---|
| S1 | ✅ **fixed** | Telegram commands had no authentication; now only `TELEGRAM_CHAT_ID` can issue commands (`control-node.js:75-81`) |
| — | ✅ **fixed** | HTTP requests without timeouts were killing the n8n task runner (see below) |
| **S2** | ❌ **open** | State writes are not atomic (`trader-node.js:218`, direct `writeFileSync`). If the process dies mid-write, the file corrupts and the bot **forgets every open position** — leaving them with no stop-loss. Fix: tmp file + `renameSync`. |
| **S5** | ❌ **open** | No reconciliation. If an order fills but the process dies before the state write, exchange and state diverge ("ghost position"). Orders also lack `newClientOrderId` (idempotency). |
| **S6** | ❌ **open** | No partial-fill guard on sells (`trader-node.js:94-100`): the position is deleted without checking `executedQty`. If the sell didn't fully fill, coins remain but the bot forgets them. |
| S3 | ❌ open | Silent network failures: `klines_failed` / `account_failed` are never surfaced → stop-loss is effectively disabled and nobody knows |
| S4 | ❌ open | No dead-man switch: if n8n/Docker/the machine dies, nothing tells you |
| S8-S12 | ❌ open | Commission-aware accounting, per-symbol NOTIONAL, order book/spread checks, atomic locking, clock sync |

This table alone answers why you should be skeptical of any repo claiming "my bot works." The distance between *working code* and *trustworthy code* is exactly this table.

---

## What I learned about n8n

Learned in production, documented nowhere:

- **An `httpRequest` without a timeout kills the entire task runner.** If a request hangs at the TCP level (network drop) it waits forever; n8n's JS task runner declares it frozen after 300 seconds and kills the runner — **taking down every other execution running on that runner with it.** One hang surfaces as three workflow failures. Fix: a `timeout` on every request plus a per-cycle budget (`trader-node.js`, v4.1). Verified: a timeout'd request to a blackhole IP failed at 3,014 ms; the same request without a timeout was still hanging after 8 seconds.
- **Never patch code with `patchNodeField`.** Its find/replace uses JS `String.replace`, which means `` $' ``, `$&`, `` $` `` and `$1` in the *replacement* string are **special escape sequences**. Code like `'entry $' + fmt(x)` is full of them; applying the patch silently truncates the line. Instead: write the full source (`updateNode` + `parameters.jsCode`), then read it back and diff against your file.
- **"Docker is up" ≠ "the bot is running."** When macOS sleeps, n8n stops and missed cron slots are never backfilled. During hourly "dark wake" it fires for 20-30 seconds — which creates the illusion, in the logs, that the bot is alive. Measure real coverage.
- **Deactivating a workflow doesn't kill the in-flight execution.** It finishes and writes its stale in-memory state back, silently overwriting your edit. Deactivate → wait 45-60s → write atomically (tmp + rename) → verify → reactivate.
- **`new Function`/`eval` are inert inside a Code node** → code must be inlined, it cannot be loaded from a file. `$helpers` is not global (`this.helpers` is), `$env` is.

---

## Architecture

```
┌──────────────┐   every 10s   ┌────────────────────┐
│ Schedule     │──────────────▶│ Trading Engine     │──▶ Binance Testnet
└──────────────┘               │ (Code node, inline)│──▶ Telegram
                               └─────────┬──────────┘
                                         │ read/write
                               ┌─────────▼──────────┐
                               │ bot-state.json     │  positions, watchlist,
                               │ bot-lock.json      │  cooldowns, trade log
                               └─────────▲──────────┘
                                         │
┌──────────────┐   every 15s   ┌─────────┴──────────┐
│ Telegram     │──────────────▶│ Control (polling)  │  /liste /ekle /cikar /al
└──────────────┘               └────────────────────┘
                               ┌────────────────────┐
                               │ Daily Report       │  once a day, idempotent
                               └────────────────────┘
```

| File | What |
|---|---|
| `bot/backtest.mjs` | **The part actually worth reading.** Backtest + strategy search engine. Never touches the live system. |
| `bot/trader-node.js` | Trading engine (n8n Code node source) |
| `bot/control-node.js` | Telegram command/button handler (polling) |
| `bot/daily-report-node.js` | End-of-day report + bot health diagnostics |
| `bot/radar-node.js` | Dynamic coin scanner (disabled after the switch to mean-reversion) |
| `bot/score-engine.mjs` | 7-indicator composite score (momentum era) |
| `bot/DURUM.md` | Latest technical state (Turkish) |
| `bot/YOL-HARITASI.md` | Roadmap to real money — **abandoned**, kept as a historical record (Turkish) |
| `results/` | Raw outputs of the tests above |

## Setup

```bash
cp .env.example .env      # fill in your keys (testnet!)
docker compose up -d      # n8n → http://localhost:5678
```

The contents of the n8n Code nodes are copy-pasted from `bot/*.js` (n8n cannot load code from a file).

Running the backtest needs no Docker:

```bash
node bot/backtest.mjs 1d           # Node 18+, no API key required
```

---

## The real lesson

> Returns are not proportional to effort. In some domains, trying harder produces worse outcomes.

Running the five-window walk-forward took ten minutes. Before running it, this bot had been deployed live, a forward test had begun, and a "roadmap to real money" had been written. The measurement invalidated all of it.

And a lesson in methodology: this project's original "Gate A" was defined as **"positive return after commissions."** That bar was too low — the strategy technically *passed* it (positive in 4 of 5 windows). The correct bar was: **beat the risk-free rate, and be statistically significant.** It failed both.

Refuting a strategy is far cheaper than validating one. Try to refute it first.

---

## License and disclaimer

MIT — see [LICENSE](LICENSE).

This software is for **educational and research purposes**. It is not financial advice. The author is not liable for any financial loss arising from its use. It was not designed for real-money trading and, given the defects listed above, is **not safe** for it in its current state.

Don't trade this with real money. If you do, don't risk more than you can afford to lose — which, for this strategy, is zero.
