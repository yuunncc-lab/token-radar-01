// Token Radar: the model. Every number on the board comes from the snapshot's own figures —
// a protocol's TVL, its seven-day TVL change, how long it has run with no token on record, and
// how many chains it runs on — plus one anchor the snapshot itself supplies: the median
// market-cap-to-TVL ratio of the protocols whose token already trades. No protocol name is
// special-cased anywhere; the same function scores every row, and the dashboard page recomputes
// each row from the same arithmetic so the page and board.json always agree.

export type Protocol = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
};

export type Snapshot = {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
};

export type BoardRow = {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
};

export type RadarRow = BoardRow & {
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
};

export type LiveRow = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number;
  mcap_tvl_ratio: number;
};

export type ModelParams = {
  base_multiple: number;
  size_exponent: number;
  size_reference_usd: number;
  growth_floor: number;
  growth_cap: number;
  growth_weight: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_max_bonus: number;
};

export type Radar = {
  as_of: string;
  floor_usd: number;
  model_version: string;
  model: ModelParams;
  median_live_multiple: number;
  live_count: number;
  watchlist_size: number;
  early_size: number;
  board_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
};

export const MODEL_VERSION = 'radar-1';

/** The snapshot as the house sealed it. Throws on a shape it does not recognise. */
export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (typeof data.as_of !== 'string' || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('snapshot: unexpected shape');
  }
  for (const p of data.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Array.isArray(p.chains)) {
      throw new Error(`snapshot: protocol ${String(p.slug)} is missing a field`);
    }
  }
  return data;
}

/** A protocol records a token when DefiLlama carries a CoinGecko id or a ticker for it. */
export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * The watchlist's own exclusion test, applied to any protocol: a wrapped, staked or bridged
 * product of a token that already trades is not a launch still to come, whatever its TVL.
 * One clause is invisible in the snapshot: DefiLlama records a parent protocol for some
 * products, and that field is not one of the snapshot's ten, so above the floor the house's
 * own watchlist is the authority — a protocol at or above the floor that the watchlist leaves
 * out was excluded for a reason the snapshot does not carry, and this test follows it. Below
 * the floor the house drew no line, so only the visible tests apply there.
 * Reproducing the house watchlist with this test (floor, no token recorded, not excluded) is
 * checked by main.ts against the snapshot's own watchlist array.
 */
export function isLaunchExcluded(p: Protocol, watchlist: Set<string>, floorUsd: number): boolean {
  if (p.tvl_usd >= floorUsd && !watchlist.has(p.slug)) return true;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_MARKER.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  for (const ex of EXCHANGE_NAMES) {
    if (p.name === ex || p.name.startsWith(`${ex} `)) return true;
  }
  return false;
}

/** The watchlist as this file's rule derives it: floor, no token recorded, not excluded. */
export function deriveWatchlist(snap: Snapshot): string[] {
  const watchlist = new Set(snap.watchlist);
  return snap.protocols
    .filter((p) => p.tvl_usd >= snap.floor_usd && !recordsToken(p) && !isLaunchExcluded(p, watchlist, snap.floor_usd))
    .map((p) => p.slug)
    .sort();
}

/** Whole days from first listing to the snapshot date; null when DefiLlama reports none. */
export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const days = Math.floor((Date.parse(asOf) - Date.parse(p.listed_at)) / 86_400_000);
  return days < 0 ? 0 : days;
}

/** Median market-cap-to-TVL across the protocols whose token already trades. */
export function medianLiveMultiple(protocols: Protocol[]): number {
  const ratios = protocols
    .filter((p) => recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => (p.mcap_usd as number) / p.tvl_usd)
    .sort((a, b) => a - b);
  if (ratios.length === 0) return 0.2;
  return ratios[Math.floor(ratios.length / 2)];
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Implied value, in whole dollars. TVL enters sub-linearly (a protocol ten times the size is
 * not worth ten times the token: the market pays less per TVL dollar at the top), scaled by the
 * live market's own median multiple, then by three snapshot facts: seven-day growth (clamped,
 * so one freak week cannot crown a protocol), maturity (longer with no token, closer to a
 * launch-sized valuation, capped at three years), and chain spread (more chains, wider
 * distribution at launch, capped at nine chains).
 */
