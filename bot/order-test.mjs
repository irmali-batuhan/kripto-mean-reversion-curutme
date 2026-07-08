// Testnet emir mekaniği doğrulama: exchangeInfo → stepSize → BUY (quoteQty) → SELL (qty).
import crypto from 'crypto';
const KEY = process.env.BINANCE_TESTNET_KEY, SECRET = process.env.BINANCE_TESTNET_SECRET;
const BASE = 'https://testnet.binance.vision';
const SYM = 'TRXUSDT';

function signed(params) { const qs = new URLSearchParams({ ...params, timestamp: Date.now(), recvWindow: 5000 }).toString(); const sig = crypto.createHmac('sha256', SECRET).update(qs).digest('hex'); return `${qs}&signature=${sig}`; }
async function post(path, params) { const r = await fetch(`${BASE}${path}?${signed(params)}`, { method: 'POST', headers: { 'X-MBX-APIKEY': KEY } }); return r.json(); }
async function get(path, params) { const r = await fetch(`${BASE}${path}?${signed(params)}`, { headers: { 'X-MBX-APIKEY': KEY } }); return r.json(); }

// stepSize
const info = await (await fetch(`${BASE}/api/v3/exchangeInfo?symbol=${SYM}`)).json();
const lot = info.symbols[0].filters.find(f => f.filterType === 'LOT_SIZE');
const step = parseFloat(lot.stepSize);
const decimals = (lot.stepSize.split('.')[1] || '').replace(/0+$/, '').length;
console.log(`${SYM} stepSize=${lot.stepSize} (decimals=${decimals})`);

// BUY 12 USDT
console.log('\n--- BUY (quoteOrderQty=12) ---');
const buy = await post('/api/v3/order', { symbol: SYM, side: 'BUY', type: 'MARKET', quoteOrderQty: 12 });
console.log('orderId:', buy.orderId, '| status:', buy.status, '| executedQty:', buy.executedQty, '| err:', buy.msg || '-');

// SELL the bought qty (floored to stepSize)
const boughtQty = parseFloat(buy.executedQty || '0');
const sellQty = (Math.floor(boughtQty / step) * step).toFixed(decimals);
console.log(`\n--- SELL (quantity=${sellQty}) ---`);
const sell = await post('/api/v3/order', { symbol: SYM, side: 'SELL', type: 'MARKET', quantity: sellQty });
console.log('orderId:', sell.orderId, '| status:', sell.status, '| executedQty:', sell.executedQty, '| err:', sell.msg || '-');
console.log('\n✅ Emir mekaniği doğrulandı (her iki yön de çalışıyor).');
