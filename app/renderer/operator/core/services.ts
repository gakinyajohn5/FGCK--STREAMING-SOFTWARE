/**
 * Access to window.servicesApi (Claude 4): profiles, plans, service log, backups.
 * Every reply is { ok:true, value } or { ok:false, error }. A failure shows one calm message and returns null;
 * it never throws, so the projector and stream are never affected. Nothing here ever handles the stream key.
 */
import type { BackupInfo, ItemSummary, Result, ServiceLogInfo, ServicesApi } from '../../../main/services/contract';
import { emit, note } from './ctx';
import { t } from './i18n';

export const servicesApi = (): ServicesApi | null => window.servicesApi ?? null;

/** Runs one call. Returns the value, or null after telling the operator what happened. */
export async function call<T>(run: (api: ServicesApi) => Promise<Result<T>>, quiet = false): Promise<T | null> {
  const api = servicesApi();
  if (!api) {
    if (!quiet) note(t('op.svc.unavailable'), 5000);
    return null;
  }
  try {
    const r = await run(api);
    if (r.ok) return r.value;
    if (!quiet) note(t('op.svc.failed', { error: r.error.slice(0, 160) }), 7000);
    return null;
  } catch {
    if (!quiet) note(t('op.svc.failed', { error: '…' }), 7000);
    return null;
  }
}

/** Lists kept in memory so that menus (which open instantly) always have something to show. */
export const lists: { profiles: ItemSummary[]; plans: ItemSummary[]; backups: BackupInfo[]; logs: ServiceLogInfo[] } = {
  profiles: [],
  plans: [],
  backups: [],
  logs: [],
};

export async function refreshLists(which: ('profiles' | 'plans' | 'backups' | 'logs')[] = ['profiles', 'plans', 'backups', 'logs']): Promise<void> {
  const jobs = which.map(async (w) => {
    switch (w) {
      case 'profiles': lists.profiles = (await call((a) => a.listProfiles(), true)) ?? lists.profiles; break;
      case 'plans': lists.plans = (await call((a) => a.listPlans(), true)) ?? lists.plans; break;
      case 'backups': lists.backups = (await call((a) => a.listBackups(), true)) ?? lists.backups; break;
      case 'logs': lists.logs = (await call((a) => a.listServiceLogs(), true)) ?? lists.logs; break;
    }
  });
  await Promise.all(jobs);
  emit('services');
}