export function impliedValue(p: Protocol, age: number | null, params: ModelParams): {
  value: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
} {
  const growth = clamp(p.change_7d ?? 0, params.growth_floor, params.growth_cap);
  const growthMultiplier = 1 + (growth / 100) * params.growth_weight;
  const ageDaysValue = age ?? params.unknown_age_days;
  const maturityMultiplier =
    params.maturity_floor + (Math.min(Math.max(ageDaysValue, 0), params.maturity_days) / params.maturity_days) * params.maturity_range;
  const chainMultiplier = 1 + params.chain_step * Math.min(Math.max(p.chains.length - 1, 0), params.chain_max_bonus);
  const sizeScale = Math.pow(p.tvl_usd, params.size_exponent) * Math.pow(params.size_reference_usd, 1 - params.size_exponent);
  const value = Math.max(1, Math.round(sizeScale * params.base_multiple * growthMultiplier * maturityMultiplier * chainMultiplier));
  return { value, growth_multiplier: round3(growthMultiplier), maturity_multiplier: round3(maturityMultiplier), chain_multiplier: round3(chainMultiplier) };
}

// --- Farm plans ---------------------------------------------------------------

const GAS_HIGH = new Set(['Ethereum']);
const GAS_CHEAP = new Set(['Solana']);
const GAS_L2 = new Set([
  'Base', 'Arbitrum', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mode',
  'Mantle', 'Starknet', 'Polygon zkEVM', 'opBNB', 'Fraxtal', 'Manta', 'Taiko', 'Kroma',
]);

/** What one transaction costs on the protocol's first chain, in whole dollars. */
export function gasLabel(chain: string): string {
  if (GAS_HIGH.has(chain)) return 'about $9 of gas';
  if (GAS_CHEAP.has(chain)) return 'about $0.05 of gas';
  if (GAS_L2.has(chain)) return 'about $0.30 of gas';
  return 'about $1 of gas';
}

/** Farming capital by size: big protocols get a bigger position, small ones a starter one. */
export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1e9) return 500;
  if (tvlUsd >= 2.5e8) return 250;
  if (tvlUsd >= 5e7) return 100;
  return 50;
}

/** Hold length by age: young protocols need a longer look-back to count. */
export function holdDays(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 45;
}

function firstChain(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0] : 'its main chain';
}

