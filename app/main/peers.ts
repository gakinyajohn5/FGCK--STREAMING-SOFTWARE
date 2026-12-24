import { ipcMain, type WebContents } from 'electron';
import type { IpcEvent, IpcPeer, PeerRole } from '../../host/ipcBridge';
import { CH } from '../shared/ipc';

type Listener = (message: unknown) => void;
const listeners = new Map<number, Set<Listener>>();
let wired = false;

function wire(): void {
  if (wired) return;
  wired = true;
  // Raw messages are never logged: stream:start can carry a key.
  ipcMain.on(CH.command, (event, message: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) return; // ignore sub-frames
    listeners.get(event.sender.id)?.forEach((l) => l(message));
  });
}

export interface PeerHooks {
  /**
   * Operator messages pass through here first. Return the message to forward (possibly
   * rewritten, e.g. to add the saved stream key) or null to drop it.
   */
  intercept?: (message: unknown, reply: (event: IpcEvent) => void) => unknown | null;
}

/** Wraps a window as an IpcPeer for the engine's IpcBridge. */
export function createPeer(role: PeerRole, contents: WebContents, hooks: PeerHooks = {}): IpcPeer {
  wire();
  const id = contents.id;
  const send = (event: IpcEvent): void => {
    if (!contents.isDestroyed()) contents.send(CH.event, event);
  };
  return {
    role,
    send,
    onMessage(listener) {
      const wrapped: Listener = (message) => {
        const next = hooks.intercept ? hooks.intercept(message, send) : message;
        if (next !== null) listener(next);
      };
      const set = listeners.get(id) ?? new Set<Listener>();
      set.add(wrapped);
      listeners.set(id, set);
      return () => {
        set.delete(wrapped);
        if (set.size === 0) listeners.delete(id);
      };
    },
  };
}
