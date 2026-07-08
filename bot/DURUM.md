# n8n-borsa — MEVCUT YAPI (2026-07-08, CANLI/testnet)

"devam" denince buradan. Binance TESTNET'te canli, **MR_TP15 forward-test'i suruyor** (KAPI B).

## Workflow'lar (n8n)
| Workflow | ID | Ritim | Aktif |
|----------|----|----|----|
| 📋 Al-Sat Motoru (**v4 MR_TP15**) | `ZFC85JJ46ks9dzEc` | 10 sn | ✅ |
| 🎛️ Telegram Kontrol | `j8bPHGavCc0Wt9Z4` | 15 sn | ✅ |
| 🧾 Gun Sonu Raporu | `mXYzWrIDmRIozYNz` | **her dakika** (icinde gunde 1 kez gonderir) | ✅ |
| 🚨 Hata Alarmi | `CgJfaTJM4Dqx9z4C` | ErrorTrigger | ✅ |
| 📡 Radar | `8k6maD9WbncmIdSP` | saatte 1 | ⛔ **PASIF** (momentum skoru MR'i sabote eder) |
| (eski) Kripto Sinyal 1h | `Pcb4qR669JLHvjdr` | — | pasif, silinebilir |

Ana workflow'larin `settings.errorWorkflow` = `CgJfaTJM4Dqx9z4C` (patlarsa Telegram alarm).
Kaynaklar: `bot/trader-node.js`, `control-node.js`, `radar-node.js`, `daily-report-node.js`.

## Altyapi / KRITIK notlar
- Durum: `/home/node/.n8n/bot-state.json` = `{ watchlist[], positions{SYM:{entryPrice,qty,cost,atrEntry,openedAt}}, cooldowns{}, pendingApproval{}, noBuyUntil{}, tradeLog[], suggested{}, tgOffset, haltAlertedAt }`
- Gecmis: `daily-history.jsonl` (append-only, gun ozeti + `health`). Uptime tick'leri: `uptime-ticks.json` (rapor node'u her dakika yazar).
- Kilit: `bot-lock.json` (paylasimli, 30sn stale). Docker: `NODE_FUNCTION_ALLOW_BUILTIN=crypto,fs`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, `GENERIC_TIMEZONE=Europe/Istanbul`. `.env`: Binance testnet + Telegram anahtarlari.
- **Binance blogu: TELEFON internetinde (hotspot) VPN sart; EV internetinde gerekmiyor.** Teshis: `route -n get default` (utun* = VPN acik) + `ifconfig en0 | grep constrained` (constrained = hotspot/Low Data Mode). Telegram polling (webhook yok, localhost).
- **n8n Code node `new Function`/eval ETKISIZ -> kod INLINE gomulmeli (dosyadan yuklenemez). `$helpers` global degil (this.helpers), `$env` global var.**
- **⚠️ `patchNodeField` ile KOD YAMALAMA YASAK.** find/replace JS `String.replace` kullanir; replacement icindeki `$'` / `$&` / `` $` `` / `$1` OZEL kacis dizileridir. Bu projenin kodu `'giris $' + ...` gibi `$'` doludur -> 2026-07-08'de canli node'u bozdu (SyntaxError, dakikada bir "BOT Hatasi"). **Dogrusu:** kodu TAM METIN bas — `updateNode` + `parameters.jsCode`, ya da `PUT /api/v1/workflows/:id` (name+nodes+connections+settings; `active` gonderme). Sonra geri okuyup `canli == dosya` dogrula. API key: `~/.claude.json` icindeki MCP config (`N8N_API_KEY`).
- **⚠️ STATE'i elle duzenlerken:** workflow'u deaktive etmek **ucustaki execution'i oldurmez** (trader tam turu ~30 sn). Deaktive -> **45-60 sn bekle** -> `tmp`+`rename` ile atomik yaz -> deaktifken 30 sn izle -> reaktive -> 90 sn daha izle. Aksi halde koşan tur eski state'i geri yazip degisikligi ezer (2026-07-08'de yasandi).

## Strateji (Trader v4 — MR_TP15, mean-reversion, 1 GUNLUK mum)
Backtest'te dogrulanmis tek net-pozitif aday. Momentum/trend-takibi TERK EDILDI (365g −%48).
- **Giris:** kapanmis 1g mumda `RSI14 <= 25` VE Bollinger `%B <= 0` (alt bandin altinda kapanis).
- **Cikis:** kar-al `giris + 1.5×ATR` | hedef `%B >= 0.55` VEYA `RSI >= 55` | zaman-stopu 10 gun.
- **Sert stop:** `giris − 2.0×ATR` (FINAL, Fable dogrulamasi 2.5→2.0) -> 1s cooldown + `/al` onayi.
- `intervalMs=86400000` parametrik. `<210` gunluk mumu olan coin ALINMAZ + YONETILEMEZ (orphan riski).
- **Nakit tampon %15**, **gunluk zarar limiti -%5** (HALTED + alarm). Pozisyon %10, max 10.
- Evren: **30 coin** (15 majör + 15 kuratorlu ust-cap), hepsi testnet TRADING + >=210 mum dogrulandi.
- CFG hepsi `trader-node.js` basinda. **Strateji degisikligi = kullanici ONAYI sart.**

## Gun Sonu Raporu (2026-07-08 yeniden yazildi)
- Tetik **her dakika**; kod "bekleyen gun"u hesaplar (Istanbul `reportHour=21`'i gecmis en son gun).
- O gun `daily-history.jsonl`'de varsa **~5 ms'de cikar** (HTTP yok). Yoksa gonderir. Gunde TAM 1 kez.
- Mac uykuda 21:00'i kacirirsa ilk uyanista **gecikmeli** (⏰ etiketli) gonderir. Idempotency anahtari: `date`.
- Islem penceresi "son 24 saat" degil **son rapordan bu yana** (gecikmede muhasebe boslugu olmaz).
- Sira: once Telegram, `ok` gelirse gecmise yaz. **Binance erisilemezse gondermez/kaydetmez** (`skipped: binance_unreachable`) — yoksa "$0.00 varlik" yalani yazip gunu kalici olarak yakardi.
- Icerik: portfoy + 🩺 **bot sagligi** (hukum 🟢/🟡/🔴, calisma suresi/kapsama, son kontrol, devre kesici, kapasite, kisitlar) + 📉 piyasa rejimi (BTC vs EMA200) + 🎯 dip taramasi (30 coin RSI/%B, sinyal yoksa en yakin 3 aday).
- **Uptime olcumu:** rapor node'u dakikada bir kostugu icin kendi tick'lerini `uptime-ticks.json`'a yazar (erken cikistan ONCE) = n8n'in ayakta oldugu dakika sayisi; trader ayni n8n'de kostugu icin bu onun kapsamasinin vekilidir. Payda **1440 degil gercek olcum penceresi** (<6 sa ise yuzde soylenmez, <23 sa ise "kismi olcum").
- Kirmizi: devre kesici acik VEYA (acik pozisyon VE kapsama <%50 = stop korumasi bosluklu). Sari: kapsama <%80 veya piyasa verisi eksik.

## Uptime gercegi (2026-07-08 olculdu)
Bot sadece **Mac + Docker acikken** calisir; n8n kacirdigi cron slotunu geri almaz. Son 24 saatte trader **6.3 saat** ayaktaydi (**%26**), 17.7 saat kapali. Mac uykuda tum n8n durur; macOS saatlik "dark wake"te 20-30 sn ateslenir (o yuzden gece Telegram mesaji gelebiliyordu ama 23:59'u hic tutturamadi).
**Etki asimetrik:** 1g mumda GIRIS sinyali gun boyu sabit -> kisa burst'ler yakalar (sorun degil). Acik pozisyonda CIKIS/stop-loss saatlerce uygulanamaz -> **gercek risk**. Su an pozisyon yok = fiili risk sifir.
Kalici cozum: 7/24 VPS (~$5/ay, yol haritasi Faz 2) veya borsa-tarafi guvenlik stop emri.

## Telegram
Komut: `/liste`(portfoy+bosta USDT+toplam), `/ekle SYM`, `/cikar SYM`, `/al SYM`, `/iptal SYM`. Butonlar: add/rm/no. Gun sonu raporu aksam 21:00 sonrasi ilk firsatta.

## Forward-test (KAPI B) durumu
- Baslangic: **2026-07-07, $9017.72** (baseline satiri `daily-history.jsonl`'de).
- 2026-07-08 itibariyle: **0 pozisyon**, $9024.29 nakit, MR ile **henuz 0 islem** (SENT +$6.95 manuel kapatildi).
- Piyasa AYI (BTC EMA200'un ~%16 altinda, 365g −%41). 30 coinde dip sinyali **0/30**; en yakin DOGE RSI~35.
- Beklenti (backtest): ayi yilinda ~basabas/tek-hane, MaxDD <%10, yilda ~30 islem. **Sinyal seyrek** — 4-6 haftalik pencere 3-5 islemle kapanabilir, bu istatistiksel olarak zayif. Sureyi uzatmayi planla.

## BEKLEYEN
1. **Uptime karari** (kullanici: "su an oncelik degil"): VPS mi, `caffeinate` mi, borsa-tarafi stop mu. Ilk MR alimi ONCESI konusulmali.
2. **S3 — sessiz ag hatasi alarmi**: VPN/ag olunce trader klines/account hatalarini SESSIZ yutuyor -> stop-loss fiilen devre disi, kullanici bilmiyor. N ardisik hatada Telegram alarmi + 429/418 backoff. (Rapor node'u artik korumali; trader DEGIL.)
3. **Swap onerisi** (liste doluyken) — Radar pasif oldugu icin simdilik askida.
4. Ust-zaman-dilimi filtresi, agirlik/esik ince ayari (momentum'a donulurse).
5. Limit emir + komisyon-farkindalik (gercek parada).
6. `daily-history.jsonl` birikince backtest beklentisiyle kiyasla (getiri, MaxDD, isabet).

## Onemli
Gercek parayla girmeden ONCE: forward-test + komisyon-net-pozitif dogrula. Gecersen COK kucuk basla.
API key: sadece trade izni, cekim KAPALI, IP whitelist. Gercek paraya gecerken kullaniciya **uptime bagimliligi** ve **borsa-tarafi stop korumasi** konularini hatirlat (acikca istedi).
