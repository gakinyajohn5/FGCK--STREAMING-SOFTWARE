/**
 * Headless test of the file picker, capture and NDI handlers (AI 2). No Electron, no NDI runtime:
 * the real handler code runs against mocks and a fake NDI binding.
 * Run: node tools/uitest/run-main-test.mjs   (also: npm run test:main once package.json has the line)
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { CH, type CaptureSource, type NdiFrame, type NdiOutputState, type NdiReply, type NdiSource, type NdiStatus, type PickedMedia, type Reply } from '../shared/ipc';
import {
  ArmedCapture,
  allowPermission,
  installCaptureAccess,
  isCaptureSourceId,
  isLocalPath,
  kindOfFile,
  type DesktopSourceLike,
  type OpenDialogOptionsLike,
  type SessionLike,
} from './capture';
import { registerMediaIpc } from './mediaIpc';
import { cachedLoader, convertFrame, loadNdiBinding, NDI_MISSING, NdiHub, NdiOutput, type NdiLib, type NdiLoad, type NdiSendFrameLike, type NdiVideoFrameLike } from './ndi';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(5);
  }
  return cond();
}

// ------------------------------------------------------------------------------------------ mocks

type Who = 'operator' | 'output' | 'stage';
interface FakeEvent {
  who: Who;
  id: number;
}
const WINDOW_ID: Record<Who, number> = { operator: 1, output: 2, stage: 3 };
const ev = (who: Who): FakeEvent => ({ who, id: WINDOW_ID[who] });

const handlers = new Map<string, (event: FakeEvent, ...args: unknown[]) => unknown>();
const ipcMain = { handle: (channel: string, fn: (event: any, ...args: any[]) => unknown) => void handlers.set(channel, fn) };
async function call<T = unknown>(channel: string, who: Who, ...args: unknown[]): Promise<T | { threw: string }> {
  const fn = handlers.get(channel);
  if (!fn) return { threw: 'no handler' };
  try {
    return (await fn(ev(who), ...args)) as T;
  } catch (error) {
    return { threw: error instanceof Error ? error.message : 'error' };
  }
}
const threw = (v: unknown): boolean => typeof v === 'object' && v !== null && 'threw' in v;

const thumb = (data: string) => ({ isEmpty: () => data === '', toDataURL: () => data });
let sourcesNow: DesktopSourceLike[] = [];
let getSourcesCalls = 0;
let getSourcesThrows = false;
let lastSourceOptions: any = null;
const desktopCapturer = {
  getSources: async (options: any): Promise<DesktopSourceLike[]> => {
    getSourcesCalls++;
    lastSourceOptions = options;
    if (getSourcesThrows) throw new Error('no permission');
    return sourcesNow;
  },
};

let dialogResult: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };
let dialogThrows = false;
let lastDialog: { parent: unknown; options: OpenDialogOptionsLike } | null = null;
const dialog = {
  showOpenDialog: (async (a: any, b?: any) => {
    lastDialog = b ? { parent: a, options: b } : { parent: null, options: a };
    if (dialogThrows) throw new Error('boom');
    return dialogResult;
  }) as any,
};

const logLines: string[] = [];
const log = (m: string) => void logLines.push(m);

// ------------------------------------------------------------------------------------------ fake NDI binding

interface FakeReceiverCtl {
  frames: Array<NdiVideoFrameLike | Error>;
  videoCalls: number;
  source: string;
}
const receivers: FakeReceiverCtl[] = [];
let sendersMade: Array<{ name: string; frames: NdiSendFrameLike[]; destroyed: boolean; failVideo: boolean; conns: number }> = [];
let ndiSourcesOnNetwork: Array<{ name: string; urlAddress?: string }> = [];
let findCalls = 0;
let receiveFails = false;

const BGRA = 0x41524742;
const BGRX = 0x58524742;
const fakeLib: NdiLib = {
  COLOR_FORMAT_BGRX_BGRA: 0,
  BANDWIDTH_HIGHEST: 100,
  FOURCC_BGRA: BGRA,
  FOURCC_BGRX: BGRX,
  FORMAT_TYPE_PROGRESSIVE: 1,
  async find() {
    findCalls++;
    return {
      wait: async () => true,
      sources: () => ndiSourcesOnNetwork,
      destroy: async () => undefined,
    };
  },
  async receive({ source }) {
    if (receiveFails) throw new Error('Connection refused');
    const ctl: FakeReceiverCtl = { frames: [], videoCalls: 0, source: source.name };
    receivers.push(ctl);
    return {
      video: async () => {
        ctl.videoCalls++;
        const next = ctl.frames.shift();
        if (next instanceof Error) throw next;
        if (next) return next;
        await sleep(4);
        throw new Error('Timed out waiting for a frame');
      },
    };
  },
  async send({ name }) {
    const s = { name, frames: [] as NdiSendFrameLike[], destroyed: false, failVideo: false, conns: 2 };
    sendersMade.push(s);
    return {
      video: async (frame) => {
        if (s.failVideo) throw new Error('send failed');
        s.frames.push(frame);
      },
      connections: () => s.conns,
      destroy: async () => void (s.destroyed = true),
    };
  },
};
let libAvailable = true;
const loader = (): NdiLoad => (libAvailable ? { ok: true, lib: fakeLib } : { ok: false, reason: NDI_MISSING, detail: 'test: not installed' });

/** A 4x2 picture: BGRA bytes, stride 20 (4 bytes of padding per row). */
function bgraFrame(w: number, h: number, fourCC = BGRA, stride = w * 4, fill?: [number, number, number, number]): NdiVideoFrameLike {
  const data = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * stride + x * 4;
      const [b, g, r, a] = fill ?? [x % 256, y % 256, 200, 128];
      data[i] = b;
      data[i + 1] = g;
      data[i + 2] = r;
      data[i + 3] = a;
    }
  return { xres: w, yres: h, lineStrideBytes: stride, fourCC, data };
}

