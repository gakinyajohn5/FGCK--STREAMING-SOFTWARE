import assert from 'node:assert';
import { build } from 'esbuild';

const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};
const { StreamMeter, progressParser } = await load('host/streamMeter.ts');
const { judge } = await load('app/renderer/operator/docks/addons/healthModel.ts');

let now = 0;
const meter = new StreamMeter(() => now);
const feed = progressParser((s) => meter.add(s));
const block = (bytes, us, drop) => [`total_size=${bytes}`, `out_time_us=${us}`, `drop_frames=${drop}`, 'progress=continue'].forEach(feed);
assert.equal(meter.read().bitrateKbps, null);
block(0, 0, 0); now = 2000; block(500000, 2000000, 3);
assert.deepStrictEqual(meter.read(), { bitrateKbps: 2000, droppedFrames: 3, newDroppedFrames: 3, speed: 1 });
now = 8000; assert.equal(meter.read().speed, null); // stale
meter.reset(); assert.equal(meter.read().droppedFrames, null);
block('N/A', 1, 0); assert.equal(meter.read().bitrateKbps, null);

const light = (state, speed, newDrops) => judge({ state, speed, newDrops }).light;
assert.deepStrictEqual(
  [light('idle'), light('live'), light('live', 1, 0), light('live', 1, 2), light('live', 0.9, 0), light('live', 0.5, 0), light('live', 1, 40), light('backoff')],
  ['off', 'off', 'green', 'amber', 'amber', 'red', 'red', 'red'],
);
console.log('stream health tests passed');
