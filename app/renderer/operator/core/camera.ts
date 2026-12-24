/** Camera list for Settings. */
import { listCameras } from '../cameraSensor';
import { $, ctx, esc } from './ctx';
import { t } from './i18n';

export async function refreshCameras(): Promise<void> {
  const cams = await listCameras();
  const sel = $<HTMLSelectElement>('cameraDevice');
  sel.innerHTML = `<option value="">${esc(t('camera.off'))}</option>${cams.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}`;
  sel.value = ctx.info?.cameraDeviceId ?? '';
}

/** The camera is never watched or suggested. It is opened only as a source you add yourself. */
export function restartSensor(): void {}
