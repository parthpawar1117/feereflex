# What Reactive does here, and what we'd ask for next

## Why the reactive contract can't be removed

`FeeReflexReactive` makes the decision. It is not a relay that forwards every event.

| Job | Why it has to happen on Reactive | Code |
|---|---|---|
| Keep the latest price of both pools | It is the only contract here that sees both chains. The hook can't read Base | `react()` |
| Decide if a price move is worth a callback | Base makes five blocks a second, and each callback costs money | `_maybePush`, trigger gap |
| Correct a reference that has drifted | The price may move back before the 60 s lifetime ends | `_maybePush`, `REASON_DRIFT` |
| Refresh a reference while a gap stays open | Otherwise the pool loses protection after 60 s | `_maybePush`, `REASON_REFRESH` |
| Send the update with no server or bot | A bot would be one more key to trust and one more process to keep alive | `requestCallbackV_1_0` |

The hook does the other half: it checks the sender, then sets the fee of each swap from the live pool
price. Without Reactive it has no reference, and the pool is an ordinary 0.30% pool.

## Feature requests

Each one comes from a problem we hit while building this.

### 1. A minimum interval on subscriptions

**Problem.** Every matching event runs a paid `react()`, even when the contract then decides to do
nothing (about 42,600 gas). Our guarded pool is public, so anyone can send tiny swaps on Unichain and
use up our REACT (finding F1 in [SECURITY.md](SECURITY.md)). One loop with nine clean-up swaps cost
about 0.2 lREACT instead of 0.05.

**Request.** An optional "at most one delivery every N seconds, keep the latest" setting in
`subscribe`. Today it filters on chain, contract and topics only. For a price feed, the latest event is
the only one that matters.

### 2. The origin block's timestamp in `LogRecord`

**Problem.** `LogRecord` has the block number, block hash and transaction hash, but no time. A contract
can't tell how old an event is, so it can't drop one that arrives late. Our latency benchmark had to
fetch the origin block separately.

**Request.** Add the origin block's timestamp, in milliseconds where the chain provides it. Base blocks
are 200 ms apart, so several share the same second.

### 3. One ID that links origin, reaction and callback

**Problem.** To prove a full loop we had to match three transactions on three chains. We put the origin
block number in our own events and searched for it (`waitReference` and `findLasnaLeg` in
`bench/run.ts`). Every team that shows a full loop needs something similar.

**Request.** An RPC method or explorer page that takes an origin transaction hash and returns the
`react()` transaction and the callback transaction.

### 4. An official local relay

**Problem.** The system contract doesn't exist on a local chain. We wrote a stand-in
(`bench/relay-sim.ts`) to rehearse the full loop on forks. It caught a real bug before we deployed: the
first price move after deployment was ignored.

**Request.** A maintained tool that watches local forks, calls `react()` and delivers callbacks with
the real sender rules and an adjustable delay.
