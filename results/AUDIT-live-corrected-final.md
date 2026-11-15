# Independent LP-savings audit: live-corrected-final

Source record: `live-2026-11-15T14-03-05-394Z.json`. Every swap on the guarded and control pools between consecutive loops was fetched from Unichain Sepolia's PoolManager logs and re-valued at each loop's lead price, without using the benchmark's own profit numbers.

- Loops audited: **14**
- Swaps found: **100** (all sent by the benchmark wallet; swaps by any other address: **0**)
- Loops where the chain-derived extraction equals the recorded extraction to the wei: **14/14**
- Extracted by the arbitrageur, control pool: **210.0527** · guarded pool: **12.1938** (test-token units)
- LP loss reduction, raw: **94.19%** · conservative (an arbitrageur loss in a loop counts as 0): **85.90%**
- Same figures from the benchmark's own records: raw 94.19%

| loop | arb delay ms | guarded swaps | guarded extraction | control swaps | control extraction | vs record |
|---|---|---|---|---|---|---|
| 0 | 0 | 1 | -2.2755 | 1 | 15.4973 | match |
| 1 | 2000 | 1 | -2.7881 | 1 | 14.4923 | match |
| 2 | 4000 | 10 | 3.7630 | 1 | 15.5004 | match |
| 3 | 6000 | 10 | 3.6398 | 1 | 14.4952 | match |
| 4 | 10000 | 10 | 3.7637 | 1 | 15.5035 | match |
| 5 | 0 | 1 | -2.7893 | 1 | 14.4981 | match |
| 6 | 2000 | 1 | -3.3931 | 1 | 15.5066 | match |
| 7 | 4000 | 10 | 3.6413 | 1 | 14.5010 | match |
| 8 | 6000 | 10 | 3.7652 | 1 | 15.5097 | match |
| 9 | 10000 | 10 | 3.6420 | 1 | 14.5039 | match |
| 10 | 0 | 1 | -3.3945 | 1 | 15.5128 | match |
| 11 | 2000 | 1 | -2.7909 | 1 | 14.5068 | match |
| 12 | 4000 | 10 | 3.7667 | 1 | 15.5159 | match |
| 13 | 6000 | 10 | 3.6435 | 1 | 14.5097 | match |

Every swap transaction used is listed in `AUDIT-live-corrected-final-swaps.csv` (loop, pool, tx hash).