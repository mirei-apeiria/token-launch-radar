// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The idea in one line: a pre-token protocol is worth what the market already
// pays for the TVL of comparable protocols that do trade. The snapshot itself
// carries those comparables: 100+ protocols in it record both a TVL and a
// market cap. For every category we take the median market-cap / TVL ratio of
// its live peers, shrink it toward the global median when the peer set is
// small, and apply the blended multiple to the pre-token protocol's TVL. Two
// adjustments follow, both from the protocol's own record: a momentum factor
// from its 7-day TVL change, and a maturity factor from how long DefiLlama
// has tracked it with no token recorded. No protocol name is ever
// special-cased; one function scores every row, and the dashboard recomputes
// the same arithmetic in the page so a reader can audit any number.
//
// Board scope: every watchlist slug (the floor, never the ceiling), plus
// every other rankable pre-token protocol at or above $10M of TVL: the early
// rows a radar exists to find. Live-token protocols are never ranked; they
// are shown apart, at the market's own values, as the comp set.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard so the method is auditable. */
export interface ModelConstants {
  peer_prior: number;
  multiple_min: number;
  multiple_max: number;
  peer_ratio_cap: number;
  min_peers_for_category: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_mult: number;
  early_min_tvl_usd: number;
}

export const MODEL: ModelConstants = {
  peer_prior: 5,
  multiple_min: 0.03,
  multiple_max: 2.5,
  peer_ratio_cap: 1.5,
  min_peers_for_category: 3,
  growth_weight: 0.6,
  growth_floor: -30,
  growth_cap: 30,
  maturity_floor: 0.75,
  maturity_range: 0.35,
  maturity_days: 1095,
  unknown_age_mult: 0.925,
  early_min_tvl_usd: 10_000_000,
};

export const MODEL_VERSION = 'launch-radar-2';

