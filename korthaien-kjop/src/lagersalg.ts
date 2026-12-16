// Anslag: hva en forhandler ville gitt for hele lageret, etter hans egen
// modell. Bygget for et konkret bud (desember 2026): 70 % av Cardmarket-pris
// for kort over 25 €, 60 % for 2–25 €, bulkpris per kort under det. For eldre
// sett bruker han Cardmarket «low», som ligger under trendprisen.
//
// Scryfall gir én Cardmarket-pris per kort (omtrent trend, NM), ikke «low»
// og ikke per tilstand. Derfor to justeringer man kan skru på: en andel for
// eldre kort, og et påslag per tilstand. Det er et anslag, ikke budet.

import { db } from "./db.js";
import { butikklagerSql } from "./lager.js";

export type LagersalgModell = {
  over_eur: number; // grensen for høy sats
  under_eur: number; // under dette: bulk
  sats_hoy: number; // 0.70
  sats_mid: number; // 0.60
  bulk_eur: Record<string, number>; // per kort, etter rarity
  eldre_for_ar: number; // sett utgitt før dette året regnes som eldre
  low_andel: number; // «low» som andel av trendprisen for eldre kort
  tilstand: Record<string, number>; // andel av NM-pris per tilstand
  usd_til_eur: number; // reserve når Cardmarket-pris mangler
};

export const STANDARD_MODELL: LagersalgModell = {
  over_eur: 25,
  under_eur: 2,
  sats_hoy: 0.7,
  sats_mid: 0.6,
  bulk_eur: { common: 0.02, uncommon: 0.05, rare: 0.15, mythic: 0.3, special: 0.15, bonus: 0.15 },
  eldre_for_ar: 2010,
  low_andel: 0.85,
  tilstand: { NM: 1, EX: 0.85, VG: 0.7, G: 0.5 },
  usd_til_eur: 0.92,
};

type Gruppe = { kort: number; linjer: number; cm_eur: number; bud_eur: number };
const tomGruppe = (): Gruppe => ({ kort: 0, linjer: 0, cm_eur: 0, bud_eur: 0 });

export async function lagersalgAnslag(m: LagersalgModell) {
  const r = await db().execute(`
    SELECT l.card_id, l.finish, l.condition, l.antall,
           c.name, c.set_code, c.rarity, c.eur, c.eur_foil, c.usd, c.usd_foil,
           COALESCE(s.released_at, c.released_at) AS utgitt
      FROM (${butikklagerSql()}) l
      JOIN cards c ON c.id = l.card_id
      LEFT JOIN sets s ON s.code = c.set_code
     WHERE l.antall > 0`);

  const grupper = { hoy: tomGruppe(), mid: tomGruppe(), bulk: tomGruppe() };
  let utenCm = 0;
  let utenPris = 0;
  let eldreKort = 0;
  const dyreste: { navn: string; sett: string; finish: string; antall: number; cm_eur: number; bud_eur: number }[] = [];

  for (const x of r.rows as any[]) {
    const antall = Number(x.antall) || 0;
    if (antall <= 0) continue;
    const foil = x.finish === "foil";
    let pris = Number(foil ? x.eur_foil : x.eur) || 0;
    if (!pris) {
      const usd = Number(foil ? x.usd_foil : x.usd) || 0;
      if (usd) {
        pris = usd * m.usd_til_eur;
        utenCm += antall;
      } else {
        utenPris += antall;
      }
    }
    const eldre = !!x.utgitt && Number(String(x.utgitt).slice(0, 4)) < m.eldre_for_ar;
    if (eldre) {
      pris *= m.low_andel;
      eldreKort += antall;
    }
    pris *= m.tilstand[String(x.condition)] ?? 1;

    let gruppe: keyof typeof grupper;
    let budPerKort: number;
    if (pris > m.over_eur) {
      gruppe = "hoy";
      budPerKort = pris * m.sats_hoy;
    } else if (pris >= m.under_eur) {
      gruppe = "mid";
      budPerKort = pris * m.sats_mid;
    } else {
      gruppe = "bulk";
      budPerKort = m.bulk_eur[String(x.rarity || "common")] ?? m.bulk_eur.common ?? 0;
    }
    const g = grupper[gruppe];
    g.kort += antall;
    g.linjer += 1;
    g.cm_eur += pris * antall;
    g.bud_eur += budPerKort * antall;
    if (gruppe === "hoy") {
      dyreste.push({ navn: String(x.name), sett: String(x.set_code).toUpperCase(), finish: x.finish, antall, cm_eur: pris, bud_eur: budPerKort * antall });
    }
  }

  dyreste.sort((a, b) => b.cm_eur - a.cm_eur);
  const sum = Object.values(grupper).reduce(
    (s, g) => ({ kort: s.kort + g.kort, linjer: s.linjer + g.linjer, cm_eur: s.cm_eur + g.cm_eur, bud_eur: s.bud_eur + g.bud_eur }),
    tomGruppe()
  );
  return { grupper, sum, uten_cardmarket: utenCm, uten_pris: utenPris, eldre_kort: eldreKort, dyreste: dyreste.slice(0, 25) };
}
