// ─────────────────────────────────────────────────────────────────────────────
// KORTREKKEFØLGEN
// ─────────────────────────────────────────────────────────────────────────────
// Rekkefølgen kunden skal legge bunken i: sett for sett, vanlige kort før
// foils, så raritet (mythic, rare, uncommon, common, resten), så kortnavn og
// til slutt tilstand (NM, EX, VG, G). Mottakskontrollen går rett gjennom
// lista når bunken ligger slik.
//
// Regelen bor her og ingen andre steder. Den finnes i to former:
//
//   KJØP_SORTERING  – til ORDER BY når linjene leses fra databasen
//                     (kvittering, e-post, admin, kundens side)
//   rekkefølgeNøkkel – en tekst som sorterer likt, til kurven i nettleseren
//                     og til sorteringen før en ordre lagres
//
// Begge sammenligner tekst tegn for tegn, slik SQLite gjør. Før sorterte
// kurven med norsk alfabetisk rekkefølge og databasen tegn for tegn, så
// «Kozilek's Return» og «Kozilek, Butcher of Truth» kom i ulik rekkefølge
// i kurven og på kvitteringen. test/rekkefolge.test.mjs holder de to formene
// like.
//
// Nettleseren regner ikke ut noe selv. Hvert tilbud har med seg nøkkelen,
// og kurven sorterer på den.

import { CONDITIONS } from "./db.js";

const RARITET = ["mythic", "rare", "uncommon", "common"];

export const raritetsRang = (r: unknown) => {
  const i = RARITET.indexOf(String(r || "").toLowerCase());
  return i === -1 ? RARITET.length : i;
};

const tilstandsRang = (c: unknown) => {
  const i = (CONDITIONS as readonly string[]).indexOf(String(c || ""));
  return i === -1 ? CONDITIONS.length : i;
};

// Salgsordrenes plukkliste bruker sett, raritet og navn uten foil-skillet.
export const SORTERING = `set_name,
  CASE lower(COALESCE(rarity, ''))
    WHEN 'mythic' THEN 0 WHEN 'rare' THEN 1
    WHEN 'uncommon' THEN 2 WHEN 'common' THEN 3 ELSE 4 END,
  card_name`;

export const KJØP_SORTERING = `set_name, (lower(COALESCE(finish, 'nonfoil')) <> 'nonfoil'), ${SORTERING},
  CASE condition WHEN 'NM' THEN 0 WHEN 'EX' THEN 1 WHEN 'VG' THEN 2 WHEN 'G' THEN 3 ELSE 4 END`;

// Skilletegnet sorterer foran alle tegn et navn kan inneholde. Da sammenlignes
// nøkkelen felt for felt, akkurat som ORDER BY: «Zendikar» før «Zendikar Rising».
const SKILLE = "\u0001";

export function rekkefølgeNøkkel(l: {
  set_name: unknown;
  finish: unknown;
  rarity: unknown;
  card_name: unknown;
  condition?: unknown;
}): string {
  const foil = String(l.finish || "nonfoil").toLowerCase() !== "nonfoil" ? "1" : "0";
  return [
    String(l.set_name ?? ""),
    foil + String(raritetsRang(l.rarity)),
    String(l.card_name ?? ""),
    l.condition === undefined ? "" : String(tilstandsRang(l.condition)),
  ].join(SKILLE);
}

// Tegn for tegn, ikke localeCompare: det er slik databasen sammenligner.
export const sammenlignNøkler = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
