'use strict';
const ITERATIONS = 10_000_000;
let state = 0x123456789abcdef0n;
for (let i = 0; i < ITERATIONS; i++) {
  state = BigInt.asUintN(64, state * 6364136223846793005n + BigInt(i) + 1442695040888963407n);
}
process.stdout.write(`${state}\n`);
