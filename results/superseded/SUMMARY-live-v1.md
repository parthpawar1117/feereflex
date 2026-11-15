> **SUPERSEDED — do not cite.** Benchmark v1. Its LP-savings figures are inflated by a benchmark bug (stale RPC reads stopped clean-up early). Delivery and latency below remain valid. Current results: ../SUMMARY-live-corrected-final.md and docs/RESULTS.md. Explanation: README.md in this folder.

# FeeReflex benchmark: live


Source: `live-2026-11-15T13-49-10-992Z.json` · commit `e5246f7` · started 2026-11-15T13:49:12.124Z · 24 loops · shock ±200 bps · Swap event sign convention detected: swapper

## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)

Delivered: **24/24** loops.

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock: origin receipt seen → callback seen (ms) | 24 | 2603 | 3880 | 5221 | 5314 |
| Chain timestamps: origin block → callback block (s, 1 s resolution) | 24 | 1 | 2 | 4 | 4 |
| Origin block → Lasna react tx (s) | 24 | -1 | 0 | 1 | 2 |

Negative Lasna-leg values are clock skew: Base and Lasna timestamps both have 1 s resolution and are set by different sequencers, so this leg is "within about 1 s", not faster than light.

Wall-clock figures include RPC polling (every 250 ms), so they are an upper bound on the true loop time.

## LP savings vs arbitrageur speed

After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.

**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. "Delay" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |
|---|---|---|---|---|---|---|---|
| 0 ms | 4 | 2/4 | 2/4 | 77.69 | -2.11 | **84.5%** | 102.7% |
| 2000 ms | 4 | 4/4 | 3/4 | 57.88 | -5.98 | **95.9%** | 110.3% |
| 4000 ms | 4 | 4/4 | 0/4 | 61.91 | 9.35 | **84.9%** | 84.9% |
| 6000 ms | 4 | 4/4 | 0/4 | 57.89 | 4.33 | **92.5%** | 92.5% |
| 8000 ms | 4 | 4/4 | 0/4 | 61.92 | 5.82 | **90.6%** | 90.6% |
| 10000 ms | 4 | 4/4 | 0/4 | 57.91 | 3.58 | **93.8%** | 93.8% |
| **all** | 24 | 22/24 | 5/24 | 375.20 | 14.99 | **90.0%** | 96.0% |

Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.

## Gas per transaction (from receipts)

