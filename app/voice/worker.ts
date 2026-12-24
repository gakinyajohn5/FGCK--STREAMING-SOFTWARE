/** Web Worker entry: all detection work (parsing, verse matching) runs here, off the operator window's thread. */
import { DetectionHost } from './detect';
import type { FromDetector, ToDetector } from './types';

interface WorkerScope {
  postMessage(message: FromDetector): void;
  onmessage: ((e: MessageEvent<ToDetector>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const host = new DetectionHost((m: FromDetector) => scope.postMessage(m));
scope.onmessage = (e) => host.handle(e.data);
