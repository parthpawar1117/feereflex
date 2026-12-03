// Checks that the tests notice when a safety guard is broken.
// For each guard: copy the contracts to a temporary folder, break that one guard, and run all the tests.
// "Caught" means at least one test fails. The real src/ is never touched.
//
//   node mutation-test.ts            (needs Foundry on PATH; takes a while, every guard is a recompile)
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const HOOK = "src/FeeReflexHook.sol";
const REACTIVE = "src/FeeReflexReactive.sol";
const MATH = "src/libraries/FeeMath.sol";
const HOLD = "src/FeeReflexHoldHook.sol";
const HOLD_REACTIVE = "src/FeeReflexHoldReactive.sol";

// [file, what the guard does, code to find (must occur once), broken version]
const GUARDS: [string, string, string, string][] = [
  // Who may call what
  [HOOK, "only the callback proxy can set a reference", "if (msg.sender != callbackProxy) revert NotCallbackProxy();\n        if (rvmId", "if (rvmId"],
  [HOOK, "only our reactive contract can set a reference", "if (rvmId != reactive || rvmId == address(0)) revert NotReactive();", ""],
  [HOOK, "only the PoolManager can call the hook", "if (msg.sender != address(poolManager)) revert NotPoolManager();", ""],
  [HOOK, "only the owner can set the reactive contract", "if (msg.sender != owner) revert NotOwner();\n        if (reactive != address(0))", "if (reactive != address(0))"],
  [HOOK, "the reactive contract can be set only once", "if (reactive != address(0)) revert ReactiveAlreadySet();", ""],
  [HOOK, "the reactive contract can't be the zero address", "if (reactive_ == address(0)) revert ZeroAddress();", ""],
  [HOOK, "only the owner can change the settings", "if (msg.sender != owner) revert NotOwner();\n        _setConfig(config_);", "_setConfig(config_);"],
  [HOOK, "only the callback proxy can collect payment", "if (msg.sender != callbackProxy) revert NotCallbackProxy();\n        _send", "_send"],
  [HOOK, "only the owner can withdraw", "if (msg.sender != owner) revert NotOwner();\n        _send", "_send"],
  [REACTIVE, "only Reactive's system contract can call react()", "function react(LogRecord calldata log_) external onlySystem {", "function react(LogRecord calldata log_) external {"],
  // Settings
  [HOOK, "the base fee can't be above the maximum fee", "c.baseFee > c.maxFee || ", ""],
  [HOOK, "the maximum fee can't be above 10%", "c.maxFee > 100_000 || ", ""],
  [HOOK, "the captured share can't be above 100%", "c.captureBps > 10_000 || ", ""],
  [HOOK, "the lifetime can't be zero", "c.refTtl == 0\n                || ", ""],
  [HOOK, "the trusted gap must be above the minimum gap", "c.refTtl == 0\n                || c.maxTrustedGapBps <= c.minGapBps", "c.refTtl == 0"],
  [HOOK, "the pool must use a dynamic fee", "if (!key.fee.isDynamicFee()) revert MustUseDynamicFee();", ""],
  // Pricing
  [HOOK, "an older price can't replace a newer one", "if (originBlock < r.originBlock) {", "if (false) {"],
  [HOOK, "a reference expires", " || block.timestamp > uint256(r.setAt) + c.refTtl", ""],
  [HOOK, "small gaps pay the base fee", "if (gap < c.minGapBps) return (c.baseFee, false, gap);", ""],
  [HOOK, "gaps too large to trust pay the base fee", "if (gap > c.maxTrustedGapBps) return (c.baseFee, false, gap);", ""],
  [HOOK, "trades in the other direction pay the base fee", "if (!towardRef) return (c.baseFee, false, gap);", ""],
  [MATH, "the fee is capped", "return fee > maxFee ? maxFee : uint24(fee);", "return uint24(fee);"],
  [MATH, "the fee never drops below the base fee", "if (gapPips <= baseFee) return baseFee;", ""],
  [MATH, "an extreme price ratio is clamped", "if (r > MAX_SQRT_RATIO) r = MAX_SQRT_RATIO;", ""],
  // What the reactive contract listens to and sends
  [REACTIVE, "lead prices come only from the lead chain", "log_.chainId == leadChainId && ", ""],
  [REACTIVE, "lead prices come only from the lead PoolManager", "log_.contractAddress == leadPoolManager\n                    && ", ""],
  [REACTIVE, "lead prices come only from the lead pool", "log_.contractAddress == leadPoolManager\n                    && bytes32(log_.topic1) == leadPoolId", "log_.contractAddress == leadPoolManager"],
  [REACTIVE, "our pool's prices come only from its chain", "log_.chainId == guardedChainId && log_.contractAddress == guardedPoolManager", "log_.contractAddress == guardedPoolManager"],
  [REACTIVE, "our pool's prices come only from its PoolManager", "log_.chainId == guardedChainId && log_.contractAddress == guardedPoolManager", "log_.chainId == guardedChainId"],
  [REACTIVE, "our pool's prices come only from our pool", "log_.contractAddress == guardedPoolManager\n                    && bytes32(log_.topic1) == guardedPoolId", "log_.contractAddress == guardedPoolManager"],
  [REACTIVE, "confirmations come only from our hook", " && log_.contractAddress == hook", ""],
  [REACTIVE, "confirmations come only from our hook's chain", "log_.contractAddress == hook && log_.chainId == guardedChainId", "log_.contractAddress == hook"],
  [REACTIVE, "a drifted reference is corrected", "if (alive && drift >= resendDeltaBps) reason = REASON_DRIFT;\n        else if", "if"],
  [REACTIVE, "a fresh reference isn't sent again", "gap >= triggerGapBps && !fresh", "gap >= triggerGapBps"],
  [REACTIVE, "small gaps don't cost a callback", "gap >= triggerGapBps && !fresh", "!fresh"],
  [REACTIVE, "the first move is sent before our pool's price is known", "guarded == 0 ? type(uint16).max :", "guarded == 0 ? 0 :"],
  // The second version: FeeReflexHoldHook and FeeReflexHoldReactive
  [HOLD, "only the callback proxy can send a warning", "if (msg.sender != callbackProxy) revert NotCallbackProxy();\n        if (rvmId", "if (rvmId"],
  [HOLD, "only our reactive contract can send a warning", "if (rvmId != reactive || rvmId == address(0)) revert NotReactive();", ""],
  [HOLD, "only the PoolManager can call the hook", "if (msg.sender != address(poolManager)) revert NotPoolManager();", ""],
  [HOLD, "only the PoolManager can use the unlock callback", "unlockCallback(bytes calldata data) external onlyPoolManager", "unlockCallback(bytes calldata data) external"],
  [HOLD, "only the owner can set the reactive contract", "if (msg.sender != owner) revert NotOwner();\n        if (reactive != address(0))", "if (reactive != address(0))"],
  [HOLD, "the reactive contract can be set only once", "if (reactive != address(0)) revert ReactiveAlreadySet();", ""],
  [HOLD, "the reactive contract can't be the zero address", "if (reactive_ == address(0)) revert ZeroAddress();", ""],
  [HOLD, "only the callback proxy can collect payment", "if (msg.sender != callbackProxy) revert NotCallbackProxy();\n        _send", "_send"],
  [HOLD, "only the owner can withdraw", "if (msg.sender != owner) revert NotOwner();\n        _send", "_send"],
  [HOLD, "the held share can't be above 1%", "c.holdPips > 10_000", "false"],
  [HOLD, "the hold can't last longer than 60 s", "c.holdSeconds > 60", "false"],
  [HOLD, "the clock allowance can't be above 2 s", "clock.swapLagMs > 2000", "false"],
  [HOLD, "the pool must use a dynamic fee", "if (!key.fee.isDynamicFee()) revert MustUseDynamicFee();", ""],
  [HOLD, "native ETH pools are refused", "if (key.currency0.isAddressZero()) revert NativeCurrencyNotSupported();", ""],
  [HOLD, "an older price can't replace a newer one", "if (originBlock < r.originBlock) {", "if (false) {"],
  [HOLD, "a reference expires", " || block.timestamp > uint256(r.setAt) + refTtl", ""],
  [HOLD, "gaps too small or too large to trust pay the base fee", "if (gap < minGapBps || gap > maxTrustedGapBps) return (baseFee, false, gap);", ""],
  [HOLD, "trades in the other direction pay the base fee", "if (!towardRef) return (baseFee, false, gap);", ""],
  [HOLD, "a hold can't be settled early", "if (block.timestamp <= uint256(h.swappedAt) + holdSeconds) break;", ""],
  [HOLD, "a warning that lands too late doesn't count", "w.landedAt > uint256(h.swappedAt) + holdSeconds || ", ""],
  [HOLD, "a price made after the swap doesn't count", " || w.madeAtMs > madeBy", ""],
  [HOLD, "warnings that landed before the swap don't count", "uint256 i = h.firstWarning; i < end", "uint256 i = 0; i < end"],
  [HOLD, "a trade that paid the higher fee isn't charged again", "if (due <= h.feePaid) return 0;\n        uint256 skipped = due - h.feePaid;", "uint256 skipped = due - baseFee;"],
  [HOLD, "the late fee is never more than the held share", "skipped >= holdPips ? h.amount : ", ""],
  [HOLD, "a blocked recipient can't stop the others", "poolManager.mint(h.trader, currency.toId(), refund);", "revert TransferFailed();"],
  [HOLD, "settling doesn't pay LPs", "if (payLPs) _payLPs(id);", "_payLPs(id);"],
  [HOLD, "a failed settlement doesn't undo the warning", "try poolManager.unlock(abi.encode(id, SETTLE_PER_WARNING, true)) {} catch {}", "poolManager.unlock(abi.encode(id, SETTLE_PER_WARNING, true));"],
  [HOLD, "late fees wait while the pool has no liquidity", " || poolManager.getLiquidity(id) == 0", ""],
  [HOLD_REACTIVE, "only Reactive's system contract can call react()", "function react(LogRecord calldata log_) external onlySystem {", "function react(LogRecord calldata log_) external {"],
  [HOLD_REACTIVE, "a bot's own trade can't hide the move", "if (gapBefore > gap) gap = gapBefore;", ""],
  [HOLD_REACTIVE, "the price before recent trades is kept long enough", "if (block.timestamp < uint256(guardedBeforeAt) + holdSeconds) return;", ""],
  [HOLD_REACTIVE, "the price before recent trades is forgotten", "block.timestamp < uint256(guardedBeforeAt) + 2 * uint256(holdSeconds)", "true"],
  [HOLD_REACTIVE, "a fresh reference isn't sent again", "gap >= triggerGapBps && !fresh", "gap >= triggerGapBps"],
];

