import type { HoldingRecord, PriceHistory, PriceHistoryRange } from '../../shared/types';

const cache = new Map<string, PriceHistory>();
const pending = new Map<string, Promise<PriceHistory>>();
const periods: Record<PriceHistoryRange, { days: number; yahooRange: string; interval: string }> = {
  '1D': { days: 1, yahooRange: '1d', interval: '5m' },
  '1W': { days: 7, yahooRange: '5d', interval: '30m' },
  '1M': { days: 30, yahooRange: '1mo', interval: '1d' },
  '1Y': { days: 365, yahooRange: '1y', interval: '1d' },
};

/** Provider history only: never synthesize a line from the current quote when history is unavailable. */
export async function getPriceHistory(holding: HoldingRecord, range: PriceHistoryRange): Promise<PriceHistory> {
  const crypto = holding.asset_type === 'crypto';
  const providerId = crypto ? holding.provider_id.toLowerCase() : holding.provider_id.toUpperCase();
  const key = `${crypto ? 'cg' : 'yahoo'}:${providerId}:${range}`;
  const previous = cache.get(key);
  if (previous && Date.now() - Date.parse(previous.fetchedAt) < (range === '1D' ? 60_000 : 300_000)) return previous;
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const request = (async () => {
    try {
      const period = periods[range];
      const url = crypto
        ? `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(providerId)}/market_chart?vs_currency=usd&days=${period.days}`
        : `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(providerId)}?range=${period.yahooRange}&interval=${period.interval}`;
      const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Kopi/1.0)' };
      if (crypto && process.env.COINGECKO_DEMO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error(`History provider returned ${response.status}`);
      const data = await response.json() as {
        prices?: Array<[number, number]>;
        chart?: { result?: Array<{ timestamp?: number[]; meta?: { currency?: string }; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> };
      };
      const yahoo = data.chart?.result?.[0];
      const rawCurrency = crypto ? 'USD' : yahoo?.meta?.currency || holding.currency;
      // LSE providers can quote in pence. Normalize both chart and currency together.
      const scale = rawCurrency === 'GBp' || rawCurrency === 'GBX' ? 0.01 : 1;
      const raw = crypto ? data.prices ?? [] : (yahoo?.timestamp ?? []).map((time, index) => [time * 1000, yahoo?.indicators?.quote?.[0]?.close?.[index]]);
      const points = raw.filter((point): point is [number, number] => typeof point[0] === 'number' && Number.isFinite(point[0]) && point[0] > 0 && point[0] <= 8640000000000000 && typeof point[1] === 'number' && Number.isFinite(point[1]) && point[1] > 0)
        .map(([time, price]) => ({ time, price: price * scale })).sort((a, b) => a.time - b.time)
        .filter((point, index, all) => index === 0 || point.time !== all[index - 1].time);
      if (points.length < 2) throw new Error('Not enough history');
      const result: PriceHistory = { range, points, currency: scale === 0.01 ? 'GBP' : rawCurrency.toUpperCase(), source: crypto ? 'CoinGecko' : 'Yahoo Finance', fetchedAt: new Date().toISOString(), stale: false };
      if (cache.size >= 100 && !cache.has(key)) cache.delete(cache.keys().next().value!);
      cache.set(key, result);
      return result;
    } catch (error) {
      if (previous) return { ...previous, stale: true };
      throw error;
    } finally { pending.delete(key); }
  })();
  pending.set(key, request);
  return request;
}
