export type Light = 'green' | 'amber' | 'red' | 'off';
export interface Health { light: Light; advice: string }
export interface HealthInput { state: string | undefined; speed?: number; newDrops?: number }

export function judge({ state, speed, newDrops }: HealthInput): Health {
  if (state === 'starting') return { light: 'amber', advice: 'Connecting: wait a few seconds.' };
  if (state === 'backoff') return { light: 'red', advice: 'Stream lost: check the internet while the app keeps trying.' };
  if (state !== 'live') return { light: 'off', advice: 'Not streaming.' };
  if (speed === undefined) return { light: 'off', advice: 'Waiting for numbers from the encoder.' };
  if (speed < 0.85 || (newDrops ?? 0) >= 30) return { light: 'red', advice: 'Viewers will see problems: stop other downloads and close other programs.' };
  if (speed < 0.95 || (newDrops ?? 0) > 0) return { light: 'amber', advice: 'Watch this: if it stays, check the internet and close unused programs.' };
  return { light: 'green', advice: 'Stream is healthy: nothing to do.' };
}