// ------------------------------------------------------------------------------------------ build the system under test

const sent: Array<{ id: number; channel: string; payload: any }> = [];
let clock = 1_000;
const hub = new NdiHub({
  loader,
  send: (id, channel, payload) => void sent.push({ id, channel, payload }),
  log,
  ownName: () => 'Test Church Studio',
  now: () => clock,
  sleep: async () => {
    await sleep(2);
  },
});
const output = new NdiOutput(loader, 'Test Church Studio', log, 25);
const armed = new ArmedCapture(() => clock);
const OPERATOR_WINDOW = { title: 'operator-window' };
registerMediaIpc({
  ipcMain,
  dialog,
  desktopCapturer,
  operatorWindow: () => OPERATOR_WINDOW,
  ownSourceIds: () => ['window:111:0', 'window:222:0'],
  fromOperator: (e) => (e as FakeEvent).who === 'operator',
  fromOurWindow: (e) => (e as FakeEvent).who !== 'stage',
  windowId: (e) => (e as FakeEvent).id,
  armed,
  ndi: hub,
  ndiOutput: output,
  log,
});

async function main(): Promise<void> {
  // ---------------------------------------------------------------------------------------- pure helpers
  check(kindOfFile('C:\\a\\Photo.JPG') === 'image' && kindOfFile('/x/clip.mp4') === 'video' && kindOfFile('/x/s.mp3') === 'audio', 'kind comes from the extension (case-insensitive)');
  check(kindOfFile('/x/virus.exe') === null && kindOfFile('/x/noext') === null && kindOfFile('/x/page.html') === null, 'unknown extensions have no kind');
  check(isLocalPath('C:\\Users\\a\\b.png') && isLocalPath('D:/x/y.mp4') && isLocalPath('/home/a/b.png'), 'drive paths and absolute paths are local');
  check(!isLocalPath('\\\\server\\share\\a.png') && !isLocalPath('//server/share/a.png') && !isLocalPath('\\\\?\\UNC\\server\\share\\a.png') && !isLocalPath('relative/a.png') && !isLocalPath(''), 'network shares, device paths and relative paths are not local');
  check(isCaptureSourceId('screen:0:0') && isCaptureSourceId('window:1706892:0') && !isCaptureSourceId('window:abc') && !isCaptureSourceId('screen:0:0; rm') && !isCaptureSourceId(5), 'only real source ids pass');

  // ---------------------------------------------------------------------------------------- pickMedia
  const dir = mkdtempSync(join(tmpdir(), 'fgck-media-'));
  const mk = (name: string, bytes = 10) => {
    const p = join(dir, name);
    writeFileSync(p, Buffer.alloc(bytes, 1));
    return p;
  };
  const png = mk('Pic one.png', 123);
  const mp4 = mk('clip.mp4', 456);
  const mp3 = mk('song.mp3', 7);
  const exe = mk('run.exe');
  const folder = join(dir, 'folder.png');
  mkdirSync(folder);
  const ghost = join(dir, 'ghost.png');

  let r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'stage', 'image', false);
  check(threw(r), 'pickMedia: only the operator window may open the file window');
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'output', 'image', false);
  check(threw(r), 'pickMedia: output windows may not either');

  dialogResult = { canceled: true, filePaths: [] };
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'operator', 'image', true);
  check(!threw(r) && (r as Reply<PickedMedia[]>).ok === false, 'pickMedia: cancel gives { ok:false }');
  check(lastDialog?.parent === OPERATOR_WINDOW, 'pickMedia: the file window belongs to the operator window');

  dialogResult = { canceled: false, filePaths: [png, mp4, mp3, exe, folder, ghost, '\\\\server\\share\\net.png', '//host/share/net2.png', 'relative.png'] };
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'operator', 'any', true);
  const any = r as Reply<PickedMedia[]>;
  check(any.ok && any.value.length === 3, 'pickMedia any: keeps picture, video and sound only (exe, folder, missing file, shares, relative path dropped)');
  if (any.ok) {
    const [a, b, c] = any.value;
    check(a.kind === 'image' && a.name === 'Pic one.png' && a.sizeBytes === 123 && a.url === pathToFileURL(png).href && a.url.startsWith('file:///'), 'pickMedia: picture gets name, size and a file:// URL (spaces encoded)');
    check(b.kind === 'video' && b.url === pathToFileURL(mp4).href, 'pickMedia: video kind and URL');
    check(c.kind === 'audio', 'pickMedia: audio kind');
  }
  check(JSON.stringify(lastDialog?.options.properties) === JSON.stringify(['openFile', 'multiSelections']), 'pickMedia multiple=true allows several files');

  dialogResult = { canceled: false, filePaths: [png, mp4] };
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'operator', 'image', false);
  check(JSON.stringify(lastDialog?.options.properties) === JSON.stringify(['openFile']), 'pickMedia multiple=false: one file only');
  check((r as Reply<PickedMedia[]>).ok && ((r as { value: PickedMedia[] }).value.length === 1), 'pickMedia multiple=false returns just the first file even if more come back');
  check(lastDialog!.options.filters.length === 1 && lastDialog!.options.filters[0].extensions.includes('png') && !lastDialog!.options.filters[0].extensions.includes('mp4'), 'pickMedia image: the file window only shows pictures');

  dialogResult = { canceled: false, filePaths: [mp4] };
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'operator', 'image', true);
  check((r as Reply<PickedMedia[]>).ok === false, 'pickMedia image: a video that slipped through is refused (kind is checked again)');
  await call(CH.pickMedia, 'operator', 'rocket', 'yes');
  check(lastDialog!.options.filters[0].name === 'All supported files' && JSON.stringify(lastDialog!.options.properties) === JSON.stringify(['openFile']), 'pickMedia: unknown kind means any; "yes" is not true, so single file');
  dialogThrows = true;
  r = await call<Reply<PickedMedia[]>>(CH.pickMedia, 'operator', 'any', false);
  check(!threw(r) && (r as Reply<PickedMedia[]>).ok === false, 'pickMedia: a failing file window gives { ok:false }, not a crash');
  dialogThrows = false;

  // ---------------------------------------------------------------------------------------- capture sources
  sourcesNow = [
    { id: 'window:900:0', name: 'Zebra - Google Chrome', thumbnail: thumb('data:image/png;base64,AAA') },
    { id: 'screen:1:0', name: 'Screen 2', thumbnail: thumb('data:image/png;base64,BBB') },
    { id: 'window:111:0', name: 'Studio operator (own)', thumbnail: thumb('data:image/png;base64,CCC') },
    { id: 'window:901:0', name: '', thumbnail: thumb('data:image/png;base64,DDD') },
    { id: 'screen:0:0', name: 'Screen 1', thumbnail: thumb('') },
    { id: 'window:902:0', name: 'Alpha - Notepad', thumbnail: thumb('data:image/png;base64,EEE') },
    { id: 'evil:1', name: 'Not a source', thumbnail: thumb('x') },
  ];
  let c = await call<Reply<CaptureSource[]>>(CH.captureSources, 'output');
  check(threw(c), 'captureSources: operator only');
  c = await call<Reply<CaptureSource[]>>(CH.captureSources, 'operator');
  const list = c as Reply<CaptureSource[]>;
  check(lastSourceOptions.types.join() === 'screen,window' && lastSourceOptions.thumbnailSize.width === 320 && lastSourceOptions.thumbnailSize.height === 180, 'captureSources asks for screens and windows with 320x180 thumbnails');
  check(list.ok && list.value.map((s) => s.name).join('|') === 'Screen 1|Screen 2|Alpha - Notepad|Zebra - Google Chrome', 'captureSources: screens first, then windows A-Z; own window, nameless window and bad id left out; Chrome is offered');
  if (list.ok) {
    check(list.value[0].kind === 'display' && list.value[2].kind === 'window', 'captureSources: kind is display/window');
    check(list.value[0].thumbnail === '' && list.value[1].thumbnail.startsWith('data:image/png;base64,'), 'captureSources: thumbnails are data URLs (empty one becomes "")');
  }
  const before = getSourcesCalls;
  sourcesNow = [{ id: 'window:777:0', name: 'New window', thumbnail: thumb('data:image/png;base64,ZZZ') }];
  c = await call<Reply<CaptureSource[]>>(CH.captureSources, 'operator');
  check(getSourcesCalls === before + 1 && (c as { value: CaptureSource[] }).value.map((s) => s.name).join() === 'New window', 'captureSources: refreshed on every call, no cache');
  getSourcesThrows = true;
  c = await call<Reply<CaptureSource[]>>(CH.captureSources, 'operator');
  check(!threw(c) && (c as Reply<CaptureSource[]>).ok === false, 'captureSources: a failure gives { ok:false }');
  getSourcesThrows = false;

  // ---------------------------------------------------------------------------------------- capture access (no prompt)
  check(allowPermission('file:///app/output.html', 'media') && allowPermission('file:///app/output.html', 'display-capture'), 'permissions: our local pages may use camera and screen capture');
  check(!allowPermission('http://192.168.1.5:8787/stage', 'media') && !allowPermission('https://example.com/', 'display-capture') && !allowPermission('file:///x.html', 'geolocation') && !allowPermission('file:///x.html', 'notifications') && !allowPermission('', 'media'), 'permissions: web pages, the stage page and other permissions are refused');

  const reqHandlers: { request?: any; check?: any; display?: any } = {};
  const session: SessionLike = {
    setPermissionRequestHandler: (h) => void (reqHandlers.request = h),
    setPermissionCheckHandler: (h) => void (reqHandlers.check = h),
    setDisplayMediaRequestHandler: (h) => void (reqHandlers.display = h),
  };
  const windowOfFrame = new Map<string, number>([['file:///app/output.html', 2], ['file:///app/operator.html', 1]]);
  installCaptureAccess({
    session,
    capturer: { getSources: async (o) => ((await desktopCapturer.getSources(o)) as DesktopSourceLike[]) },
    armed,
    windowOfRequest: (rq) => windowOfFrame.get(rq.frame?.url ?? '') ?? null,
    log,
  });
  let granted: boolean | null = null;
  reqHandlers.request({ getURL: () => 'file:///app/output.html' }, 'display-capture', (g: boolean) => (granted = g));
  check(granted === true, 'permission request handler: display-capture from our page is granted without asking');
  granted = null;
  reqHandlers.request({ getURL: () => 'https://evil.example/' }, 'display-capture', (g: boolean) => (granted = g));
  check(granted === false, 'permission request handler: refused for a web page');
  check(reqHandlers.check({ getURL: () => 'file:///app/operator.html' }, 'media') === true && reqHandlers.check(null, 'media') === false, 'permission check handler follows the same rule');

  sourcesNow = [
    { id: 'window:42:0', name: 'Chrome', thumbnail: thumb('') },
    { id: 'screen:3:0', name: 'Screen 1', thumbnail: thumb('') },
    { id: 'screen:4:0', name: 'Screen 2', thumbnail: thumb('') },
  ];
  const ask = (url: string) =>
    new Promise<any>((resolve) => reqHandlers.display({ frame: { url } }, (streams: any) => resolve(streams)));
  let got = await ask('https://evil.example/page');
  check(Object.keys(got).length === 0, 'getDisplayMedia: refused for anything that is not our own page');
  got = await ask('file:///app/output.html');
  check(got.video?.id === 'screen:3:0', 'getDisplayMedia: no prompt; first screen when nothing is armed');
  check((await call<boolean>(CH.armCapture, 'output', 'window:42:0')) === true, 'armCapture: a valid id is accepted from an output window');
  got = await ask('file:///app/output.html');
  check(got.video?.id === 'window:42:0', 'getDisplayMedia: the armed window is the one captured');
  got = await ask('file:///app/output.html');
  check(got.video?.id === 'screen:3:0', 'getDisplayMedia: arming is used once');
  await call(CH.armCapture, 'operator', 'screen:4:0');
  got = await ask('file:///app/output.html');
  check(got.video?.id === 'screen:3:0', 'getDisplayMedia: windows do not take each other\'s armed source');
  got = await ask('file:///app/operator.html');
  check(got.video?.id === 'screen:4:0', 'getDisplayMedia: the operator gets its own armed source');
  await call(CH.armCapture, 'output', 'window:9999:0');
  got = await ask('file:///app/output.html');
  check(Object.keys(got).length === 0, 'getDisplayMedia: an armed window that has since closed gives an error, not a different picture');
  await call(CH.armCapture, 'output', 'screen:4:0');
  clock += 6_000;
  got = await ask('file:///app/output.html');
  check(got.video?.id === 'screen:3:0', 'armCapture expires after 5 seconds');
  check((await call<boolean>(CH.armCapture, 'output', '../../etc/passwd')) === false && (await call<boolean>(CH.armCapture, 'output', 12)) === false, 'armCapture: bad ids are refused');
  check(threw(await call(CH.armCapture, 'stage', 'screen:0:0')), 'armCapture: the stage window may not arm anything');
  getSourcesThrows = true;
  got = await ask('file:///app/output.html');
  check(Object.keys(got).length === 0, 'getDisplayMedia: a listing failure answers with an error');
  getSourcesThrows = false;

  // ---------------------------------------------------------------------------------------- NDI: runtime missing
  const realLoad = loadNdiBinding();
  check(!realLoad.ok && realLoad.reason === NDI_MISSING, 'NDI: with no binding installed the real loader answers "NDI needs the NDI runtime installed"');
  libAvailable = false;
  let ndiList = await call<NdiReply<NdiSource[]>>(CH.ndiSources, 'operator');
  check(!threw(ndiList) && (ndiList as { ok: boolean }).ok === false && (ndiList as { reason: string }).reason === NDI_MISSING, 'listNdiSources: { ok:false, reason:"NDI needs the NDI runtime installed" }');
  const w0 = await call<NdiReply<null>>(CH.ndiWatch, 'output', 'ANY (Thing)');
  check((w0 as { ok: boolean }).ok === false && (w0 as { reason: string }).reason === NDI_MISSING, 'ndiWatch without NDI: same plain reason');
  let st = (await call<NdiOutputState>(CH.setNdiOutput, 'operator', true)) as NdiOutputState;
  check(!threw(st) && (st as NdiOutputState).on === false && (st as NdiOutputState).available === false && (st as NdiOutputState).reason === NDI_MISSING, 'NDI output without NDI: stays off with the plain reason');
  output.push(new Uint8Array(1280 * 720 * 4), 1280, 720);
  check(true, 'NDI output: pushing a picture while off does nothing and does not throw');
  let loads = 0;
  let t = 0;
  const cached = cachedLoader(() => (++loads, { ok: false, reason: NDI_MISSING }), () => t);
  cached();
  cached();
  t += 11_000;
  cached();
  check(loads === 2, 'loader: a failed load is retried after 10 seconds, not on every click');
  libAvailable = true;

  // ---------------------------------------------------------------------------------------- NDI: finding
  ndiSourcesOnNetwork = [
    { name: 'PC-B (vMix - Output 1)', urlAddress: '10.0.0.2:5961' },
    { name: 'PC-A (OBS)', urlAddress: '10.0.0.1:5961' },
    { name: 'PC-A (OBS)', urlAddress: '10.0.0.1:5961' },
    { name: 'STUDIO (Test Church Studio)', urlAddress: '10.0.0.9:5961' },
    { name: '', urlAddress: '1.1.1.1:1' },
  ];
  check(threw(await call(CH.ndiSources, 'output')), 'listNdiSources: operator only');
  ndiList = await call<NdiReply<NdiSource[]>>(CH.ndiSources, 'operator');
  check((ndiList as { ok: boolean }).ok && (ndiList as { value: NdiSource[] }).value.map((s) => s.name).join('|') === 'PC-A (OBS)|PC-B (vMix - Output 1)', 'listNdiSources: sorted, no duplicates, no empty names, the studio\'s own NDI output is hidden');
  check(!JSON.stringify(ndiList).includes('10.0.0'), 'listNdiSources: addresses are not exposed to the window');

  // ---------------------------------------------------------------------------------------- NDI: watching
  check(threw(await call(CH.ndiWatch, 'stage', 'PC-A (OBS)')), 'ndiWatch: the stage window may not watch');
  let w = await call<NdiReply<null>>(CH.ndiWatch, 'output', '10.0.0.77:5961');
  check((w as { ok: boolean }).ok === false, 'ndiWatch: an address (or any name not seen on the network) is refused');
  check(receivers.length === 0, 'ndiWatch: nothing was connected for a refused name');
  w = await call<NdiReply<null>>(CH.ndiWatch, 'output', 42);
  check((w as { ok: boolean }).ok === false, 'ndiWatch: a non-text name is refused');

  const BIG: NdiVideoFrameLike = bgraFrame(1920, 1080, BGRA, 1920 * 4, [10, 20, 30, 200]);
  w = await call<NdiReply<null>>(CH.ndiWatch, 'output', 'PC-A (OBS)');
  check((w as { ok: boolean }).ok === true && receivers.length === 1 && receivers[0].source === 'PC-A (OBS)', 'ndiWatch: a listed source connects');
  const rcv = receivers[0];
  rcv.frames.push(BIG);
  check(await waitFor(() => sent.some((m) => m.channel === CH.ndiFrame)), 'ndi:frame arrives in the watching window');
  const first = sent.find((m) => m.channel === CH.ndiFrame)!;
  const fr = first.payload as NdiFrame;
  check(first.id === 2 && fr.name === 'PC-A (OBS)' && fr.width === 960 && fr.height === 540 && fr.data.length === 960 * 540 * 4 && fr.seq === 1, '1920x1080 arrives as 960x540 RGBA, with the right window, name and seq');
  check(fr.data[0] === 30 && fr.data[1] === 20 && fr.data[2] === 10 && fr.data[3] === 200, 'BGRA is turned into RGBA (R=30 G=20 B=10 A=200)');
  const statuses = sent.filter((m) => m.channel === CH.ndiStatus).map((m) => (m.payload as NdiStatus).state);
  check(statuses[0] === 'connecting' && statuses.includes('live'), 'ndi:status goes connecting -> live');

  // frame rate cap: 50 frames inside one "30 fps gap" are collapsed
  const countFrames = () => sent.filter((m) => m.channel === CH.ndiFrame).length;
  const n0 = countFrames();
  clock += 100;
  for (let i = 0; i < 50; i++) rcv.frames.push(bgraFrame(64, 36));
  await waitFor(() => rcv.frames.length === 0);
  await sleep(20);
  check(countFrames() - n0 === 1, 'frame rate cap: 50 frames within one gap send just one (old frames are dropped, not queued)');

  // second window shares the receiver
  w = await call<NdiReply<null>>(CH.ndiWatch, 'operator', 'PC-A (OBS)');
  check((w as { ok: boolean }).ok && receivers.length === 1, 'a second window watching the same source shares one receiver');
  clock += 100;
  const nBoth = countFrames();
  rcv.frames.push(bgraFrame(64, 36, BGRX, 64 * 4, [1, 2, 3, 0]));
  await waitFor(() => countFrames() >= nBoth + 2);
  const last2 = sent.filter((m) => m.channel === CH.ndiFrame).slice(-2);
  check(new Set(last2.map((m) => m.id)).size === 2 && (last2[0].payload as NdiFrame).data[3] === 255, 'both windows get the frame; BGRX frames are fully opaque');

  // a nonsense frame is ignored
  clock += 100;
  const nBad = countFrames();
  rcv.frames.push({ xres: 100, yres: 100, lineStrideBytes: 400, fourCC: BGRA, data: new Uint8Array(10) });
  await sleep(40);
  check(countFrames() === nBad, 'a frame whose buffer is too small is ignored (no crash, nothing sent)');

  // connection lost -> status lost -> reconnect
  const receiversBefore = receivers.length;
  rcv.frames.push(new Error('Connection lost'));
  check(await waitFor(() => sent.some((m) => m.channel === CH.ndiStatus && (m.payload as NdiStatus).state === 'lost')), 'a lost connection is reported as ndi:status "lost"');
  check(await waitFor(() => receivers.length === receiversBefore + 1), 'and the hub reconnects by itself');
  clock += 100;
  receivers[receivers.length - 1].frames.push(bgraFrame(64, 36));
  const nRe = countFrames();
  check(await waitFor(() => countFrames() > nRe), 'frames flow again after the reconnect');

  // unwatch / window closed
  await call(CH.ndiUnwatch, 'output', 'PC-A (OBS)');
  check(hub.watching().length === 1, 'unwatch of one window keeps the receiver for the other');
  hub.dropWindow(1);
  check(hub.watching().length === 0, 'a closed window drops its watches; the last one stops the receiver');
  const live = receivers[receivers.length - 1];
  await sleep(30);
  const callsAfterStop = live.videoCalls;
  await sleep(40);
  check(live.videoCalls === callsAfterStop, 'a stopped receiver is not polled any more');

  // limit on simultaneous sources
  ndiSourcesOnNetwork = Array.from({ length: 6 }, (_v, i) => ({ name: `S${i} (cam)`, urlAddress: `10.1.0.${i}:5961` }));
  await call(CH.ndiSources, 'operator');
  const results: boolean[] = [];
  for (let i = 0; i < 6; i++) results.push(((await call<NdiReply<null>>(CH.ndiWatch, 'output', `S${i} (cam)`)) as { ok: boolean }).ok);
  check(results.filter(Boolean).length === 4 && !results[5], 'at most 4 NDI sources are received at once');
  hub.dropWindow(2);

  // receiving error on connect
  receiveFails = true;
  ndiSourcesOnNetwork = [{ name: 'X (Down)', urlAddress: '10.2.0.1:5961' }];
  await call(CH.ndiSources, 'operator');
  const nStatus = sent.length;
  await call(CH.ndiWatch, 'output', 'X (Down)');
  check(await waitFor(() => sent.slice(nStatus).some((m) => m.channel === CH.ndiStatus && (m.payload as NdiStatus).state === 'lost')), 'a source that refuses the connection is reported as lost, the app keeps running');
  receiveFails = false;
  hub.dropWindow(2);

  // ---------------------------------------------------------------------------------------- convertFrame
  const padded = bgraFrame(4, 2, BGRA, 20, [9, 8, 7, 6]);
  const conv = convertFrame(padded, BGRX)!;
  check(conv.width === 4 && conv.height === 2 && conv.data.length === 32 && conv.data[28] === 7 && conv.data[29] === 8 && conv.data[30] === 9 && conv.data[31] === 6, 'convertFrame reads rows with padding (stride) correctly');
  check(convertFrame({ ...padded, xres: 0 }, BGRX) === null && convertFrame({ ...padded, lineStrideBytes: 8 }, BGRX) === null && convertFrame({ ...padded, xres: 100000 }, BGRX) === null, 'convertFrame refuses impossible sizes and strides');
  const wide = convertFrame(bgraFrame(3840, 4, BGRA, 3840 * 4), BGRX)!;
  check(wide.width === 1280 && wide.height === 1, '3840 wide is cut to 1280 wide (factor 3)');

  // ---------------------------------------------------------------------------------------- NDI output
  check(threw(await call(CH.getNdiOutput, 'output')) && threw(await call(CH.setNdiOutput, 'output', true)), 'NDI output: operator only');
  st = (await call<NdiOutputState>(CH.getNdiOutput, 'operator')) as NdiOutputState;
  check((st as NdiOutputState).available === true && (st as NdiOutputState).on === false && (st as NdiOutputState).name === 'Test Church Studio', 'NDI output starts off; the name comes from the church profile, not the code');
  st = (await call<NdiOutputState>(CH.setNdiOutput, 'operator', true)) as NdiOutputState;
  check((st as NdiOutputState).on === true && sendersMade.length === 1 && sendersMade[0].name === 'Test Church Studio', 'NDI output on: a sender with that name is created');
  check((st as NdiOutputState).connections === 2, 'NDI output reports connected programs');
  const bmp = Buffer.alloc(1280 * 720 * 4, 7);
  output.push(bmp, 1280, 720);
  await sleep(10);
  const f0 = sendersMade[0].frames[0];
  check(!!f0 && f0.xres === 1280 && f0.yres === 720 && f0.fourCC === BGRA && f0.lineStrideBytes === 5120 && f0.frameRateN === 25000 && f0.frameRateD === 1000 && f0.frameFormatType === 1, 'NDI output sends a 1280x720 BGRA progressive frame at 25 fps');
  output.push(new Uint8Array(100), 1280, 720);
  await sleep(5);
  check(sendersMade[0].frames.length === 1, 'a too-small picture is not sent');
  sendersMade[0].failVideo = true;
  for (let i = 0; i < 6; i++) {
    output.push(bmp, 1280, 720);
    await sleep(5);
  }
  st = output.state();
  check(st.on === false && !!st.reason && sendersMade[0].destroyed, 'NDI output switches itself off after repeated send errors, with a reason');
  st = (await call<NdiOutputState>(CH.setNdiOutput, 'operator', true)) as NdiOutputState;
  check(st.on === true && sendersMade.length === 2, 'it can be switched on again');
  st = (await call<NdiOutputState>(CH.setNdiOutput, 'operator', false)) as NdiOutputState;
  check(st.on === false && sendersMade[1].destroyed, 'NDI output off destroys the sender');
  st = (await call<NdiOutputState>(CH.setNdiOutput, 'operator', 'yes')) as NdiOutputState;
  check(st.on === false, 'only a real true switches NDI output on');

  await hub.dispose();
  await output.dispose();
  rmSync(dir, { recursive: true, force: true });
  check(!logLines.join('\n').match(/streamKey|stream key|rtmp/i), 'nothing about stream keys reached the log');
  console.log(fails ? `${fails} FAILED` : 'All main-process media checks passed.');
  process.exit(fails ? 1 : 0);
}

main().catch((error) => {
  console.log(`FAIL  test crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
