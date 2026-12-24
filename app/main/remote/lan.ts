/** Finds the address a phone on the church Wi-Fi can reach this computer on. No Electron needed. */
import { networkInterfaces, type NetworkInterfaceInfo } from 'os';

export interface LanAddress {
  name: string;
  address: string;
}

const VIRTUAL = /vethernet|vmware|virtualbox|vbox|docker|wsl|hyper-v|loopback|bluetooth|tailscale|zerotier|vpn|tap-|tun/i;
const WIFI = /wi-?fi|wlan|wireless|wlp|en0/i;
const WIRED = /ethernet|eth\d|enp|eno|en\d/i;

function isPrivateV4(a: string): boolean {
  const p = a.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

/** Private IPv4 addresses, best first: Wi-Fi, then wired, then anything else that is not virtual. */
export function pickLanAddresses(ifaces: Record<string, NetworkInterfaceInfo[] | undefined>): LanAddress[] {
  const found: Array<LanAddress & { rank: number }> = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const i of list ?? []) {
      const v4 = i.family === 'IPv4' || (i.family as unknown) === 4;
      if (!v4 || i.internal || !isPrivateV4(i.address)) continue;
      const rank = VIRTUAL.test(name) ? 3 : WIFI.test(name) ? 0 : WIRED.test(name) ? 1 : 2;
      found.push({ name, address: i.address, rank });
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map(({ name, address }) => ({ name, address }));
}

export function lanAddresses(): LanAddress[] {
  return pickLanAddresses(networkInterfaces());
}
