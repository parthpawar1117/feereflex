# FeeReflex benchmark: live


Source: `live-2026-11-15T14-03-05-394Z.json` · commit `e5246f7` · started 2026-11-15T14:03:06.518Z · 14 loops · shock ±200 bps · Swap event sign convention detected: swapper

## Full-loop latency (lead swap on Base → reference stored by the hook on Unichain)

Delivered: **14/14** loops.

| Measure | n | min | p50 | p95 | max |
|---|---|---|---|---|---|
| Wall clock: origin receipt seen → callback seen (ms) | 14 | 2029 | 3656 | 4618 | 4618 |
| Chain timestamps: origin block → callback block (s, 1 s resolution) | 14 | 1 | 2 | 4 | 4 |
| Origin block → Lasna react tx (s) | 14 | -1 | -1 | 1 | 1 |

Negative Lasna-leg values are clock skew: Base and Lasna timestamps both have 1 s resolution and are set by different sequencers, so this leg is "within about 1 s", not faster than light.

Wall-clock figures include RPC polling (every 250 ms), so they are an upper bound on the true loop time.

## LP savings vs arbitrageur speed

After each shock, a rational arbitrageur trades the guarded pool and an identical plain 0.30% control pool after the same delay, then keeps trading both until neither is profitable. Extraction = arbitrageur profit valued at the true (lead) price, which is exactly what LPs lose.

**Headline metric is the conservative one:** a loop where the arbitrageur lost money on the guarded pool counts as 0 extraction, not as a gain for LPs. "Delay" is when the benchmark bot *sends* its trade after seeing the origin receipt over a public RPC; the trade executes about a Unichain block later.

| Arb send delay | loops | arb paid FeeReflex fee | arb lost money | extracted from control | extracted from guarded | LP loss reduction (conservative) | raw |
|---|---|---|---|---|---|---|---|
| 0 ms | 3 | 3/3 | 3/3 | 45.51 | -8.46 | **100.0%** | 118.6% |
| 2000 ms | 3 | 3/3 | 3/3 | 44.51 | -8.97 | **100.0%** | 120.2% |
| 4000 ms | 3 | 3/3 | 0/3 | 45.52 | 11.17 | **75.5%** | 75.5% |
| 6000 ms | 3 | 3/3 | 0/3 | 44.51 | 11.05 | **75.2%** | 75.2% |
| 10000 ms | 2 | 2/2 | 0/2 | 30.01 | 7.41 | **75.3%** | 75.3% |
| **all** | 14 | 14/14 | 6/14 | 210.05 | 12.19 | **85.9%** | 94.2% |

Amounts are test-token units (token1 of the guarded pool), valued at the lead pool's post-shock price.
Loops excluded because a first arbitrage reverted: 0. Clean-up swaps that reverted: 0.

## Gas per transaction (from receipts)

