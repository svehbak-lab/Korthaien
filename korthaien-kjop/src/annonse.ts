// Hvilken annonse en ordre kom fra. Butikken leser gclid/utm_* fra adressen
// kunden landet på og holder det i minnet mens hun handler — ingen cookie,
// ingenting lagret på enheten og ingenting sendt til Google. Her renses
// verdien før den lagres på ordren: «google» eller kampanjenavnet fra
// utm_campaign, bare små bokstaver, tall, - og _.
export function renAnnonse(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return s || null;
}
