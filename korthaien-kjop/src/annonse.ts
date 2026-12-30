// Hvor en ordre kom fra. Butikken og innkjøpssiden leser gclid, fbclid og
// utm_* fra adressen kunden landet på og holder det i minnet mens hun
// handler — ingen cookie, ingenting lagret på enheten og ingenting sendt til
// Google eller Meta. Verdien lagres på ordren som en av KILDER.
export const KILDER = ["google", "facebook-annonse", "facebook"] as const;
export type Kilde = (typeof KILDER)[number];

export function renAnnonse(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return s || null;
}

// Eldre verdier og ukjente navn: alt som starter med «google» er Google Ads.
export function kildeFor(annonse: unknown): Kilde | null {
  const a = renAnnonse(annonse);
  if (!a) return null;
  if (a.startsWith("google")) return "google";
  if (a === "facebook-annonse") return "facebook-annonse";
  if (a.startsWith("facebook")) return "facebook";
  return null;
}

export type Kildetall = Record<Kilde, { ordrer: number; omsetning_ore: number }>;
export const tommeKilder = (): Kildetall =>
  Object.fromEntries(KILDER.map((k) => [k, { ordrer: 0, omsetning_ore: 0 }])) as Kildetall;
export function tellKilde(t: Kildetall, annonse: unknown, ore: number) {
  const k = kildeFor(annonse);
  if (!k) return;
  t[k].ordrer += 1;
  t[k].omsetning_ore += ore;
}
