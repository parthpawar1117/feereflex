# Incomplete loop 14 of the corrected benchmark (not counted anywhere)

The corrected benchmark was stopped on purpose (Reactive contract funds; no further funding). The
intent was to stop between loops. The stop landed **11 s into loop 14** instead: loop 13 had
already been saved before the stop watcher started, and the watcher stopped the process on its
first check. Recorded here so the chain history has no unexplained transactions.

| Leg | Chain | Transaction | Block |
|---|---|---|---|
| Origin: lead-pool shock (success) | Base Sepolia | `0x31ef96fd84a726020873297f38680dbdaafee8aadca65dec57d6cd4ac403dc45` | 59150624 |
| `react()` → callback requested | Lasna | `0xf5724cdfef72185b3db6fa26a8e1b6248a4e12cb44b0749d9ba45b95fa31b042` | 8414090 |
| Callback `setReference` (delivered by Reactive) | Unichain Sepolia | `0x8cb8defa33c7be3fa7242d0bbfac69f81657598e9daa370568b8cf030265eec2` | 67899568 |
| Arbitrage (10 s delay) | — | never sent: the process was stopped first | — |

Effect on results: none. Loop 14 is not in `live-2026-11-15T14-03-05-394Z.json`, so it is in no
latency, savings or gas figure. Its only lasting effect is that the Unichain pools were left 173 bps
from the lead price (no arbitrage followed the shock).
