# Demo video: script and recording checklist (target 2:40, hard limit 3:00)

The video shows the demo site, one real loop on the explorers, and the code. **Don't say a number that isn't in this file.**
Everything shown is recorded, so nothing can fail on camera.

## Before recording

- [ ] 1080p, browser zoom 125%, notifications off, microphone checked.
- [ ] Tabs open in this order:
  1. The [demo site](https://feereflex.vercel.app), scrolled to "Watch a bot win and still pay", with run 4 selected
  2. Base: [the price moves](https://sepolia.basescan.org/tx/0x58562af1b1cda873ceab7c32e43136c72cb8b8cfacb51b85160fdd770e8ca566)
  3. Lasna: [our contract decides](https://lasna.reactscan.net/tx/0x676005f8bbc09de4ebb8cafca54bc0a2d483518c921c0c6721fd171313b7c71a)
  4. Unichain: [Reactive delivers the price](https://sepolia.uniscan.xyz/tx/0xc551a252b3b9d9fabf41261e5c1e54c01274540357603c9accda4d96f80a02a1)
  5. Unichain: [the bot's share is taken](https://sepolia.uniscan.xyz/tx/0x0e1093b043f8c52228e440585152815776ab53c06e6a7dd76e962a8cc3ea7e9c)
  6. `src/FeeReflexHoldReactive.sol` at `_maybePush`
- [ ] Read the script aloud once with a timer. Put it in your own words where you can.

## Script

| Time | Screen | Say |
|---|---|---|
| 0:00–0:25 | Site, top of the page | "When ETH moves on Base, a pool on Unichain still offers the old price for a moment. Bots buy at that old price, and the people who funded the pool pay for it. You can warn the pool, but the best bots trade before any warning arrives. FeeReflex charges them anyway." |
| 0:25–1:05 | Scroll down to the race and press **Play** on run 4. It takes 18 s, so press **Stop** while you explain a step and **Play** to go on. Let it finish | "This is a real testnet run. An ordinary trader swaps, and 0.10% of the swap stays in the pool. The price moves on Base. The bot trades 0.6 seconds later, and no warning is here yet. One second after that, Reactive delivers the Base price. Six seconds after the bot's trade, the pool looks back, sees that the bot used an old price, and takes its 0.10%. The bot keeps a quarter of what it made on a plain pool. The ordinary trader gets everything back." |
| 1:05–1:25 | Tabs 2, 3, 4, 5 | "Here it is on-chain. The swap on Base. Our contract on Reactive Lasna, which decides to send the price. The callback on Unichain, sent by Reactive and not by me. And the bot's share, taken." |
| 1:25–1:50 | Site, "2.1 s from Base to our hook". The lines race at real speed; press **Race them again** when you start talking | "We timed the full loop 60 times, on one clock. All 60 arrived. The median is 2.1 seconds, 95 percent took at most 3, and the slowest took 3.9." |
| 1:50–2:15 | Site, "What if the loop were slower?" Scroll slowly from 2 s to 8 s and let the number fall | "Why does that matter? We replayed a week of real trades. At our speed, this recovers 69 percent of the loss from Base price moves. Without the hold it is 4 percent. And if the loop takes 8 seconds instead of 2, it falls to 8 percent. That is why this needs Reactive Omni." |
| 2:15–2:30 | Tab 6, `_maybePush` | "The reactive contract makes the decision. It keeps the price of both pools and sends only what matters. The hook can't do that, because it can't see Base." |
| 2:30–2:45 | Site, "What works and what doesn't" | "It isn't perfect. It can't recover much of a very large move, and it runs on testnets. The code, the data and every transaction are in the repo." |

## Careful with these

- Say "our bot" for the testnet trades. Say "real trades" only for the replay.
- The 69% and 4% are for losses opened by Base moves in the 0.05% pool, with Unichain's clock corrected. The planned number was 75.9%.
- The idea of holding back part of a swap is Hikae's. If you mention the idea's origin, credit them.
- Nothing of ours is deployed on mainnet.

## After recording

- [ ] Watch it once at normal speed: under 3:00, every number matches, text is readable.
- [ ] Upload it to YouTube as unlisted or public, and open the link in a private window to check that it plays.
- [ ] Add the link to `README.md` and `docs/SUBMISSION.md`.

## Optional: one live loop on camera

It costs about 0.07 lREACT. In `bench/`, run `node status-hold.ts` first, then
`node run-hold.ts --loops 1 --shock-bps 60 --bot prepared`.
