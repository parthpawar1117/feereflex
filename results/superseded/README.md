# Superseded: live benchmark v1 (2026-11-15 13:49 UTC)

Kept for transparency, **not** used for any published number.

All 24 loops delivered and all 120 transaction hashes verify on-chain, so the latency and gas
figures in it are real. The LP-savings figures are not trustworthy: the clean-up loop read pool
state from a load-balanced public RPC right after its own swaps, sometimes got pre-swap state,
re-sent an already-executed trade, reverted (`PriceLimitAlreadyExceeded`) and stopped early. The
guarded pool was left partly unconverged, which shrank the next loop's gap and inflated savings
(reported 90% conservative / 96% raw). Fixed in bench/run.ts by pinning reads to the block of our
latest receipt and counting reverts; see ../SUMMARY-live-corrected-final.md (and docs/RESULTS.md)
for the corrected run, which is the only source of published performance figures.