const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8").replaceAll("\r\n", "\n");
for (const [file, name, find] of GUARDS) {
  const n = read(ROOT, file).split(find).length - 1;
  if (n !== 1) throw new Error(`"${name}": expected the code once in ${file}, found it ${n} times`);
}

const dir = mkdtempSync(join(tmpdir(), "feereflex-mutation-"));
const lib = join(dir, "lib");
const forge = (...args: string[]) => {
  const r = spawnSync("forge", args, { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const test = () => forge("test", "--no-dynamic-test-linking", "--fuzz-seed", "0x1");

const rows: string[] = [];
let caught = 0;
try {
  for (const f of ["src", "test", "script", "foundry.toml", "remappings.txt"]) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  symlinkSync(join(ROOT, "lib"), lib, "junction");
  // The compiler only reads files inside the project unless told otherwise, and lib/ is a link to the real one.
  const allow = `[profile.default]
allow_paths = [${JSON.stringify(ROOT.replaceAll("\\", "/"))}]`;
  writeFileSync(join(dir, "foundry.toml"), read(dir, "foundry.toml").replace("[profile.default]", () => allow));

  const base = test();
  if (!base.ok) throw new Error("the tests must pass before any guard is broken:\n" + base.out.slice(-3000));
  console.log("unchanged contracts: all tests pass");

  for (const [i, [file, name, find, broken]] of GUARDS.entries()) {
    const original = read(ROOT, file);
    writeFileSync(join(dir, file), original.replace(find, () => broken));
    const r = test();
    writeFileSync(join(dir, file), original);
    // A failing test prints "[FAIL...] name(". Without one, the run failed for another reason, such as a compile error.
    const failed = [...new Set([...r.out.matchAll(/^\[FAIL.*\] (\w+)\(/gm)].map((m) => m[1]))];
    if (!r.ok && failed.length === 0) throw new Error(`"${name}" did not run:\n${r.out.slice(-3000)}`);
    if (failed.length) caught++;
    const verdict = failed.length ? "caught" : "**MISSED**";
    console.log(`${i + 1}/${GUARDS.length} ${verdict}: ${name}${failed.length ? ` (${failed[0]})` : ""}`);
    rows.push(`| ${i + 1} | \`${file.split("/").at(-1)}\` | ${name} | ${verdict} | ${failed.length ? `\`${failed[0]}\`` : ""} |`);
  }
} finally {
  // Remove only the link to the real lib/. The small copy of src/ and test/ stays in the system's temporary folder.
  try { unlinkSync(lib); } catch { /* it was never created */ }
}

const md = `# Do the tests notice a broken safety guard?

**${caught} of ${GUARDS.length} broken guards were caught.** Made by \`bench/mutation-test.ts\`.

For each guard, the script breaks it in a temporary copy of the contracts and runs every contract test. "Caught" means at
least one test fails. We chose the list by hand, so it covers the guards we know about, not every possible bug.

| # | Contract | Guard | Result | First test that failed |
|---|---|---|---|---|
${rows.join("\n")}
`;
writeFileSync(join(ROOT, "results", "MUTATION-TEST.md"), md);
console.log(`${caught}/${GUARDS.length} caught. Wrote results/MUTATION-TEST.md`);
