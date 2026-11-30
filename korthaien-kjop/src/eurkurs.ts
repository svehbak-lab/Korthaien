// Eurokursen til anslaget i den engelske kassen («≈ €45»). Hentes fra Norges
// Bank to ganger i døgnet og lagres i innstillingene; feiler det, brukes den
// sist lagrede. Bare til visning — det som trekkes, er alltid kroner.
import { hentSettings, settSetting } from "./db.js";

const URL = "https://data.norges-bank.no/api/data/EXR/B.EUR.NOK.SP?format=sdmx-json&lastNObservations=1";

export function lesKurs(data: any): number | null {
  const serier = data?.data?.dataSets?.[0]?.series;
  if (!serier) return null;
  for (const s of Object.values<any>(serier)) {
    const obs = Object.values<any>(s?.observations || {});
    const v = Number(obs[obs.length - 1]?.[0]);
    if (Number.isFinite(v) && v > 1 && v < 100) return v;
  }
  return null;
}

export async function oppdaterEurKurs(hent: typeof fetch = fetch): Promise<number | null> {
  try {
    const r = await hent(URL, { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    const kurs = lesKurs(await r.json());
    if (kurs) await settSetting("eur_nok" as any, kurs);
    return kurs;
  } catch {
    return null;
  }
}

export async function eurKurs(): Promise<number> {
  const s: any = await hentSettings();
  return Number(s.eur_nok) || 11.7;
}

let tidtaker: NodeJS.Timeout | null = null;
export function startEurKurs() {
  if (tidtaker) return;
  oppdaterEurKurs().catch(() => {});
  tidtaker = setInterval(() => oppdaterEurKurs().catch(() => {}), 12 * 3600_000);
  tidtaker.unref?.();
}