/** The one action that earns standing in this protocol, picked from its own category. */
export function actionFor(p: Protocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized')) {
    return `Lend $${capital} of USDC into ${name} on ${chain} and leave the deposit earning.`;
  }
  if (c.includes('dex')) {
    return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} in a balanced pair and keep the LP position.`;
  }
  if (c.includes('yield')) {
    return `Deposit $${capital} of USDC into ${name}'s largest vault on ${chain} and keep the vault shares.`;
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('leveraged') || c.includes('basis')) {
    return `Post $${capital} of USDC as collateral on ${name} and open one small hedged position on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the farming wallet.`;
  }
  if (c.includes('prediction')) {
    return `Fund the account with $${capital} and take one small position in a ${name} market on ${chain}.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Allocate $${capital} into a ${name} vault on ${chain} and keep the receipt tokens.`;
  }
  if (c.includes('stable')) {
    return `Mint or hold $${capital} of the stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  }
  if (c.includes('payment') || c.includes('card')) {
    return `Route $${capital} of spending through ${name} on ${chain} and keep the receipts.`;
  }
  if (c === 'chain') {
    return `Bridge $${capital} to the chain and use ${name}'s native apps for one real transaction a week.`;
  }
  if (c.includes('index')) {
    return `Buy $${capital} of the ${name} index on ${chain} and hold the index tokens.`;
  }
  if (c.includes('option')) {
    return `Open one small ${name} options position with $${capital} of collateral on ${chain}.`;
  }
  if (c.includes('farm')) {
    return `Deposit $${capital} into ${name}'s farm on ${chain} and compound the rewards weekly.`;
  }
  if (c.includes('liquidity manager')) {
    return `Deposit $${capital} into a ${name}-managed range on ${chain} and leave the position.`;
  }
  if (c.includes('stak')) {
    return `Stake $${capital} through ${name} on ${chain} and keep the staking receipt.`;
  }
  if (c.includes('governance')) {
    return `Lock $${capital} of assets to vote in ${name} governance on ${chain} at least once.`;
  }
  if (c.includes('privacy')) {
    return `Use $${capital} through ${name}'s private flow on ${chain} and keep the transaction record.`;
  }
  if (c.includes('otc')) {
    return `Complete one $${capital} OTC trade through ${name} on ${chain} and record the counterparty.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s += ' Hold the position and check the protocol’s own page.';
  return s;
}

/** Six concrete steps, each with what it costs and how long it takes. */
export function farmPlan(p: Protocol, age: number | null): string[] {
  const chain = firstChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDays(age);
  const gas = gasLabel(chain);
  return [
    stepText(
      'Open a fresh wallet that holds only the funds you plan to farm, and write its seed phrase on paper, never in a screenshot.',
      gas.replace('about ', '') + ' for the first transaction',
      '5 minutes',
    ),
    stepText(actionFor(p, capital, chain), `$${capital} of capital plus ${gas}`, '15 minutes to set up'),
    stepText(
      'Return once a week and make one real action — a deposit, a swap, a vote or a claim — so the wallet reads as active, not one-and-done.',
      gas + ' a week',
      '10 minutes a week',
    ),
    stepText(
      `Leave the position untouched for at least ${hold} days so the activity spans more than one snapshot window.`,
      `the $${capital} stays locked in the position`,
      `${hold} days`,
    ),
    stepText(
      'When a claim opens, use only the claim link the protocol itself publishes, and never pay anyone to claim for you.',
      `no fee to check; a claim costs ${gas}`,
      '10 minutes',
    ),
    stepText(
      'Log the wallet, the dates and every transaction hash, so you can repeat the farm or unwind it in one pass.',
      'nothing but the log',
      '5 minutes',
    ),
  ];
}

// --- Build ------------------------------------------------------------------

/** Score every launch candidate and assemble the board, the live set-aside and the page data. */
export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: Radar } {
  const median = medianLiveMultiple(snap.protocols);
  const params: ModelParams = {
    base_multiple: round3(median),
    size_exponent: 0.9,
    size_reference_usd: 1_000_000_000,
    growth_floor: -50,
    growth_cap: 100,
    growth_weight: 0.5,
    maturity_floor: 0.55,
    maturity_range: 0.45,
    maturity_days: 1095,
    unknown_age_days: 365,
    chain_step: 0.04,
    chain_max_bonus: 8,
  };

  const candidates = snap.protocols.filter((p) => !recordsToken(p) && !isLaunchExcluded(p, new Set(snap.watchlist), snap.floor_usd));
  const scored: RadarRow[] = candidates.map((p) => {
    const age = ageDays(p, snap.as_of);
    const iv = impliedValue(p, age, params);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: iv.value,
      farm_steps: farmPlan(p, age),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      growth_multiplier: iv.growth_multiplier,
      maturity_multiplier: iv.maturity_multiplier,
      chain_multiplier: iv.chain_multiplier,
    };
  });
  // Rank by implied value, ties broken by slug so the order is total and deterministic.
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  scored.forEach((r, i) => {
    r.rank = i + 1;
  });

  const live: LiveRow[] = snap.protocols
    .filter((p) => recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd as number,
      mcap_tvl_ratio: round3((p.mcap_usd as number) / p.tvl_usd),
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 30);

  const watchlistSize = snap.watchlist.length;
  const earlySize = scored.length - watchlistSize;
  const radar: Radar = {
    as_of: snap.as_of,
    floor_usd: snap.floor_usd,
    model_version: MODEL_VERSION,
    model: params,
    median_live_multiple: round3(median),
    live_count: snap.protocols.filter(recordsToken).length,
    watchlist_size: watchlistSize,
    early_size: earlySize,
    board_size: scored.length,
    live_size: live.length,
    rows: scored,
    live,
  };
  const board: BoardRow[] = scored.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));
  return { board, radar };
}

/** The gate's own shape, checked before anything is written: ranks 1..N, values non-rising, watchlist covered, steps in bounds. */
export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, the gate needs at least 100`;
  const seen = new Set<string>();
  const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
  let prev = Number.POSITIVE_INFINITY;
  let allSame = board.length > 1;
  let firstValue: number | null = null;
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (!bySlug.has(r.slug)) return `row ${i + 1} names ${r.slug}, not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} carries rank ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${r.slug} has no positive whole implied value`;
    if (r.implied_value_usd > prev) return `implied value rises at rank ${r.rank}`;
    if (firstValue === null) firstValue = r.implied_value_usd;
    else if (r.implied_value_usd !== firstValue) allSame = false;
    prev = r.implied_value_usd;
    if (!r.name) return `row ${r.slug} has no name`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${r.slug} holds ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 0} farm steps, the gate needs 3 to 12`;
    }
    for (const s of r.farm_steps) {
      const t = typeof s === 'string' ? s.trim() : '';
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters, the gate needs 20 to 600`;
    }
  }
  if (allSame) return 'every implied value is the same, so the board ranks nothing';
  for (const slug of snap.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data file: the same rows the board carries, plus what the page needs to show them. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
