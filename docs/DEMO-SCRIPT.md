# Demo video: script and recording checklist (target 2:45, hard limit 3:00)

The video shows the demo site, one real loop on the explorers, and the code. Judges score Execution, Integration,
Usefulness and Craft equally, so each one gets its own scene. **Don't say a number that isn't in this file or in
[RESULTS.md](RESULTS.md).**

Everything shown is recorded evidence, so nothing can fail on camera and it costs no testnet funds.

## Before recording

- [ ] 1080p, browser zoom 125%, notifications off, microphone checked.
- [ ] Tabs open in this order:
  1. The demo site, with loop 2 selected. Locally: double-click `site/index.html`
  2. Base: [price move](https://sepolia.basescan.org/tx/0x2c669b8ac947ba1f5ac15ce3c6593c2a81bea67b17e8b4d43c1708a90459103c)
  3. Lasna: [our contract reacts](https://lasna.reactscan.net/tx/0xefbe9b28bd37ebe1034fd60184226d74ed63a905c0089049af84c31b0fb1684b)
  4. Unichain: [callback](https://sepolia.uniscan.xyz/tx/0x97db1145d967222447ed46368241dc031152f49c626dc9017782c6efe8dc9a9c)
  5. `src/FeeReflexReactive.sol` at `_maybePush`
  6. The README at "What is each fraction of a second worth?"
- [ ] Read the script aloud once with a timer. Put it in your own words where you can.

## Script

| Time | Screen | Say |
|---|---|---|
| 0:00–0:25 | Site, top of the page | "When the price of ETH moves on Base, the same pool on Unichain still offers the old price for a moment. Bots buy at that old price, and the people who funded the pool pay for it. FeeReflex uses Reactive Omni to warn the Unichain pool, so it charges those bots more." |
| 0:25–0:55 | Site: press **Play** on loop 2, let it finish | "This is a real testnet run. The price moves on Base. One second later the warning arrives on Unichain. Then our bot trades two pools that are the same, except one has FeeReflex. It takes 15.5 tokens from the plain pool and 3.8 from ours." |
| 0:55–1:20 | Tabs 2, 3, 4 | "Here is that loop on-chain. The swap on Base. Our reactive contract on Lasna, which asks for the callback. And the callback on Unichain, sent by Reactive, not by me. Across 14 loops, all 14 arrived, with a median of 2 seconds." |
| 1:20–1:45 | Tab 5, `_maybePush` | "The reactive contract makes the decision. It keeps the price of both pools, ignores moves that are too small, doesn't send the same warning twice, and corrects it if the price moves back. The hook can't do this, because it can't see Base." |
| 1:45–2:25 | Site, speed chart | "But is 2 seconds fast enough? We replayed a week of real trades on two Unichain pools, and we wrote down the test before we ran it. The answer is no. On the busier pool, half of the losing trades arrived within 0.4 seconds. With no delay, our fee would recover 81% of that loss. At 2 seconds, it recovers about 2%." |
| 2:25–2:45 | Site, "What works and what doesn't" | "So the mechanism works, and now we know the speed it needs. As Reactive gets faster, this chart shows what each fraction of a second is worth to the people who fund these pools. The code, the data and every transaction are in the repo." |

## Careful with these

- Loop 2 is one of the fastest loops. Say "one second" for this loop and "median 2 seconds" for all of them.
- Say "our bot" for the testnet trades. Say "real trades" only for the mainnet replay.
- The 81% and 2% are for losses opened by Base moves in the 0.05% pool. They are exploratory.
- Nothing of ours is deployed on mainnet.

## After recording

- [ ] Watch it once at normal speed: under 3:00, every number matches, text is readable.
- [ ] Upload it to YouTube as unlisted or public, and open the link in a private window to check that it plays.
- [ ] Add the link to `README.md` and `docs/SUBMISSION.md`.

## Optional: one live loop on camera

It costs about 0.05 lREACT, and the reactive contract has about 0.27 left. In `bench/`:
`node run.ts --label demo --delays 0 --repeat 1 --ref-timeout-ms 60000`

The pools are currently 173 bps away from the lead price because of the incomplete loop 14, so the trade will be larger
than usual.
