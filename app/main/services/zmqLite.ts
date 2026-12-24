/**
 * Minimal ZeroMQ "REQ" client (ZMTP 3.0, NULL security) over a local TCP socket.
 * It exists for one job: ffmpeg's `azmq` filter listens as a ZeroMQ REP socket, and we must send it
 * "volume@mix volume 0.5" while the feeder keeps running. No native module, no dependency.
 * Only ever connects to 127.0.0.1. Resolves with ffmpeg's reply text (e.g. "0 Success").
 */
import { connect, type Socket } from 'net';

const GREETING_LEN = 64;

function greeting(): Buffer {
  const g = Buffer.alloc(GREETING_LEN, 0);
  g[0] = 0xff;
  g[8] = 0x01;
  g[9] = 0x7f; // signature is bytes 0-9
  g[10] = 3; // version 3.0 (minor byte 11 stays 0)
  g.write('NULL', 12, 'ascii'); // mechanism: 20 bytes from offset 12, zero padded
  return g;
}

function frame(body: Buffer, opts: { more?: boolean; command?: boolean }): Buffer {
  let flags = 0;
  if (opts.more) flags |= 0x01;
  if (opts.command) flags |= 0x04;
  if (body.length > 255) {
    const head = Buffer.alloc(9);
    head[0] = flags | 0x02;
    head.writeBigUInt64BE(BigInt(body.length), 1);
    return Buffer.concat([head, body]);
  }
  return Buffer.concat([Buffer.from([flags, body.length]), body]);
}

function readyCommand(): Buffer {
  const name = Buffer.from('READY', 'ascii');
  const prop = Buffer.from('Socket-Type', 'ascii');
  const value = Buffer.from('REQ', 'ascii');
  const valueLen = Buffer.alloc(4);
  valueLen.writeUInt32BE(value.length);
  return frame(Buffer.concat([Buffer.from([name.length]), name, Buffer.from([prop.length]), prop, valueLen, value]), { command: true });
}

interface Parsed {
  flags: number;
  body: Buffer;
}

/** Takes complete frames off the front of `buf`. Returns the frames and the unread rest. */
function parseFrames(buf: Buffer): { frames: Parsed[]; rest: Buffer } {
  const frames: Parsed[] = [];
  let at = 0;
  while (buf.length - at >= 2) {
    const flags = buf[at];
    const long = (flags & 0x02) !== 0;
    const headLen = long ? 9 : 2;
    if (buf.length - at < headLen) break;
    const len = long ? Number(buf.readBigUInt64BE(at + 1)) : buf[at + 1];
    if (len > 65_536) throw new Error('zmq frame too large');
    if (buf.length - at < headLen + len) break;
    frames.push({ flags, body: buf.subarray(at + headLen, at + headLen + len) });
    at += headLen + len;
  }
  return { frames, rest: buf.subarray(at) };
}

/** Sends one request and waits for one reply. Rejects on any error or after `timeoutMs`. */
export function zmqRequest(port: number, text: string, timeoutMs = 1_500): Promise<string> {
  return new Promise((resolve, reject) => {
    let sock: Socket | null = null;
    let done = false;
    let stage: 'greeting' | 'ready' | 'reply' = 'greeting';
    let buf: Buffer = Buffer.alloc(0);
    const parts: Buffer[] = [];
    const finish = (error: Error | null, value?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        sock?.destroy();
      } catch {
        // Already closed.
      }
      if (error) reject(error);
      else resolve(value ?? '');
    };
    const timer = setTimeout(() => finish(new Error('zmq timeout')), timeoutMs);
    try {
      sock = connect({ host: '127.0.0.1', port });
    } catch (error) {
      finish(error instanceof Error ? error : new Error('zmq connect failed'));
      return;
    }
    sock.on('error', (error) => finish(error));
    sock.on('close', () => finish(new Error('zmq closed')));
    sock.on('connect', () => {
      sock?.write(greeting());
    });
    sock.on('data', (chunk: Buffer) => {
      try {
        buf = Buffer.concat([buf, chunk]);
        if (stage === 'greeting') {
          if (buf.length < GREETING_LEN) return;
          if (buf[0] !== 0xff) throw new Error('not a zmq peer');
          buf = buf.subarray(GREETING_LEN);
          sock?.write(readyCommand());
          stage = 'ready';
        }
        const parsed = parseFrames(buf);
        buf = parsed.rest;
        for (const f of parsed.frames) {
          if (stage === 'ready') {
            if ((f.flags & 0x04) === 0) throw new Error('unexpected zmq frame');
            // Peer is ready: send the request (empty delimiter frame, then the body).
            sock?.write(Buffer.concat([frame(Buffer.alloc(0), { more: true }), frame(Buffer.from(text, 'utf8'), {})]));
            stage = 'reply';
          } else if ((f.flags & 0x04) === 0) {
            parts.push(f.body);
            if ((f.flags & 0x01) === 0) {
              finish(null, Buffer.concat(parts.filter((p) => p.length > 0)).toString('utf8').trim());
              return;
            }
          }
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error('zmq error'));
      }
    });
  });
}