| Transaction | n | p50 | max |
|---|---|---|---|
| Base: lead-pool shock swap (benchmark's own trade) | 14 | 116,467 | 116,692 |
| Lasna: react() that requested the callback | 14 | 106,088 | 106,175 |
| Unichain: callback tx (setReference via proxy) | 14 | 80,863 | 80,863 |
| Unichain: arb swap, guarded pool (incl. hook beforeSwap) | 14 | 131,001 | 131,277 |
| Unichain: arb swap, control pool (no hook) | 14 | 116,803 | 117,064 |

Hook overhead per swap (guarded p50 − control p50): **14,198 gas**.

## Every loop

| # | delay | origin (Base) | react (Lasna) | callback (Unichain) | loop ms | guarded arb fee | control arb fee |
|---|---|---|---|---|---|---|---|
| 0 | 0 | [0xc678cb74…](https://sepolia.basescan.org/tx/0xc678cb74b1766087127ecf39203174fe6af53312379eb03a4d706cad65eddfa7) | [0xe1b882cd…](https://lasna.reactscan.net/tx/0xe1b882cd2062617ef86e473f07404598daed390698c573e67be8038220a910c1) | [0xdfc38bee…](https://sepolia.uniscan.xyz/tx/0xdfc38beea5f9b70bcfffa7ea8c1afeb4af880ef2c90927125f3083499a66c8c1) | 3156 | 10080 | 3000 |
| 1 | 2000 | [0x6c271686…](https://sepolia.basescan.org/tx/0x6c271686a20465cc956ec64f69a660d342e1f1d2de2ffc46c271471a24f01bfb) | [0xf36b548f…](https://lasna.reactscan.net/tx/0xf36b548fa349142af83519ee336364220cb509a215f0fbb79fc8e36c7d51e8d7) | [0xa9f62475…](https://sepolia.uniscan.xyz/tx/0xa9f62475f8fe743864920e17ab884ceb600ffd318aadfefdafe4473d6d5f77f5) | 3165 | 11160 | 3000 |
| 2 | 4000 | [0x2c669b8a…](https://sepolia.basescan.org/tx/0x2c669b8ac947ba1f5ac15ce3c6593c2a81bea67b17e8b4d43c1708a90459103c) | [0xefbe9b28…](https://lasna.reactscan.net/tx/0xefbe9b28bd37ebe1034fd60184226d74ed63a905c0089049af84c31b0fb1684b) | [0x97db1145…](https://sepolia.uniscan.xyz/tx/0x97db1145d967222447ed46368241dc031152f49c626dc9017782c6efe8dc9a9c) | 2029 | 11580 | 3000 |
| 3 | 6000 | [0x74a11035…](https://sepolia.basescan.org/tx/0x74a1103555a7c2cd99403a4404a423710fce0e824952c4f3f9470ee0a4c5e598) | [0x86789427…](https://lasna.reactscan.net/tx/0x86789427bd2d73aa789b8a624fc5f086fdcf27431c405208874aafa82d0d4896) | [0x2e8e849e…](https://sepolia.uniscan.xyz/tx/0x2e8e849ea044b24054f7f074d8cc4cc85bc4c25317838af6fcd8707a45e44d53) | 3668 | 11160 | 3000 |
| 4 | 10000 | [0x4556be2c…](https://sepolia.basescan.org/tx/0x4556be2c39f3c431f40f6120655531fc818795e17a21dd17202c86928c0bace0) | [0xa601758a…](https://lasna.reactscan.net/tx/0xa601758a28d7e355f1194f74e15ae02cfb7369620efdba212e09eb697d811a36) | [0xf9cc4805…](https://sepolia.uniscan.xyz/tx/0xf9cc4805740ab65b05c980cb6f909d9ec98e76a12c16e1961902e9aa149b5362) | 4165 | 11580 | 3000 |
| 5 | 0 | [0x05a96bb4…](https://sepolia.basescan.org/tx/0x05a96bb46789442dff01407f02cde8b6a6cf23c9b0d5aeba0b4d5832c5cea631) | [0x5c583b3a…](https://lasna.reactscan.net/tx/0x5c583b3a1c58e85e1fe09020081f11d614f135fecc6e75f2c74d5459349adb5c) | [0xc7777c1b…](https://sepolia.uniscan.xyz/tx/0xc7777c1b9d55526e39caba041566d301764d6438aee09a293f53da9ff2db7dd6) | 4168 | 11160 | 3000 |
| 6 | 2000 | [0x47f09e2f…](https://sepolia.basescan.org/tx/0x47f09e2fa450ca92191c8473c6f007ec468a84f544e5bb9c71be5ea92a0f9c70) | [0xe5d0513e…](https://lasna.reactscan.net/tx/0xe5d0513eb704bad72983dce48eb23fbbf56ba392410c26087482d7f05041b5e9) | [0x6fd12cd9…](https://sepolia.uniscan.xyz/tx/0x6fd12cd90d223416805faec7d44229708e6a61769706b7182d6b4eae77bc3c90) | 4260 | 11580 | 3000 |
| 7 | 4000 | [0xb0f95bd8…](https://sepolia.basescan.org/tx/0xb0f95bd827593327212e1b59541377191c16244ebd79302a3efcbe0c4b89c95e) | [0x447729b2…](https://lasna.reactscan.net/tx/0x447729b2f87fc009818f6d564faa989d677906dbd0c1a9fa40eca46f0726c213) | [0xb8e3f002…](https://sepolia.uniscan.xyz/tx/0xb8e3f0024356a6184a592ab86aa9fb17ee493762d38bc5e4035d11ecf70ccc28) | 3795 | 11160 | 3000 |
| 8 | 6000 | [0xfeda1106…](https://sepolia.basescan.org/tx/0xfeda1106521667f510af09b3e1de1fd8a3c47058c5fdfa546614d1aac9a1b431) | [0x162abeb8…](https://lasna.reactscan.net/tx/0x162abeb83c61b56dfed2a902c54edf5a33b73c2d8fe4df586788fd5a4e262d53) | [0xa1b20a06…](https://sepolia.uniscan.xyz/tx/0xa1b20a06e2d1a816f72ed85465da00976960e0d2b576de6158c860697849d6a6) | 3614 | 11580 | 3000 |
| 9 | 10000 | [0xbfedfb9e…](https://sepolia.basescan.org/tx/0xbfedfb9e6623c73c3b8c9b446e5e192e2630f8cb07ee935c571750916f9d7385) | [0xb4abbc29…](https://lasna.reactscan.net/tx/0xb4abbc29fec1ea60dfc5dac571f5d14154d8fadb7682a046503280f931f6c7bf) | [0x60e603ab…](https://sepolia.uniscan.xyz/tx/0x60e603ab8d29d9e27696f59f16134e013485c1f52ef5dd2f6e328b037b8b62ed) | 4260 | 11160 | 3000 |
| 10 | 0 | [0x9692d430…](https://sepolia.basescan.org/tx/0x9692d430978e549ed5a2f1d9f2ba9558c6ed6fe3d6619776411421a66827da14) | [0x950e3b77…](https://lasna.reactscan.net/tx/0x950e3b771edfa94136b741cd0ad3a25b0b38a7bd0bf8de28fce151c5d6ff097a) | [0xee4f12ea…](https://sepolia.uniscan.xyz/tx/0xee4f12ea88d3d9dd16e4931adc23fbfceab741a34b14690d39fe81a83dfa06f5) | 3656 | 11580 | 3000 |
| 11 | 2000 | [0x3ee04c56…](https://sepolia.basescan.org/tx/0x3ee04c565d7068f45e4538eb8c565740f30c4d5503b76a4249a6c9901a6ed390) | [0xef878189…](https://lasna.reactscan.net/tx/0xef878189138dcfcb2764360a536153f4a1c2684f7ab88e70befed66561c73a60) | [0xc5c329a8…](https://sepolia.uniscan.xyz/tx/0xc5c329a8421d78bcad4d9f14c943afccf5e9f4d9916f6758e560057ce8068fb0) | 4618 | 11160 | 3000 |
| 12 | 4000 | [0x0697c0d0…](https://sepolia.basescan.org/tx/0x0697c0d06e2f6426c42a423c4ddd044c02d66e4357711d3b359178c0ebf71ba7) | [0xd4d25047…](https://lasna.reactscan.net/tx/0xd4d2504757714ffb6a528041fac2a1c19d2e56ed544bedec910de0f34d8a2cb4) | [0x44585e67…](https://sepolia.uniscan.xyz/tx/0x44585e679614fe1519a686f19e2a2146e1a8850c412be85c9f32663480af90a2) | 2632 | 11580 | 3000 |
| 13 | 6000 | [0x0812464a…](https://sepolia.basescan.org/tx/0x0812464af8512a4243521dd1bcb8fba8a14a04b31d526cac1cdfc8dfa06e8d99) | [0xeddd1520…](https://lasna.reactscan.net/tx/0xeddd152068deaa8045d1ab17cd451499775d4bbe6a8ae9c458f0d6634f360b07) | [0x46f1b986…](https://sepolia.uniscan.xyz/tx/0x46f1b986a5e21449b1a924f20e52d1719ee3b1e14d1a49793bb4ed54ecedead1) | 3115 | 11160 | 3000 |
