// Workflow "Sinyal Motoru" mantığının birebir kopyası — GERÇEK eşiklerle, EMİR YOK.
// Sadece okur, hesaplar, ekrana basar. Binance public klines (API key gerekmez).

const CONFIG = {
  watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
  interval: '1h',
  limit: 200,
  rsiPeriod: 14,
  maPeriod: 50,
  volLookback: 20,
  volMultiplier: 1.5,  // GERÇEK
  rsiBuy: 30,          // GERÇEK
  rsiSell: 70          // GERÇEK
};

const sma = arr => arr.reduce((a, b) => a + b, 0) / arr.length;

function wilderRSI(closes, period) {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

for (const symbol of CONFIG.watchlist) {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${CONFIG.interval}&limit=${CONFIG.limit}`;
  let klines;
  try {
    const r = await fetch(url);
    klines = await r.json();
  } catch (e) {
    console.log(`${symbol}: fetch_failed ${e.message}`);
    continue;
  }
  if (!Array.isArray(klines) || klines.length < CONFIG.maPeriod + 2) {
    console.log(`${symbol}: yetersiz veri`);
    continue;
  }

  const completedIdx = klines.length - 2;
  const completed = klines[completedIdx];
  const openTime = completed[0];
  const price = parseFloat(completed[4]);
  const completedVol = parseFloat(completed[5]);
  const completedCloses = klines.slice(0, klines.length - 1).map(k => parseFloat(k[4]));

  const rsi = wilderRSI(completedCloses, CONFIG.rsiPeriod);
  const ma50 = sma(completedCloses.slice(-CONFIG.maPeriod));
  const prevVols = klines.slice(completedIdx - CONFIG.volLookback, completedIdx).map(k => parseFloat(k[5]));
  const avgVol = sma(prevVols);
  const volConfirm = completedVol > avgVol * CONFIG.volMultiplier;

  let signal = 'NONE';
  if (rsi !== null && rsi < CONFIG.rsiBuy && price > ma50 && volConfirm) signal = 'ALIM';
  else if (rsi !== null && rsi > CONFIG.rsiSell) signal = 'SATIS';

  const buyGate = {
    'RSI<30': rsi !== null && rsi < CONFIG.rsiBuy,
    'Fiyat>MA50': price > ma50,
    'HacimTeyit': volConfirm
  };
  const sellGate = { 'RSI>70': rsi !== null && rsi > CONFIG.rsiSell };

  console.log(`\n=== ${symbol} (1h, son KAPANMIŞ mum: ${new Date(openTime).toISOString()}) ===`);
  console.log(`  Fiyat: ${price}   MA50: ${ma50.toFixed(2)}   RSI14: ${rsi === null ? 'NA' : rsi.toFixed(2)}`);
  console.log(`  Hacim: ${completedVol.toFixed(2)}   20-mum ort: ${avgVol.toFixed(2)}   eşik(x1.5): ${(avgVol*1.5).toFixed(2)}`);
  console.log(`  ALIM kapıları: RSI<30=${buyGate['RSI<30']}  Fiyat>MA50=${buyGate['Fiyat>MA50']}  HacimTeyit=${buyGate['HacimTeyit']}`);
  console.log(`  SATIŞ kapısı:  RSI>70=${sellGate['RSI>70']}`);
  console.log(`  >>> SİNYAL: ${signal}`);
}
console.log('\n(Bu bir kuru çalıştırma — HİÇBİR emir gönderilmedi.)');