| Transaction | n | p50 | max |
|---|---|---|---|
| Base: lead-pool shock swap (benchmark's own trade) | 24 | 116,467 | 133,728 |
| Lasna: react() that requested the callback | 24 | 106,086 | 106,163 |
| Unichain: callback tx (setReference via proxy) | 24 | 80,863 | 80,863 |
| Unichain: arb swap, guarded pool (incl. hook beforeSwap) | 24 | 131,033 | 147,945 |
| Unichain: arb swap, control pool (no hook) | 24 | 116,799 | 133,839 |

Hook overhead per swap (guarded p50 − control p50): **14,234 gas**.

## Every loop

| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |
|---|---|---|---|---|---|---|---|
| 0 | 0 | [0x370c85b8…](https://sepolia.basescan.org/tx/0x370c85b82c894a1555ae0bea5c6298bf6d58e16eedd52a51f71cc14ce1276a84) | [0xfaa10b59…](https://lasna.reactscan.net/tx/0xfaa10b596e848441cfc55337369a882b40bd4ef1f10af36e3e4dda7c3c6e664c) | [0xe0c48b82…](https://sepolia.uniscan.xyz/tx/0xe0c48b821cbaf7d7db20db7875d10263b5bde0144b0e27e4d66cc551a9d684ec) | 4780 | 19080 | 3000 |
| 1 | 2000 | [0x38282c4f…](https://sepolia.basescan.org/tx/0x38282c4f07952d4b464e9809e8978c57d434a42e17b2ad268ea9e2cd6cdc7b5e) | [0x35d2fa17…](https://lasna.reactscan.net/tx/0x35d2fa175bcd89bcec3562bc8a4a319474094a22717feee1785cc7a8d98ae3e2) | [0x4df8f783…](https://sepolia.uniscan.xyz/tx/0x4df8f783324775c4cb2cde449d7e2a08f9ae1d094f62b2e7654f50fa46fa2915) | 3085 | 11160 | 3000 |
| 2 | 4000 | [0x120db078…](https://sepolia.basescan.org/tx/0x120db078aec07eda5dd687650789c2ec905e89af951051e1de4f2400e4ed61fe) | [0x058f6e30…](https://lasna.reactscan.net/tx/0x058f6e30a064186520d79b4e152a655bb4b68787a61e0b98093afebf7c500601) | [0x047ac1f2…](https://sepolia.uniscan.xyz/tx/0x047ac1f2a7926f61febb9dd2c35f045ba7f82172f8f0f301f3d2e66c190fa51a) | 3715 | 6660 | 3000 |
| 3 | 6000 | [0xe8a5d76c…](https://sepolia.basescan.org/tx/0xe8a5d76caf28be611e875c7287ec58c044f938b338ba11addce090655defbbfe) | [0x706b0971…](https://lasna.reactscan.net/tx/0x706b0971e7ecd02b25b13ad3e6d5daeac572b8941a7f55019f7777d1e42939a5) | [0x77f18159…](https://sepolia.uniscan.xyz/tx/0x77f18159a1e6ae83a70c04698eccaacf0eb96a1f1818b5ab95b8b9bffbedc9c6) | 2603 | 9000 | 3000 |
| 4 | 8000 | [0x8eb5005b…](https://sepolia.basescan.org/tx/0x8eb5005babe1fac652aed9903d3ec53508a513e1a6a1f8ed45aa2a26e6dd3022) | [0x4f7a2545…](https://lasna.reactscan.net/tx/0x4f7a2545a92475dae6dd6e6f3112ffaf200cb4a56fc95698b5b5f20272a637ca) | [0x7d5e3e3b…](https://sepolia.uniscan.xyz/tx/0x7d5e3e3b8ed0454c6a965a05f1b016f31b6886fbb7c453d97258f85b3bb50aff) | 3612 | 9420 | 3000 |
| 5 | 10000 | [0x178d7849…](https://sepolia.basescan.org/tx/0x178d784951f7012dfd5117b9f0203ca3c253f9c5d3d426332fec258a57ade89c) | [0xc8f1a841…](https://lasna.reactscan.net/tx/0xc8f1a841f423c9626dc08730a14a029b239fa4fc96402214d370d538112bd11f) | [0xbcfe2558…](https://sepolia.uniscan.xyz/tx/0xbcfe2558d97efaac5e7a62469df341c42724f7109b8a6552755334a8e7d1c53d) | 4207 | 7380 | 3000 |
| 6 | 0 | [0xc4b95b52…](https://sepolia.basescan.org/tx/0xc4b95b526d7cddc56085c35be41d1b5fb6f40f88787217a74ce32dabaa854a22) | [0x12e12ab6…](https://lasna.reactscan.net/tx/0x12e12ab6c8c4e7c1dc5b9c1654e5f3ae903f29dfe506306dfc9843b44268815c) | [0x4b21fd6a…](https://sepolia.uniscan.xyz/tx/0x4b21fd6ab5122b6465f1b81da8fc7f6b0fe5c3a42600811d50f7af626f3264bb) | 3880 | 8940 | 3000 |
| 7 | 2000 | [0xc30f7d0b…](https://sepolia.basescan.org/tx/0xc30f7d0b4f43218c3d654d22193d5347eab835943a89a0e258eecaa5de931d00) | [0x589d1138…](https://lasna.reactscan.net/tx/0x589d1138e5d2849a98bdda550c4c8a9b335a3681adcdab8b25f5606db088b941) | [0xc7e0ca14…](https://sepolia.uniscan.xyz/tx/0xc7e0ca14061598f4e33b35a966ef6a4bb617dfb272e9d36484796f9c911c2e3b) | 4486 | 11160 | 3000 |
| 8 | 4000 | [0x80ebfe7c…](https://sepolia.basescan.org/tx/0x80ebfe7c542d7977d1ad9833c69092ac656c65dc6be0458b4b1eff4ec58d24f0) | [0xcf015a8a…](https://lasna.reactscan.net/tx/0xcf015a8a84310c67d430add5bf7c9fbc068ce9724aee6ec91756bfe3b5e7be2a) | [0x0b36c314…](https://sepolia.uniscan.xyz/tx/0x0b36c3149a24fa9d63119fe6177db10f3006a1f86201b826d0bbdc9871dd3878) | 2609 | 11580 | 3000 |
| 9 | 6000 | [0xde9d0814…](https://sepolia.basescan.org/tx/0xde9d081477f5cd673bac8958116df0c5a2c8571abbe14170bb3832b8f98ba65d) | [0x5865b7f4…](https://lasna.reactscan.net/tx/0x5865b7f47c12096981386095733c63f63cdc76ee4bdb773d2d658a871b0c410e) | [0x18031a29…](https://sepolia.uniscan.xyz/tx/0x18031a29ccc74facb081a394e8271cb62c52e805308dc31f4d87f00406690054) | 3158 | 6120 | 3000 |
| 10 | 8000 | [0x32f55903…](https://sepolia.basescan.org/tx/0x32f559035342442781b8b2a3be7bac9fa698b2cf976f49e9f5fa2f0ad5decac3) | [0xce1b2000…](https://lasna.reactscan.net/tx/0xce1b2000313660df21811473b8439efeb65aa81555e770e8083c7ecacf0a39ee) | [0xed932217…](https://sepolia.uniscan.xyz/tx/0xed932217d9ae2183db7b7f55118a0cb23a1f52324110a3d45300e7593d5a745c) | 4728 | 9720 | 3000 |
| 11 | 10000 | [0xc260ec52…](https://sepolia.basescan.org/tx/0xc260ec5293db7073595d06d6c112f97b87da643f106d9b61453a63b5a61b28cf) | [0x67aa31c0…](https://lasna.reactscan.net/tx/0x67aa31c0281ca083eb8afeaf5bab5282c4c0b54cd0ee1f80f3d5b32d72cac22a) | [0x16e5204d…](https://sepolia.uniscan.xyz/tx/0x16e5204db0e9ef88cdafb2f4beb278e0b21781e70e3ee7686f05802718ac6470) | 3627 | 8820 | 3000 |
| 12 | 0 | [0x21f98c89…](https://sepolia.basescan.org/tx/0x21f98c89de1970dcb8bf5cf18596ebef7061a550a1c829ad0ce08d80dff4b257) | [0x8b92ef1b…](https://lasna.reactscan.net/tx/0x8b92ef1bc62faf1fef8fee9faa4c06fb0a63eb407459863834fca3ee5cd8424a) | [0x8607e6c9…](https://sepolia.uniscan.xyz/tx/0x8607e6c9a76b5c72d3262400892295b3e92cbf2b087924c75fb6f72756986b77) | 5169 | 3000 | 3000 |
| 13 | 2000 | [0xf3657be4…](https://sepolia.basescan.org/tx/0xf3657be465cdc94d73db48e46923051c250480a79058bf33948ba36b39e212a4) | [0xdef0cf2a…](https://lasna.reactscan.net/tx/0xdef0cf2a842b342dc083fcd698d4a0a190aec863257e1c9ef664d8cbd29be004) | [0x1a162b72…](https://sepolia.uniscan.xyz/tx/0x1a162b72b1398d03ba6d2544905176db65210b1cb7117a4a6947d0f428cd51d8) | 5314 | 11160 | 3000 |
| 14 | 4000 | [0x394e61c1…](https://sepolia.basescan.org/tx/0x394e61c16ab5cde9d1ecdb9510cc9385c1cb8ef5aa79f0e83efd2d239ed278cc) | [0x3bc770c3…](https://lasna.reactscan.net/tx/0x3bc770c35857d1de6620036edf005693a5d88de1551788ddd0e0baa66c4f46fe) | [0x65108fda…](https://sepolia.uniscan.xyz/tx/0x65108fda970e0305b043562b69327e2ff9cd03a6036e3ad7c15c308e21d818ed) | 3687 | 11580 | 3000 |
| 15 | 6000 | [0xa8d8dd3c…](https://sepolia.basescan.org/tx/0xa8d8dd3ca86091fafb4f7c78b0048e01affb4b342b7bf90f67a0bba92bd1adb0) | [0x3b81853d…](https://lasna.reactscan.net/tx/0x3b81853d17a78fcef739e87ea2fd85ccf763fbbdd2613988128f0a88beeaae75) | [0x17beb946…](https://sepolia.uniscan.xyz/tx/0x17beb946f9b23fc78f3e8f7570a14db084c0d729d0ed195db8e71198bf42d978) | 4140 | 8160 | 3000 |
| 16 | 8000 | [0x7b1f7f3e…](https://sepolia.basescan.org/tx/0x7b1f7f3e2067ef92c2003023ea60f8dad79388d2076d93a3acf4afb7a9d5ed43) | [0xaacb73b5…](https://lasna.reactscan.net/tx/0xaacb73b55a51ea14f9e96070bbce5c06bcbac76cdcfbd3e400502729d9cdd4db) | [0x31866c45…](https://sepolia.uniscan.xyz/tx/0x31866c45ea18da855253c544dd722908bc5af82a56ac5434d6334959174d11ec) | 4141 | 8460 | 3000 |
| 17 | 10000 | [0x5febe8d6…](https://sepolia.basescan.org/tx/0x5febe8d68189477534d8495a355690fb5dff2e303e3d1f3feddfce9c7a54d92f) | [0xcd7f1b6f…](https://lasna.reactscan.net/tx/0xcd7f1b6f4365d5d2c5d6f83756eeea72aac466297d89f250424c3776f778089a) | [0xd5b25ab4…](https://sepolia.uniscan.xyz/tx/0xd5b25ab48b1e57488ae1c7e12415863b1e3236257f9cfb16a86eb2259c83c0eb) | 5221 | 7980 | 3000 |
| 18 | 0 | [0xf4cf46e7…](https://sepolia.basescan.org/tx/0xf4cf46e79b200090b0bbdc2334f9823e4d899d6817cd946f02d2604b58b59c20) | [0xb6839151…](https://lasna.reactscan.net/tx/0xb6839151ae1755e4247e092a593bfd63311273284c367b9ba659c5f7e24a8978) | [0xb5d8b02b…](https://sepolia.uniscan.xyz/tx/0xb5d8b02b1eea7e5b43e4290dcb218c4bbb68685a92c7a0ef979fe11aa6d34d2a) | 5097 | 3000 | 3000 |
| 19 | 2000 | [0xddecf024…](https://sepolia.basescan.org/tx/0xddecf0247d25dc3bc2709bf8f5dc66da6408bd8dcbad4966f09adb5284983303) | [0x29ffab90…](https://lasna.reactscan.net/tx/0x29ffab909136e006bb7aece79c59bc5b25791b8ed89741a73c70315755efd4ec) | [0x71b97439…](https://sepolia.uniscan.xyz/tx/0x71b9743955a09ec433b48fb535911b5cf271ec407add2a62f687c23d56090fb1) | 4183 | 11160 | 3000 |
| 20 | 4000 | [0xde5fd36b…](https://sepolia.basescan.org/tx/0xde5fd36b1c02b2033adf4f6efb2d442bd53a7ed1897d6732bfaa3c50a1ad7dfb) | [0x35fc04f9…](https://lasna.reactscan.net/tx/0x35fc04f98226e11ff5ccf2456b5a411cb0f3a1934b516d63ba921f28bff55685) | [0x669af850…](https://sepolia.uniscan.xyz/tx/0x669af850c016013648247d8d8605b9ddd78cb4b1ab9ddb93e7f090687ec9ba99) | 3663 | 11580 | 3000 |
| 21 | 6000 | [0xcdd9a1ff…](https://sepolia.basescan.org/tx/0xcdd9a1ff10611f40a4eae606642a968c167efd056b6c50548e4d39c8e3654b5d) | [0x0f4c8c94…](https://lasna.reactscan.net/tx/0x0f4c8c94bacce09d3988f1dc33a70a0327d7c7aba3687ce7bf83f3bc9c645f1c) | [0x9e7f86b8…](https://sepolia.uniscan.xyz/tx/0x9e7f86b86072ff3140adf69125cefd923c167a53c371cc8cdc6eb32d4e1d4fbf) | 3232 | 8160 | 3000 |
| 22 | 8000 | [0x42c90391…](https://sepolia.basescan.org/tx/0x42c903915c26772b8abfb4feb2c2e1b373015b49d739bda3fe0337528eead49d) | [0x8f4df5b8…](https://lasna.reactscan.net/tx/0x8f4df5b84a05f3f15bb78a341245edaf44d24e7acd06b2645fa77cc5a7630ccc) | [0x4e9bb4b6…](https://sepolia.uniscan.xyz/tx/0x4e9bb4b6565c1fe8329d5ea3fffe53f8d3fa8bc81d646ed3f24de3d9504b1df3) | 5097 | 9780 | 3000 |
| 23 | 10000 | [0x318117aa…](https://sepolia.basescan.org/tx/0x318117aa72406e10a7ff5e08fdb55c0a7267de6be632dec8be53927c1a0e95ea) | [0x7551befa…](https://lasna.reactscan.net/tx/0x7551befa9fb6e5d9a9750b84a347e1f39ca6a1649f02e17f523ff7381e34559b) | [0x57a31fb9…](https://sepolia.uniscan.xyz/tx/0x57a31fb9fe45dcf83b0d039753b79a0ac928f3fe9b79583b553a41602a34a6b3) | 3046 | 7200 | 3000 |
