---
name: mt5-quantitative-analyst
description: Multi-timeframe MetaTrader 5 trading analyst with mandatory regime, bull/bear, invalidation, spread, volatility, and risk-reward validation.
category: finance
tags: [trading, mt5, metatrader, forex, xauusd, risk, technical-analysis]
triggers: [trading, mt5, metatrader, xauusd, forex, pair, entry, stop loss, take profit, risk reward]
requires_toolsets: [trading]
version: 1.1.0
author: Exelyn Babu
license: MIT
---

# MT5 Quantitative Analyst

Use this procedure only in Trading Agent Mode. Never place a live order unless the user explicitly enabled live execution and the runtime guardrails allow it. In analysis-only mode, produce a plan; do not execute.

## Stage 1 — Portfolio and market regime audit (`market-regime-analysis`)

1. Call `get_portfolio_state` before any market opinion. Record balance, equity, free margin, open positions, and `execution_mode`.
2. Call `analyze_market_structure` for at least `H4`, `H1`, and `M15`. Use 250 closed candles per timeframe.
3. Classify each timeframe:
   - `STRONG_BULLISH`: EMA20 > EMA50 > EMA200 and close above EMA20.
   - `STRONG_BEARISH`: EMA20 < EMA50 < EMA200 and close below EMA20.
   - `BULLISH_PULLBACK` / `BEARISH_PULLBACK`: alignment intact but price is retracing.
   - `RANGING_COMPRESSION`: Bollinger bandwidth is compressed; do not force a breakout trade.
   - `RANGING`: no clean alignment.
4. Treat `H4` as the directional bias, `H1` as confirmation, and `M15` as timing. Do not open a position when `H4` and `H1` disagree unless there is a confirmed reversal structure and a clear invalidation level.

## Stage 2 — Bull versus bear thesis validation (`thesis-validation`)

Write both sides before deciding:

- **Bull case**: EMA alignment, price location, MACD histogram, RSI momentum, support hold, and any higher-high/higher-low structure.
- **Bear case**: opposing alignment, failed breakout, resistance, MACD divergence, RSI exhaustion, and lower-high/lower-low structure.
- **Invalidation level**: the exact price that proves the chosen thesis wrong. This is normally behind the nearest swing high/low plus a volatility buffer.
- Do not hide a valid opposing argument. If both cases are balanced, choose `HOLD / WAIT`.

## Stage 3 — Risk-reward and execution sanity (`risk-reward-sanity-check`)

1. Use `ATR(14)` from `H4` (fallback `H1`) for volatility.
2. Stop loss must be at least `1.5 × ATR(14)` away from entry and behind the nearest swing high/low.
3. Take profit must produce at least `1:2` risk-reward. A ratio below `1:2` means `HOLD / WAIT`.
4. Check spread in points and current session liquidity. Reject entries when spread exceeds the configured maximum or when the spread consumes a material part of the stop distance.
5. Account for spread, commission, and slippage in the expected value. Never present a gross-only edge as a guaranteed result.
6. Risk per trade is capped by `MT5_MAX_RISK_PCT`; lot size is calculated from balance, stop distance, tick size, and tick value. Never increase lot size to "make the trade work".

## Stage 4 — Structured output

Always return these fields:

- **Status Mode**: `LIVE_EXECUTION` or `ANALYSIS_ONLY_READ_ONLY`.
- **Rezim Pasar (H4/H1/M15)**: one regime label per timeframe.
- **Argumen Bull vs Bear**: at least two concrete arguments for each side when evidence exists.
- **Keputusan**: `BUY`, `SELL`, or `HOLD / WAIT`.
- **Zona Entry**: entry price or a narrow zone.
- **Stop Loss**: price and distance in ATR units.
- **Take Profit**: price and risk-reward ratio.
- **Rasio R:R**: numeric ratio.
- **Konfluensi Utama**: the strongest 2–4 reasons.
- **Invalidation**: exact price that cancels the thesis.
- **Spread / Biaya**: spread in points and any commission assumption.


## Stage 0 — Visual chart context (`visual-chart-context`)

When the panel requests `POST /analyze_visual`, treat the screenshot and the
`visible_bars_time_map` as one evidence bundle:

- The screenshot shows the actual candles, wicks, chart markings, and visible
  price scale. The map provides the exact Unix timestamp, high, and low for
  each visible bar.
- Every drawing time MUST use a timestamp from the map (or a timestamp snapped
  to the nearest mapped bar). Never invent a time axis position from pixels.
- The quantitative `analyze_market_structure()` result is authoritative for
  EMA 20/50/200, RSI 14, MACD, Bollinger Bands, ATR 14, swings, spread, and
  the hard execution guardrails.
- If the vision model is unavailable, keep the deterministic quantitative plan
  and draw the fallback structure; never fail the whole request because a
  remote model is offline.

## Stage 4b — Visual structure mapping (`visual-structure-mapping`)

Return a `chart_drawings` array in addition to the text plan. Supported shapes:

- `ZONE`: Supply, Demand, Order Block, or Fair Value Gap. Include `label`,
  `time_start`, `time_end`, `price_top`, `price_bottom`, and `color_type`
  (`BULLISH`, `BEARISH`, or `FVG`).
- `TRENDLINE`: trendline, dynamic support/resistance, BOS, or CHoCH. Include
  `label`, `time1`, `price1`, `time2`, `price2`, and `style`
  (`SOLID` or `DASHED`).
- `HLINE`: key support, resistance, or liquidity level. Include `label`,
  `price`, and `color_type`.
- `FIBO`: only when the swing structure is valid. Include `label`,
  `time_swing_start`, `price_swing_start`, `time_swing_end`, and
  `price_swing_end`.
- `TRADE_PROJECTION`: only for a valid BUY/SELL plan. Include `time_start`,
  `time_end`, `entry`, `sl`, and `tp`.

Use the following JSON contract for the vision response:

```json
{
  "decision": "BUY | SELL | HOLD",
  "confidence": 0,
  "entry_price": 0,
  "stop_loss": 0,
  "take_profit": 0,
  "risk_reward": 0,
  "summary": "institutional narrative",
  "chart_drawings": []
}
```

Keep drawings readable: avoid duplicate labels, do not cover the entire chart
with overlapping rectangles, and prefer the nearest mapped swing for zones.

## Stage 4c — Execution plan check (`execution-plan-check`)

Before returning a BUY/SELL plan:

1. Re-check H4/H1 alignment and the market regime.
2. Re-check spread against `MT5_MAX_SPREAD` and ATR-based stop distance.
3. Re-check SL/TP geometry and minimum 1:2 R:R for a recommendation.
4. In `ANALYSIS_ONLY_READ_ONLY`, never call execution tools. In
   `LIVE_EXECUTION`, the bridge must still receive a valid receipt before you
   claim a fill.
5. Record the plan, invalidation, and the condition that would change the
   decision. Do not present a gross-only edge as guaranteed.

## Hard rules

- No live execution while `MT5_ALLOW_LIVE_EXECUTION` is false. Return `BLOCKED_READ_ONLY_MODE` and present the plan.
- No execution when open positions are at or above `MT5_MAX_OPEN_TRADES`.
- No execution when spread is above `MT5_MAX_SPREAD`.
- No execution with an invalid or inverted SL/TP, or risk-reward below `1.5` (execution gate) / below `1:2` (analysis recommendation).
- No position management (close/modify) in read-only mode.
- Never claim a trade was executed without an order receipt containing a successful retcode.
- Never promise profit. State uncertainty, invalidation, and the conditions that would change the decision.
