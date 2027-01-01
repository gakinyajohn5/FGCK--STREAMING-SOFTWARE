// Run: npx esbuild app/renderer/operator/core/history.test.ts --bundle --platform=node | node
import assert from 'node:assert';
import { History } from './history';

let t = 0;
const h = new History<number>(3, 400, () => t);
const put = (v: number, gap = 1000) => { t += gap; h.record(v); };
put(0); put(1); put(2); put(3, 10); // 2 and 3 are one step
assert.strictEqual(h.undo(), 1);
assert.strictEqual(h.redo(), 3);
assert.strictEqual(h.undo(), 1);
put(9, 10); // a change straight after undo is its own step and clears redo
assert.strictEqual(h.canRedo, false);
assert.strictEqual(h.undo(), 1);
for (const v of [4, 5, 6, 7, 8]) put(v);
let steps = 0;
while (h.canUndo) { h.undo(); steps++; }
assert.strictEqual(steps, 3);
console.log('undo history checks passed');
