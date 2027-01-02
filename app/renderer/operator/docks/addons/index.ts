import { ctx, on } from '../../core/ctx';
import { liveSceneId } from '../scenes';
import { initOverlays } from '../overlays';
import { bannerDock } from './banner';
import { camerasDock, watchCameras } from './cameras';
import { emitDockEvent, makeWatcher } from './events';
import { healthDock } from './health';
import { layoutsDock } from './layouts';
import { markersDock } from './markers';
import { ndiCameraDock } from './ndiCamera';
import { preacherDock } from './preacher';
import { teamDock } from './team';
import { initClara } from './clara';
import { rulesDock } from './rules';
import { initAddonShell } from './shell';
import { tvGraphicsDock } from './tvGraphics';

export function initAddonDocks(): void {
  const watch = makeWatcher();
  const check = () => watch(liveSceneId(), ctx.studio.overlays.countdownEndMs, Date.now());
  on('tick', check);
  let last = 0; // the projector and stream windows both report the same video
  window.dockApi?.onVideoEnded(() => {
    if (Date.now() - last > 1500) emitDockEvent({ type: 'videoFinished' });
    last = Date.now();
  });
  const host = document.querySelector<HTMLElement>('.menubar-row');
  if (host) {
    initAddonShell([camerasDock, ndiCameraDock, teamDock, preacherDock, tvGraphicsDock, bannerDock, layoutsDock, markersDock, rulesDock, healthDock], host);
    initClara(host);
    watchCameras();
    initOverlays();
  }
}