/** One category's live-peer evidence: how many peers, and the multiple they imply. */
export interface PeerStat {
  category: string;
  peers: number;
  median_ratio: number;
  blended_multiple: number;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  confidence: number;
  signal: string;
  model: {
    peer_multiple: number;
    peer_count: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one board row, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  confidence: number;
  signal: string;
  peer_multiple: number;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  peer_evidence_count: number;
  total_pre_token: number;
  global_median_ratio: number;
  peers: PeerStat[];
  categories: string[];
  chains: string[];
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from listed_at to as_of, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The comp set: every live protocol's market-cap / TVL ratio, grouped by
 * category. Ratios are capped before the median so one thin, illiquid token
 * cannot drag a whole category with it.
 */
export function peerStats(snapshot: Snapshot, model: ModelConstants = MODEL): { globalMedian: number; byCategory: Map<string, PeerStat> } {
  const all: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = Math.min(p.mcap_usd / p.tvl_usd, model.peer_ratio_cap);
    all.push(ratio);
    if (p.category !== null) {
      const list = grouped.get(p.category) ?? [];
      list.push(ratio);
      grouped.set(p.category, list);
    }
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, PeerStat>();
  for (const [category, ratios] of grouped) {
    const med = median(ratios);
    const blended = clamp(
      (ratios.length * med + model.peer_prior * globalMedian) / (ratios.length + model.peer_prior),
      model.multiple_min,
      model.multiple_max,
    );
    byCategory.set(category, { category, peers: ratios.length, median_ratio: round4(med), blended_multiple: round4(blended) });
  }
  return { globalMedian, byCategory };
}

/**
 * The multiple one protocol is valued at: its category's blend when the
 * category has at least min_peers_for_category live peers, otherwise the
 * global median. One or two stray comps (an oracle filed under Risk
 * Curators, a prediction token at 400x its TVL) are not evidence about a
 * category, and the model says so instead of pricing 34 curators off them.
 */
export function multipleFor(p: SnapshotProtocol, peers: { globalMedian: number; byCategory: Map<string, PeerStat> }, model: ModelConstants = MODEL): { multiple: number; peerCount: number } {
  if (p.category !== null) {
    const stat = peers.byCategory.get(p.category);
    if (stat !== undefined && stat.peers >= model.min_peers_for_category) {
      return { multiple: stat.blended_multiple, peerCount: stat.peers };
    }
    if (stat !== undefined) return { multiple: round4(clamp(peers.globalMedian, model.multiple_min, model.multiple_max)), peerCount: stat.peers };
  }
  return { multiple: round4(clamp(peers.globalMedian, model.multiple_min, model.multiple_max)), peerCount: 0 };
}

/** The full scoring of one protocol: implied value plus every factor behind it. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  peers: { globalMedian: number; byCategory: Map<string, PeerStat> },
  model: ModelConstants = MODEL,
): { implied: number; multiple: number; peerCount: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const { multiple, peerCount } = multipleFor(p, peers, model);
  const growthPct = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const maturityMult = age === null
    ? model.unknown_age_mult
    : model.maturity_floor + (Math.min(age, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult));
  return { implied, multiple, peerCount, growthPct, growthMult, maturityMult, age };
}

/**
 * A 0-100 confidence score for the estimate itself (never for the ranking):
 * more live peers, a known age and a larger, steadier TVL all raise it.
 */
export function confidenceFor(p: SnapshotProtocol, peerCount: number, age: number | null): number {
  let score = 38;
  score += Math.min(24, peerCount * 3);
  if (age !== null) score += 14;
  if (p.tvl_usd >= 1_000_000_000) score += 14;
  else if (p.tvl_usd >= 100_000_000) score += 10;
  else if (p.tvl_usd >= 50_000_000) score += 6;
  const growth = Math.abs(finite(p.change_7d, 0));
  if (growth > 25) score -= 12;
  else if (growth > 12) score -= 6;
  if (p.chains.length >= 3) score += 4;
  return Math.round(clamp(score, 5, 98));
}

/** A one-word read of the row's momentum, from its 7-day TVL change alone. */
export function signalFor(p: SnapshotProtocol): string {
  const g = finite(p.change_7d, 0);
  if (p.change_7d === null) return 'Unrated';
  if (g >= 5) return 'Momentum';
  if (g <= -10) return 'Cooling';
  if (g < 0) return 'Drifting';
  return 'Steady';
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are wrapped, staked or bridged products of another asset, never a launch of their own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX', 'Stablecoin Wrapper', 'Anchor BTC', 'Decentralized BTC']);

/** Exchange names: a product that begins with one is that exchange's wrapped or staked product. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whole words that mark a wrapped or staked product in a protocol's name. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol may be ranked: it records no token, and it is not a
 * wrapped, staked or bridged product of a token that already trades. This
 * is the watchlist's own exclusion rule, applied to every row at every
 * size, so a giant wrapped product (WBTC and its kin) can never top the
 * board merely for being large.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Position size by TVL tier: big enough to register, small enough to repeat across the board. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** Gas for one round trip, by the cost profile of the protocol's first chain. */
function gasFor(p: SnapshotProtocol): string {
  const chain = chainOf(p);
  if (chain === 'Ethereum') return 'about $12 of gas on Ethereum mainnet';
  if (chain === 'Bitcoin') return 'about $4 of network fees';
  if (chain === 'Solana') return 'under $1 of fees on Solana';
  return 'about $2 of gas on ' + chain;
}

/** How long a qualifying position should be held, from the protocol's tracked age. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
}

interface Playbook {
  open: (name: string, chain: string, capital: number) => string;
  weekly: string;
  claim: string;
  risk: string;
}

/** The category playbooks: the concrete first position and the weekly qualifying action. */
function playbookFor(p: SnapshotProtocol): Playbook {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('risk curator') || c.includes('curator') || c.includes('allocator')) {
    return {
      open: (n, ch, cap) => `Deposit $${cap} of USDC into one curated vault of ${n} on ${ch}; pick the vault with the longest track record, not the highest APY.`,
      weekly: 'rebalance or top up the vault once',
      claim: 'vault share tokens are the receipt: keep them in the same wallet and screenshot the position page monthly',
      risk: 'a curator can change vault allocations without notice, so re-read the vault strategy page monthly and leave any vault whose underlying markets you no longer recognise',
    };
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      open: (n, ch, cap) => `Supply $${cap} of USDC as collateral on ${n} (${ch}), then borrow about 30% against it and repay once, so both sides of the market register.`,
      weekly: 'adjust the collateral once to keep the health factor above 2.0',
      claim: 'the supply position itself is the record: leave it open and do not chase a points page that is not linked from the app',
      risk: 'liquidation is the real cost here: if the health factor drifts under 1.6, add collateral the same day rather than waiting for the weekly check',
    };
  }
  if (c.includes('dex') || c.includes('swap')) {
    return {
      open: (n, ch, cap) => `Add $${cap} of liquidity to the deepest stable pair on ${n} (${ch}) and make two small swaps through the same interface.`,
      weekly: 'make one small swap and one liquidity top-up',
      claim: 'keep the LP position open; volume plus liquidity is what a DEX snapshot can see, so log both weekly',
      risk: 'impermanent loss is the real cost: prefer the stable pair, and if one side depegs, withdraw first and ask questions later',
    };
  }
  if (c.includes('bridge')) {
    return {
      open: (n, ch, cap) => `Bridge $${cap} of USDC through ${n} to ${ch}, then use the bridged funds in one app on the destination chain the same day.`,
      weekly: 'bridge one small transfer in the opposite direction',
      claim: 'keep both transaction hashes: bridge activity is counted per route and per wallet, not per dollar parked',
      risk: 'bridge exploits are the tail risk: never leave more than the qualifying amount sitting on a bridge contract overnight',
    };
  }
  if (c.includes('staking') || c.includes('restak')) {
    return {
      open: (n, ch, cap) => `Stake $${cap} worth of the base asset through ${n} on ${ch} and keep the liquid receipt token in the staking wallet.`,
      weekly: 'claim and re-stake the rewards once',
      claim: 'the receipt token is the proof of the position: never sell it into a discount pool before a snapshot date you care about',
      risk: 'slashing and restaking penalties sit behind the receipt token: read the operator set and the unbonding period before adding more',
    };
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('option')) {
    return {
      open: (n, ch, cap) => `Deposit $${cap} of USDC margin on ${n} (${ch}) and open one small hedged position, half long and half short across two markets.`,
      weekly: 'trade one small hedged position and keep total fees under $5',
      claim: 'maker volume counts more than size here: log every fill and keep the account active rather than large',
      risk: 'fees are the silent cost: track cumulative fees weekly and stop if they pass 10% of the capital without a points balance to show for it',
    };
  }
  if (c.includes('rwa') || c.includes('real world')) {
    return {
      open: (n, ch, cap) => `Mint $${cap} of the yield-bearing asset of ${n} on ${ch} after completing its onboarding or KYC step, if it has one.`,
      weekly: 'check the position and claim any distribution once',
      claim: 'hold the minted asset in the onboarding wallet: RWA positions are usually counted per verified account, not per wallet',
      risk: 'redemption windows can be monthly or gated: read the redemption terms before minting more than the qualifying amount',
    };
  }
  if (c.includes('stable') || c.includes('cedefi') || c.includes('basis')) {
    return {
      open: (n, ch, cap) => `Deposit $${cap} of USDC or the base stablecoin into ${n} on ${ch} and take the protocol's yield-bearing version of it.`,
      weekly: 'top up the position by a small amount once',
      claim: 'the yield-bearing token is the receipt: hold it, and note that its price already includes accrued yield when you log it',
      risk: 'a wrapper depeg is the failure mode: check its market price against its redemption value weekly and exit on a gap over 2%',
    };
  }
  if (c.includes('insurance')) {
    return {
      open: (n, ch, cap) => `Buy $${cap} of cover on ${n} (${ch}) for one protocol you actually use, for the shortest term it offers.`,
      weekly: 'review the cover once and renew only if the underlying position is still open',
      claim: 'the policy NFT or receipt is the record: keep it until the term ends, even after the covered position closes',
      risk: 'cover is only as good as its claims record: check how the last three claims in the pool were settled before renewing',
    };
  }
  if (c.includes('yield')) {
    return {
      open: (n, ch, cap) => `Deposit $${cap} of USDC into the main vault of ${n} on ${ch} and keep the vault shares in the deposit wallet.`,
      weekly: 'claim rewards and re-deposit them once',
      claim: 'vault shares are the receipt: a weekly claim-and-restake trail is the clearest activity a yield protocol can snapshot',
      risk: 'vault APY resets can hide principal risk: once a month, test a small withdrawal to prove the exit still works',
    };
  }
  if (c.includes('chain') || c.includes('payment')) {
    return {
      open: (n, ch, cap) => `Bridge or buy $${cap} worth of the native asset of ${n} and make one real transfer to a second wallet you control.`,
      weekly: 'make one small on-chain transfer or payment',
      claim: 'for a chain, consistent weekly transactions from one funded wallet matter more than one large balance',
      risk: 'a young chain can halt or reprice gas: keep only the qualifying funds on it and bridge profits back monthly',
    };
  }
  return {
    open: (n, ch, cap) => `Deposit $${cap} of USDC into ${n} on ${ch} through its main app and keep the position open.`,
    weekly: 'make one small deposit, withdrawal or claim in the app',
    claim: 'keep the position receipt in the farming wallet and log the balance weekly so a snapshot date is easy to prove',
    risk: 'an unannounced points program can also end unannounced: cap total spend at the stated budget and review the position monthly',
  };
}

/**
 * A protocol's farm plan: five concrete steps, each with its cost and its
 * time, derived from the protocol's own category, chain, TVL tier and age.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(p);
  const book = playbookFor(p);
  const weeks = Math.ceil(hold / 7);
  const budget = capital + weeks * 2 + 12;
  const secondChain = p.chains.length > 1 ? ` It also runs on ${p.chains[1]}: keep that deployment in the same wallet if you use it, so the activity is not split.` : '';
  return [
    `Set up one fresh wallet for ${p.name} only, fund it with the position money plus gas, and bookmark the app only from the protocol's official account. Cost: ${gas} to fund. Time: 10 minutes.`,
    `${book.open(p.name, chain, capital)} Cost: $${capital} of capital plus ${gas}. Time: 15 minutes to open.`,
    `Repeat the qualifying action every week on ${chain}: ${book.weekly}.${secondChain} Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so it appears in more than one weekly snapshot. The risk to watch on ${p.name} specifically: ${book.risk}. Cost: the $${capital} stays deployed. Time: ${hold} days.`,
    `Track the claim the honest way: ${book.claim}. Never pay a third party to claim, and log every transaction hash in a farm diary. Total budget for this plan: about $${budget} all-in (${weeks} weekly actions plus gas). Time: 5 minutes a week.`,
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerStats(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) {
    if (watch.has(p.slug)) chosen.set(p.slug, p);
    else if (isRankable(p) && p.tvl_usd >= model.early_min_tvl_usd) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, peers, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    watchlist: watch.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    confidence: confidenceFor(s.p, s.peerCount, s.age),
    signal: signalFor(s.p),
    model: {
      peer_multiple: s.multiple,
      peer_count: s.peerCount,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age),
  }));
}

/** The live-token comp set, by market cap: the evidence the multiples come from. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 36)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const peers = peerStats(snapshot, model);
  const peerList = [...peers.byCategory.values()].sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  const categories = [...new Set(board.map((r) => r.category ?? 'Uncategorised'))].sort();
  const chains = [...new Set(board.flatMap((r) => r.chains))].sort();
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    peer_evidence_count: [...peers.byCategory.values()].reduce((s, x) => s + x.peers, 0),
    total_pre_token: snapshot.protocols.filter(isPreToken).length,
    global_median_ratio: round4(peers.globalMedian),
    peers: peerList,
    categories,
    chains,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      watchlist: r.watchlist,
      implied_value_usd: r.implied_value_usd,
      confidence: r.confidence,
      signal: r.signal,
      peer_multiple: r.model.peer_multiple,
      peer_count: r.model.peer_count,
      growth_multiplier: r.model.growth_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
