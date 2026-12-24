/**
 * IPC handlers for the file picker, screen/window capture and NDI (AI 2).
 *
 * index.ts passes the real Electron pieces; app/main/mediaIpc.test.ts passes mocks.
 * Who may call what:
 *  - operator window only: pickMedia, captureSources, ndiSources, getNdiOutput, setNdiOutput
 *  - operator, projector and stream windows (our own pages): armCapture, ndiWatch, ndiUnwatch
 *  - anything else (the stage window, a web page, a sub-frame) gets "Not allowed"
 */
import { CH, type CaptureSource, type NdiOutputState, type NdiReply, type NdiSource, type PickedMedia, type Reply } from '../shared/ipc';
import { listCaptureSources, pickMedia, type ArmedCapture, type DesktopCapturerLike, type DialogLike } from './capture';
import type { NdiHub, NdiOutput } from './ndi';

export interface IpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => unknown): void;
}

export interface MediaIpcDeps<Win> {
  ipcMain: IpcMainLike;
  dialog: DialogLike<Win>;
  desktopCapturer: DesktopCapturerLike;
  /** Parent of the file window (null if the operator window is gone). */
  operatorWindow(): Win | null;
  /** Capture ids of the studio's own windows: not offered for capture. */
  ownSourceIds(): string[];
  fromOperator(event: unknown): boolean;
  fromOurWindow(event: unknown): boolean;
  windowId(event: unknown): number;
  armed: ArmedCapture;
  ndi: NdiHub;
  ndiOutput: NdiOutput;
  log(message: string): void;
}

export function registerMediaIpc<Win>(deps: MediaIpcDeps<Win>): void {
  const operatorOnly = <A extends unknown[], R>(channel: string, fn: (event: unknown, ...args: A) => R | Promise<R>): void =>
    deps.ipcMain.handle(channel, (event, ...args) => {
      if (!deps.fromOperator(event)) throw new Error('Not allowed');
      return fn(event, ...(args as A));
    });
  const ourWindows = <A extends unknown[], R>(channel: string, fn: (event: unknown, ...args: A) => R | Promise<R>): void =>
    deps.ipcMain.handle(channel, (event, ...args) => {
      if (!deps.fromOurWindow(event)) throw new Error('Not allowed');
      return fn(event, ...(args as A));
    });

  operatorOnly(CH.pickMedia, (_e, kind: unknown, multiple: unknown): Promise<Reply<PickedMedia[]>> =>
    pickMedia(deps.dialog, deps.operatorWindow(), kind, multiple, deps.log),
  );
  operatorOnly(CH.captureSources, (): Promise<Reply<CaptureSource[]>> => listCaptureSources(deps.desktopCapturer, deps.ownSourceIds(), deps.log));
  ourWindows(CH.armCapture, (e, sourceId: unknown): boolean => deps.armed.arm(deps.windowId(e), sourceId));

  operatorOnly(CH.ndiSources, (): Promise<NdiReply<NdiSource[]>> => deps.ndi.listSources());
  ourWindows(CH.ndiWatch, (e, name: unknown): Promise<NdiReply<null>> => deps.ndi.watch(deps.windowId(e), name));
  ourWindows(CH.ndiUnwatch, (e, name: unknown): void => deps.ndi.unwatch(deps.windowId(e), name));
  operatorOnly(CH.getNdiOutput, (): NdiOutputState => deps.ndiOutput.state());
  operatorOnly(CH.setNdiOutput, (_e, on: unknown): Promise<NdiOutputState> => deps.ndiOutput.setOn(on === true));
}
