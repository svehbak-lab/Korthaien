// CSV fra skanne- og samlingsapper (ManaBox, Dragon Shield, Delver Lens,
// Moxfield, Deckbox, Archidekt, TCGplayer m.fl.). Kolonnene heter litt
// forskjellig fra app til app; de kjennes igjen på navnet i overskriftsraden.
//
// Målet er sett og samlernummer — eller Scryfall-ID — for hver linje. Da
// treffer vi riktig utgave uten å gjette ut fra navnet, og kan matche tusenvis
// av linjer i noen få databaseoppslag.

import { tolkCondition } from "./bulk.js";
import type { Condition } from "./db.js";

export const MAX_CSV_LINJER = 5000;

export type CsvLinje = {
  qty: number;
  navn: string;
  sett: string | null; // kode eller navn, slik det sto
  nummer: string | null;
  scryfall: string | null;
  foil: boolean;
  cond: Condition | null;
  rå: string;
};

// Ett felt kan være i anførselstegn og inneholde skilletegn og linjeskift.
export function delCsv(tekst: string): string[][] {
  const t = tekst.replace(/^﻿/, "");
  const første = t.split(/\r?\n/, 1)[0] || "";
  const tell = (c: string) => første.split(c).length - 1;
  const skille = [",", ";", "\t"].sort((a, b) => tell(b) - tell(a))[0];
  const rader: string[][] = [];
  let rad: string[] = [];
  let felt = "";
  let iSitat = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (iSitat) {
      if (c === '"') {
        if (t[i + 1] === '"') { felt += '"'; i++; } else iSitat = false;
      } else felt += c;
    } else if (c === '"') iSitat = true;
    else if (c === skille) { rad.push(felt); felt = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      rad.push(felt); felt = "";
      if (rad.some((x) => x.trim())) rader.push(rad);
      rad = [];
    } else felt += c;
  }
  rad.push(felt);
  if (rad.some((x) => x.trim())) rader.push(rad);
  return rader;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Overskrift → felt. Første treff i lista vinner, så de mest presise navnene
// står først («set code» før «set»).
const KOLONNER: [keyof Omit<CsvLinje, "rå" | "foil" | "cond"> | "foil" | "cond" | "settnavn", string[]][] = [
  ["qty", ["quantity", "count", "qty", "antall", "amount", "copies", "havecount"]],
  ["navn", ["name", "cardname", "card", "navn", "productname", "simplename"]],
  ["scryfall", ["scryfallid", "scryfalluuid", "scryfall"]],
  ["sett", ["setcode", "editioncode", "expansioncode", "set", "sett"]],
  ["settnavn", ["setname", "edition", "expansion", "settnavn"]],
  ["nummer", ["collectornumber", "cardnumber", "number", "collectorno", "cn", "nr", "no"]],
  ["foil", ["foil", "printing", "finish", "isfoil", "foiling"]],
  ["cond", ["condition", "cond", "tilstand"]],
];

export function tolkCsv(tekst: string): { linjer: CsvLinje[]; kuttet: number; feil?: string } {
  const rader = delCsv(tekst);
  if (rader.length < 2) return { linjer: [], kuttet: 0, feil: "Fant ingen kortlinjer i filen." };
  const hode = rader[0].map(norm);
  const kol: Record<string, number> = {};
  for (const [felt, navn] of KOLONNER) {
    for (const n of navn) {
      const i = hode.indexOf(n);
      if (i >= 0 && !Object.values(kol).includes(i)) { kol[felt] = i; break; }
    }
  }
  if (kol.navn === undefined && kol.scryfall === undefined) {
    return { linjer: [], kuttet: 0, feil: "Fant ikke kolonnen med kortnavn i filen. Første rad må være overskrifter, som «Name» og «Quantity»." };
  }
  const data = rader.slice(1);
  const kuttet = Math.max(0, data.length - MAX_CSV_LINJER);
  const linjer: CsvLinje[] = [];
  for (const r of data.slice(0, MAX_CSV_LINJER)) {
    const f = (k: string) => (kol[k] !== undefined ? String(r[kol[k]] ?? "").trim() : "");
    const navn = f("navn");
    const scryfall = f("scryfall") || null;
    if (!navn && !scryfall) continue;
    const qty = Math.max(1, Math.min(999, parseInt(f("qty") || "1", 10) || 1));
    const foilTekst = f("foil").toLowerCase();
    const foil = /^(foil|etched|true|yes|ja|1|x|y|\*f\*)$/.test(foilTekst) || /\bfoil\b/.test(foilTekst) && !/non/.test(foilTekst);
    const sett = f("sett") || f("settnavn") || null;
    const nummer = f("nummer") || null;
    linjer.push({
      qty,
      navn,
      sett,
      nummer,
      scryfall,
      foil,
      // ManaBox skriver «near_mint», «lightly_played».
      cond: tolkCondition(f("cond").replace(/[_-]+/g, " ")),
      rå: `${qty} ${navn}${sett ? ` (${sett})` : ""}${nummer ? ` ${nummer}` : ""}${foil ? " foil" : ""}${f("cond") ? ` ${f("cond")}` : ""}`,
    });
  }
  return { linjer, kuttet };
}
