import { utgaveNavn } from "./varianter.js";
import { sjekkKode, KodeFeil } from "./rabattkoder.js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import Stripe from "stripe";
import { tokenNavn } from "./salgspris.js";
import { harVipps, lagVippsBetaling, hentVippsBetaling, trekkVipps, refunderVipps, avbrytVipps } from "./vipps.js";
import { db, CONDITIONS, type Condition } from "./db.js";
import { hentSalgsOppsett, salgsprisØre, hentManuellSalg } from "./salgspris.js";
import { hentManuellePriser } from "./pricing.js";
import { hentFrakt } from "./frakt.js";
import { LAND, soneFor, vippsFor } from "./land.js";
import { normaliserEpost, saldo as kredittSaldo } from "./kreditt.js";
import { SORTERING } from "./orders.js";
import { butikklagerSql } from "./lager.js";
import { renAnnonse } from "./annonse.js";

const kroner = (ore: number) =>
  `${(ore / 100).toLocaleString("nb-NO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`;

// ─────────────────────────────────────────────────────────────────────────────
// SALG
// ─────────────────────────────────────────────────────────────────────────────
// Handlekurven bor i nettleseren. Serveren ser den først når kassen åpnes,
// og da regnes alt på nytt her: pris, beholdning, frakt og kreditt. Det
// klienten sender, er bare hvilke kort og hvor mange.
//
// Kortene holdes av når kassen åpnes, ikke når de legges i kurven: en kurv
// kan bli liggende i dagevis, en kasse fullføres eller forlates i løpet av
// minutter. Reservasjonen er selve ordren med status «apen» — beholdningen
// som kan selges, er lageret minus åpne ordrer som ikke er utløpt.
//
// Kreditten reserveres på samme måte og bokføres først når betalingen er
// bekreftet. Feiler betalingen, står saldoen urørt.

export const RESERVASJON_MIN = 15;
// Stripes minstebeløp i norske kroner. Et restbeløp under dette kan ikke
// betales med kort, så da tas det som er igjen av kreditten.
const STRIPE_MIN_ORE = 300;
const MAKS_PER_LINJE = 99;

export class SalgFeil extends Error {
  status: number;
  data: any;
  constructor(status: number, melding: string, data?: any) {
    super(melding);
    this.status = status;
    this.data = data;
  }
}

export type KurvLinje = { card_id: string; finish: "nonfoil" | "foil"; condition: Condition; antall: number };

export type PrisetLinje = KurvLinje & {
  enhet_ore: number;
  tilgjengelig: number;
  card_name: string;
  set_code: string;
  set_name: string;
  collector_number: string | null;
  rarity: string | null;
  image_uri: string | null;
  feil?: string;
};

const nå = () => new Date().toISOString();

// ── Stripe ──────────────────────────────────────────────────────────────────
let klient: Stripe | null = null;
export const harStripe = () => !!process.env.STRIPE_SECRET_KEY;
function stripe(): Stripe {
  if (!harStripe()) throw new SalgFeil(503, "Betaling er ikke satt opp ennå (STRIPE_SECRET_KEY mangler).");
  if (!klient) klient = new Stripe(process.env.STRIPE_SECRET_KEY!);
  return klient;
}
// Bare for testene: en falsk Stripe-klient.
export function _brukStripe(k: any) { klient = k; }
// Vipps hos Stripe er i lukket forhåndsvisning. Når kontoen har fått
// tilgang, slås den på med STRIPE_VIPPS=1. Forhåndsvisningen krever et
// eget versjonsflagg på kallene som tar Vipps.
// Vipps gjennom Stripe brukes bare når egen Vipps-avtale ikke er satt opp.
const vipps = () => process.env.STRIPE_VIPPS === "1" && !harVipps();
export const butikkUrl = () =>
  (process.env.SHOP_URL || process.env.ADMIN_URL || "https://admin.kortsalg.korthaien.no").replace(/\/$/, "");

// Kvitteringslenken etter betaling. En gjest har ingen innlogging, så siden
// åpnes med et signert merke på ordrenummeret i stedet for å slippe hvem som
// helst inn med bare nummeret.
function hemmelighet(): string {
  return process.env.SESSION_SECRET || ((globalThis as any).__kh_secret ??= randomBytes(32).toString("hex"));
}
export const kvitteringsmerke = (ordrenr: string) =>
  createHmac("sha256", hemmelighet()).update(`kvittering:${ordrenr}`).digest("hex").slice(0, 32);
export function riktigMerke(ordrenr: string, merke: string): boolean {
  const a = Buffer.from(kvitteringsmerke(ordrenr));
  const b = Buffer.from(String(merke || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── tilgjengelighet ─────────────────────────────────────────────────────────
// Lageret minus det som er holdt av i åpne kasser. Kassen som spør, kan
// utelates — den skal ikke konkurrere med seg selv.
//
// En åpen ordre holder kortene til den faktisk er lukket, ikke bare til
// kvarteret er ute: Stripe-siden kan fortsatt betales til vi har lukket den
// (se utløpGamle). Teller vi den som ledig før det, kan siste eksemplar
// selges to ganger.
// Lageret kassen selger fra: kortene, og sealed/komplette sett som linjer med
// card_id «p:<produkt-id>». Produktenes antall trekkes ned når ordren betales,
// så kolonnen er beholdningen etter salg — som kortenes bok.
// Et fraktalternativ der kunden henter selv («Henting på Løren»).
export const erHenting = (navn: unknown) => /\bhent/i.test(String(navn || ""));

export const erProdukt = (id: unknown) => /^p:\d+$/.test(String(id || ""));
const SALGSLAGER = () => `${butikklagerSql()}
  UNION ALL
  SELECT 'p:' || id, 'nonfoil', 'NM', antall, created_at FROM produkter WHERE aktiv = 1`;

export async function tilgjengeligFor(linjer: { card_id: string }[], utenOrdre?: number) {
  const ider = [...new Set(linjer.map((l) => l.card_id))];
  const kart = new Map<string, number>();
  if (!ider.length) return kart;
  const ph = ider.map(() => "?").join(",");
  const lager = await db().execute({
    sql: `SELECT card_id, finish, condition, SUM(antall) AS n FROM (${SALGSLAGER()})
           WHERE card_id IN (${ph}) GROUP BY card_id, finish, condition`,
    args: ider,
  });
  for (const x of lager.rows as any[]) kart.set(`${x.card_id}:${x.finish}:${x.condition}`, Number(x.n));
  const holdt = await db().execute({
    sql: `SELECT l.card_id, l.finish, l.condition, SUM(l.antall) AS n
            FROM salgsordre_linjer l JOIN salgsordrer o ON o.id = l.ordre_id
           WHERE o.status = 'apen' AND l.card_id IN (${ph})
             ${utenOrdre ? "AND o.id <> ?" : ""}
           GROUP BY l.card_id, l.finish, l.condition`,
    args: [...ider, ...(utenOrdre ? [utenOrdre] : [])],
  });
  for (const x of holdt.rows as any[]) {
    const k = `${x.card_id}:${x.finish}:${x.condition}`;
    kart.set(k, (kart.get(k) || 0) - Number(x.n));
  }
  return kart;
}

// Til plukklisten: hvor mange som står i hylla, og hvor mange som er ledige.
// Salg trekkes fra lageret når ordren betales, men kortene står i hylla til
// ordren er sendt. Hylla = lageret + solgt-men-ikke-sendt. Ledig = lageret
// minus det som holdes av i åpne kasser — det samme kassen regner med.
export async function lagerForPlukk(ider: string[]): Promise<Map<string, { hylle: number; ledig: number }>> {
  const unike = [...new Set(ider)];
  const ut = new Map<string, { hylle: number; ledig: number }>();
  if (!unike.length) return ut;
  const ledig = await tilgjengeligFor(unike.map((card_id) => ({ card_id })));
  const ph = unike.map(() => "?").join(",");
  const lager = await db().execute({
    sql: `SELECT card_id, finish, condition, SUM(antall) AS n FROM (${SALGSLAGER()})
           WHERE card_id IN (${ph}) GROUP BY card_id, finish, condition`,
    args: unike,
  });
  const usendt = await db().execute({
    sql: `SELECT l.card_id, l.finish, l.condition, SUM(l.antall) AS n
            FROM salgsordre_linjer l JOIN salgsordrer o ON o.id = l.ordre_id
           WHERE o.status IN ('betalt', 'pakket') AND l.card_id IN (${ph})
           GROUP BY l.card_id, l.finish, l.condition`,
    args: unike,
  });
  const hylle = new Map<string, number>();
  for (const x of lager.rows as any[]) hylle.set(`${x.card_id}:${x.finish}:${x.condition}`, Number(x.n));
  for (const x of usendt.rows as any[]) {
    const k = `${x.card_id}:${x.finish}:${x.condition}`;
    hylle.set(k, (hylle.get(k) || 0) + Math.abs(Number(x.n)));
  }
  for (const k of new Set([...hylle.keys(), ...ledig.keys()])) {
    ut.set(k, { hylle: hylle.get(k) || 0, ledig: Math.max(0, ledig.get(k) || 0) });
  }
  return ut;
}

function rensKurv(inn: any): KurvLinje[] {
  if (!Array.isArray(inn)) throw new SalgFeil(400, "Handlekurven er tom.");
  const samlet = new Map<string, KurvLinje>();
  for (const x of inn.slice(0, 500)) {
    const card_id = String(x?.card_id || "");
    const produkt = erProdukt(card_id);
    const finish = !produkt && x?.finish === "foil" ? "foil" : "nonfoil";
    const condition = (produkt ? "NM" : String(x?.condition || "NM").toUpperCase()) as Condition;
    const antall = Math.trunc(Number(x?.antall));
    if (!card_id || !CONDITIONS.includes(condition) || !(antall > 0)) continue;
    const k = `${card_id}:${finish}:${condition}`;
    const før = samlet.get(k);
    samlet.set(k, { card_id, finish, condition, antall: Math.min(MAKS_PER_LINJE, (før?.antall || 0) + antall) });
  }
  return [...samlet.values()];
}

// Pris og beholdning for kurven, slik kunden skal se den akkurat nå.
export async function prisKurv(inn: any, utenOrdre?: number): Promise<PrisetLinje[]> {
  const linjer = rensKurv(inn);
  if (!linjer.length) return [];
  const ider = [...new Set(linjer.map((l) => l.card_id))];
  const r = await db().execute({
    sql: `SELECT c.id, c.name, c.er_token, c.set_code, c.collector_number, c.rarity, c.usd, c.usd_foil, c.image_uri,
                 COALESCE(s.visningsnavn, s.name) AS set_name
            FROM cards c LEFT JOIN sets s ON s.code = c.set_code
           WHERE c.id IN (${ider.map(() => "?").join(",")}) AND c.er_serialized = 0`,
    args: ider,
  });
  const kort = new Map((r.rows as any[]).map((k) => [String(k.id), k]));
  // Sealed og komplette sett: én pris, ingen tilstand.
  const pider = ider.filter(erProdukt).map((x) => Number(x.slice(2)));
  if (pider.length) {
    // Via hentProdukter, så et komplett sett med automatisk pris koster det
    // samme i kurven og kassen som i butikken.
    const { hentProdukter } = await import("./produkter.js");
    for (const p of (await hentProdukter({ ider: pider, bareAktive: false })) as any[]) {
      if (!Number(p.aktiv)) continue;
      kort.set(`p:${p.id}`, {
        id: `p:${p.id}`, name: String(p.navn), set_code: String(p.set_code || ""),
        set_name: p.type === "komplettsett" ? "Komplette sett" : "Sealed",
        collector_number: null, rarity: null, image_uri: p.bilde_url ?? null,
        produkt: true, produkt_type: String(p.type), pris_ore: Number(p.pris_ore), foil: !!Number(p.foil),
      });
    }
  }
  const opp = await hentSalgsOppsett();
  const manuellSalg = await hentManuellSalg(ider);
  const manuellKjøp = await hentManuellePriser(ider);
  const ledig = await tilgjengeligFor(linjer, utenOrdre);

  const RARITET: Record<string, number> = { mythic: 0, rare: 1, uncommon: 2, common: 3 };
  // Samme rekkefølge som salgsordrene: sett, raritet, navn.
  const sortert = [...linjer].sort((a, b) => {
    const ka: any = kort.get(a.card_id), kb: any = kort.get(b.card_id);
    // Produktene til slutt, etter kortene.
    if (!!ka?.produkt !== !!kb?.produkt) return ka?.produkt ? 1 : -1;
    const sa = String(ka?.set_name || ka?.set_code || ""), sb = String(kb?.set_name || kb?.set_code || "");
    if (sa !== sb) return sa.localeCompare(sb, "nb");
    const ra = RARITET[String(ka?.rarity || "").toLowerCase()] ?? 4, rb = RARITET[String(kb?.rarity || "").toLowerCase()] ?? 4;
    if (ra !== rb) return ra - rb;
    return String(ka?.name || "").localeCompare(String(kb?.name || ""), "nb");
  });
  return sortert.map((l) => {
    const k: any = kort.get(l.card_id);
    const tilgjengelig = Math.max(0, ledig.get(`${l.card_id}:${l.finish}:${l.condition}`) || 0);
    if (!k) {
      return { ...l, enhet_ore: 0, tilgjengelig: 0, card_name: "Ukjent kort", set_code: "", set_name: "",
               collector_number: null, rarity: null, image_uri: null, feil: "Kortet finnes ikke lenger." };
    }
    const enhet = k.produkt ? Number(k.pris_ore) : salgsprisØre(
      k, l.finish, l.condition, opp,
      manuellSalg.get(`${l.card_id}:${l.finish}`) ?? null,
      manuellKjøp.get(`${l.card_id}:${l.finish}`) ?? null
    );
    const linje: PrisetLinje = {
      ...l,
      enhet_ore: enhet,
      tilgjengelig,
      card_name: tokenNavn(k.name, k.er_token),
      set_code: String(k.set_code),
      set_name: String(k.set_name || k.set_code),
      collector_number: k.collector_number ?? null,
      rarity: k.rarity ?? null,
      image_uri: k.image_uri ?? null,
      ...(k.produkt ? { produkt: true, produkt_type: k.produkt_type, foil: k.foil } : {}),
    };
    if (!enhet) linje.feil = "Kortet er ikke til salgs i denne tilstanden.";
    else if (tilgjengelig <= 0) linje.feil = "Utsolgt.";
    else if (tilgjengelig < l.antall) linje.feil = `Bare ${tilgjengelig} igjen.`;
    return linje;
  });
}

// ── kassen ──────────────────────────────────────────────────────────────────
export type KasseInn = {
  linjer: any;
  annonse?: string;
  sprak?: string;
  navn: string;
  email: string;
  telefon?: string;
  adresse: string;
  postnr: string;
  poststed: string;
  land?: string;
  frakt_id: number;
  bruk_kreditt?: boolean;
  rabattkode?: string;
  notat?: string;
  vilkar?: boolean;
  // «kort» går til Stripe, «vipps» til Korthaiens egen Vipps-avtale.
  betaling?: "kort" | "vipps";
};

// S-15000, S-15001 … Fortløpende fra nummerserien.
async function nyttOrdrenummer(): Promise<string> {
  const { nesteNummer } = await import("./db.js");
  return nesteNummer("salg");
}

// Kreditt som allerede er holdt av i åpne kasser for samme adresse — av
// samme grunn som kortene: til kassen faktisk er lukket.
const HOLDT_KREDITT = `SELECT COALESCE(SUM(kreditt_ore), 0) AS n FROM salgsordrer WHERE email = ? AND status = 'apen'`;
async function holdtKreditt(email: string): Promise<number> {
  const r = await db().execute({ sql: HOLDT_KREDITT, args: [email] });
  return Number(r.rows[0]?.n || 0);
}

export async function tilgjengeligKreditt(email: string): Promise<number> {
  const e = normaliserEpost(email);
  return Math.max(0, (await kredittSaldo(e)) - (await holdtKreditt(e)));
}

export async function åpneKasse(
  inn: KasseInn,
  kunde: { id: number; email: string; bekreftet?: boolean } | null
): Promise<{ ordrenr: string; url: string | null; betalt: boolean; merke: string }> {
  await utløpGamle();

  const t = (v: unknown, maks: number) => String(v ?? "").trim().slice(0, maks);
  const email = normaliserEpost(kunde?.email || inn.email);
  const navn = t(inn.navn, 120);
  const adresse = t(inn.adresse, 200);
  const postnr = t(inn.postnr, 12);
  const poststed = t(inn.poststed, 80);
  if (!navn) throw new SalgFeil(400, "Fyll inn navn.");
  // Pakken trenger fullt navn. Kassen har eget felt for fornavn og etternavn.
  if (navn.split(/\s+/).length < 2) throw new SalgFeil(400, "Skriv både fornavn og etternavn.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SalgFeil(400, "Fyll inn en gyldig e-postadresse.");
  if (!inn.vilkar) throw new SalgFeil(400, "Du må godta kjøpsvilkårene.");

  const land = (t(inn.land, 2) || "NO").toUpperCase();
  if (!LAND.includes(land)) throw new SalgFeil(400, "Vi sender dessverre ikke til dette landet.");
  const frakt = (await hentFrakt(true)).find((f) => f.id === Number(inn.frakt_id));
  if (!frakt) throw new SalgFeil(400, "Velg en fraktmåte.");
  if (!frakt.soner.includes(soneFor(land))) throw new SalgFeil(400, "Denne fraktmåten gjelder ikke for landet du har valgt.");
  if (inn.betaling === "vipps" && !vippsFor(land)) throw new SalgFeil(400, "Vipps kan bare brukes med norsk adresse. Velg kort.");
  // Sendes ut av Norge: eksport. Ingen norsk mva på frakt eller varer.
  const eksport = soneFor(land) !== "NO" ? 1 : 0;
  // Henter kunden selv, trengs ingen leveringsadresse.
  if (!erHenting(frakt.navn) && (!adresse || !postnr || !poststed)) {
    throw new SalgFeil(400, "Fyll inn adresse, postnummer og poststed.");
  }

  // Første prising, utenfor transaksjonen: for å kunne gi kunden en god
  // feilmelding med alle linjene som ikke går.
  const linjer = await prisKurv(inn.linjer);
  if (!linjer.length) throw new SalgFeil(400, "Handlekurven er tom.");
  const feil = linjer.filter((l) => l.feil);
  if (feil.length) throw new SalgFeil(409, "Noen kort i handlekurven er ikke tilgjengelige lenger.", { linjer });

  const varer = linjer.reduce((n, l) => n + l.enhet_ore * l.antall, 0);
  if (frakt.maks_ore !== null && varer > frakt.maks_ore) {
    throw new SalgFeil(400, "Ordren er for stor for denne fraktmåten. Velg en sporet sending.");
  }

  // Rabattkode, uten innlogging. Prosent trekkes fra kortene; et gavekort
  // betaler av totalen før kreditten.
  let kode: Awaited<ReturnType<typeof sjekkKode>> | null = null;
  if (String(inn.rabattkode || "").trim()) {
    try {
      kode = await sjekkKode(String(inn.rabattkode));
    } catch (e) {
      if (e instanceof KodeFeil) throw new SalgFeil(e.status === 404 ? 400 : 409, e.message);
      throw e;
    }
  }
  const rabatt = kode?.type === "prosent" ? Math.round((varer * kode.prosent) / 100) : 0;
  // Sealed er nye varer med ordinær mva (25 %). Kort og komplette sett følger
  // avansemetoden. Rabatten fordeles likt på alt.
  const sealed = linjer
    .filter((l: any) => l.produkt && l.produkt_type === "sealed")
    .reduce((n, l) => n + l.enhet_ore * l.antall, 0);
  const mvaVarer = varer ? Math.round(sealed * (1 - rabatt / varer)) : 0;
  const totalt = varer - rabatt + frakt.pris_ore;
  let gavekort = kode?.type === "saldo" ? Math.min(kode.tilgjengelig_ore, totalt) : 0;
  let kreditt = 0;
  // Kreditten følger e-postadressen. Før adressen er bekreftet, kan den ikke
  // brukes — ellers kunne hvem som helst registrere en annens adresse og
  // handle for kreditten deres.
  if (kunde?.bekreftet && inn.bruk_kreditt) kreditt = Math.min(await tilgjengeligKreditt(email), totalt - gavekort);
  let rest = totalt - gavekort - kreditt;
  if (rest > 0 && rest < STRIPE_MIN_ORE && kreditt + gavekort > 0) {
    // Et restbeløp Stripe ikke kan ta: bruk litt mindre kreditt (og om
    // nødvendig gavekort), så resten blir et beløp som kan betales.
    let mangler = STRIPE_MIN_ORE - rest;
    const fraKreditt = Math.min(kreditt, mangler);
    kreditt -= fraKreditt;
    mangler -= fraKreditt;
    const fraGavekort = Math.min(gavekort, mangler);
    gavekort -= fraGavekort;
    rest = totalt - gavekort - kreditt;
  }
  if (rest > 0 && rest < STRIPE_MIN_ORE) {
    throw new SalgFeil(400, "Beløpet som betales med kort eller Vipps må være minst 3 kr.");
  }

  const ordrenr = await nyttOrdrenummer();
  const opprettet = nå();
  const utløper = new Date(Date.now() + RESERVASJON_MIN * 60_000).toISOString();
  const antallKort = linjer.reduce((n, l) => n + l.antall, 0);

  // Reservasjonen skrives i én transaksjon som også sjekker beholdningen på
  // nytt. To kunder som trykker «Betal» på det siste eksemplaret samtidig,
  // kan ikke begge få det: den andre ser den førstes reservasjon.
  const tx = await db().transaction("write");
  let ordreId: number;
  try {
    // To spørringer for hele kurven, ikke to per linje: skrivelåsen holdes
    // mens dette pågår, og mot Turso er hver spørring en rundtur.
    const ider = [...new Set(linjer.map((l) => l.card_id))];
    const ph = ider.map(() => "?").join(",");
    const ledig = new Map<string, number>();
    const lager = await tx.execute({
      sql: `SELECT card_id, finish, condition, SUM(antall) AS n FROM (${SALGSLAGER()})
             WHERE card_id IN (${ph}) GROUP BY card_id, finish, condition`,
      args: ider,
    });
    for (const x of lager.rows as any[]) ledig.set(`${x.card_id}:${x.finish}:${x.condition}`, Number(x.n));
    const holdt = await tx.execute({
      sql: `SELECT l.card_id, l.finish, l.condition, SUM(l.antall) AS n
              FROM salgsordre_linjer l JOIN salgsordrer o ON o.id = l.ordre_id
             WHERE o.status = 'apen' AND l.card_id IN (${ph}) GROUP BY l.card_id, l.finish, l.condition`,
      args: ider,
    });
    for (const x of holdt.rows as any[]) {
      const k = `${x.card_id}:${x.finish}:${x.condition}`;
      ledig.set(k, (ledig.get(k) || 0) - Number(x.n));
    }
    for (const l of linjer) {
      if ((ledig.get(`${l.card_id}:${l.finish}:${l.condition}`) || 0) < l.antall) {
        // Den oppdaterte kurven hentes etter rollback, ikke her inne: en
        // lesing på en annen forbindelse mens skrivelåsen holdes, kan henge.
        throw new SalgFeil(409, `${l.card_name} ble akkurat tatt av en annen kunde.`, { oppdater: true });
      }
    }
    // Kreditten sjekkes på nytt her inne. Utenfor transaksjonen kunne to
    // kasser åpnet i samme øyeblikk begge sett den samme saldoen.
    if (kreditt > 0) {
      const saldo = await tx.execute({
        sql: "SELECT COALESCE(SUM(ore), 0) AS n FROM kreditt_bevegelser WHERE email = ?",
        args: [email],
      });
      const iBruk = await tx.execute({ sql: HOLDT_KREDITT, args: [email] });
      if (Number(saldo.rows[0]?.n || 0) - Number(iBruk.rows[0]?.n || 0) < kreditt) {
        throw new SalgFeil(409, "Kreditten din er i bruk i en annen kasse. Vent litt og prøv igjen.");
      }
    }
    // Koden sjekkes også på nytt: to kasser med samme gavekort eller den
    // siste plassen på en kampanjekode skal ikke begge få den.
    if (kode) {
      let nå2;
      try {
        nå2 = await sjekkKode(kode.kode, tx);
      } catch (e) {
        if (e instanceof KodeFeil) throw new SalgFeil(409, e.message);
        throw e;
      }
      if (nå2.type === "saldo" && nå2.tilgjengelig_ore < gavekort) {
        throw new SalgFeil(409, "Gavekortet er i bruk i en annen kasse. Vent litt og prøv igjen.");
      }
    }
    const o = await tx.execute({
      sql: `INSERT INTO salgsordrer
              (ordrenr, kunde_navn, email, kunde_id, telefon, adresse, postnr, poststed, land,
               frakt_id, frakt_navn, frakt_ore, varer_ore, kreditt_ore, stripe_ore,
               antall_kort, kunde_notat, status, utloper_at, created_at,
               rabattkode, rabatt_ore, gavekort_ore, mva_varer_ore, eksport, sprak, annonse)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'apen',?,?,?,?,?,?,?,?,?) RETURNING id`,
      args: [
        ordrenr, navn, email, kunde?.id ?? null, t(inn.telefon, 30) || null, adresse, postnr, poststed,
        land, frakt.id, frakt.navn, frakt.pris_ore, varer, kreditt, rest,
        antallKort, t(inn.notat, 1000) || null, utløper, opprettet,
        kode?.kode ?? null, rabatt, gavekort, mvaVarer, eksport, inn.sprak === "en" ? "en" : "no",
        renAnnonse(inn.annonse),
      ],
    });
    ordreId = Number(o.rows[0].id);
    for (const l of linjer) {
      await tx.execute({
        sql: `INSERT INTO salgsordre_linjer
                (ordre_id, card_id, finish, condition, antall, enhet_ore, card_name, set_code, set_name, collector_number, rarity,
                 produkt_id, mva)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [ordreId, l.card_id, l.finish, l.condition, l.antall, l.enhet_ore, l.card_name, l.set_code,
               l.set_name, l.collector_number, l.rarity,
               erProdukt(l.card_id) ? Number(l.card_id.slice(2)) : null,
               (l as any).produkt_type === "sealed" ? 1 : 0],
      });
    }
    await tx.commit();
  } catch (e: any) {
    await tx.rollback().catch(() => {});
    tx.close();
    if (e instanceof SalgFeil && e.data?.oppdater) e.data = { linjer: await prisKurv(inn.linjer) };
    throw e;
  }
  tx.close();

  const merke = kvitteringsmerke(ordrenr);
  // Dekker kreditten alt, finnes det ingenting å betale. Ordren er betalt.
  if (rest === 0) {
    await db().execute({ sql: "UPDATE salgsordrer SET betalingsmate = 'kreditt' WHERE id = ?", args: [ordreId] });
    await fullfør(ordreId, "kreditt");
    return { ordrenr, url: null, betalt: true, merke };
  }

  const tilbake = `${butikkUrl()}/?kasse=ok&ordre=${encodeURIComponent(ordrenr)}&m=${merke}`;
  const beskrivelse =
    `${antallKort} kort og ${frakt.navn.toLowerCase()}` +
    (kreditt + gavekort ? ` (${((kreditt + gavekort) / 100).toFixed(2).replace(".", ",")} kr betalt med kreditt/gavekort)` : "") +
    (rabatt ? `, rabatt ${(rabatt / 100).toFixed(2).replace(".", ",")} kr` : "");

  // Vipps med egen avtale. Kunden sendes til Vipps og kommer tilbake til
  // samme kvitteringslenke som fra Stripe; statusen hentes derfra.
  if (inn.betaling === "vipps" && harVipps()) {
    try {
      const v = await lagVippsBetaling({
        ordrenr, ore: rest, returUrl: tilbake, telefon: inn.telefon,
        beskrivelse: `Korthaien ordre ${ordrenr}: ${beskrivelse}`,
      });
      await db().execute({
        sql: "UPDATE salgsordrer SET betalingsmate = 'vipps', vipps_ref = ? WHERE id = ?",
        args: [v.reference, ordreId],
      });
      return { ordrenr, url: v.redirectUrl, betalt: false, merke };
    } catch (e: any) {
      await db().execute({ sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE id = ? AND status = 'apen'", args: [ordreId] });
      console.error("Vipps feilet:", e?.message);
      throw new SalgFeil(502, "Vipps-betalingen kunne ikke startes. Prøv igjen, eller betal med kort.");
    }
  }

  try {
    const avbrutt = `${butikkUrl()}/?kasse=avbrutt&ordre=${encodeURIComponent(ordrenr)}&m=${merke}`;
    const lagSesjon = (medVipps: boolean) => stripe().checkout.sessions.create(
      {
        mode: "payment",
        currency: "nok",
        customer_email: email,
        client_reference_id: ordrenr,
        metadata: { ordrenr },
        // Stripe-kontoen deles med andre prosjekter, så kontoens eget navn er
        // ikke nødvendigvis Korthaien. Suffikset legges etter kontoens
        // forkortede navn på kundens kontoutskrift: «PREFIKS* KORTHAIEN».
        payment_intent_data: {
          metadata: { ordrenr },
          description: `Korthaien ${ordrenr}`,
          statement_descriptor_suffix: "KORTHAIEN",
        },
        // Navnet og fargen øverst på betalingssiden. Uten dette viser Stripe
        // kontoens eget navn — kontoen deles med andre prosjekter, og kunden
        // skal ikke lure på om hun har havnet hos noen andre.
        branding_settings: {
          display_name: "Korthaien",
          button_color: "#0b3f38",
          border_style: "rounded",
        },
        // Låst til betalingsmåter som bekreftes med en gang. En metode som
        // bekreftes dager senere, ville holdt kortene av i dager.
        allowed_payment_method_types: (medVipps ? ["card", "vipps"] : ["card"]) as any,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "nok",
              unit_amount: rest,
              product_data: {
                name: `Korthaien ordre ${ordrenr}`,
                description: beskrivelse,
              },
            },
          },
        ],
        // Stripe tar ikke kortere levetid enn 30 minutter. Reservasjonen er
        // 15; sesjonen utløpes av oss når den går ut (se utløpGamle).
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        success_url: tilbake,
        cancel_url: avbrutt,
        locale: "nb",
      },
      medVipps ? { apiVersion: `${Stripe.API_VERSION}; vipps_preview=v1` as any } : undefined
    );
    // Vipps er i lukket prøveperiode hos Stripe. Er STRIPE_VIPPS satt før
    // kontoen har fått tilgang (eller tilgangen faller bort), avviser Stripe
    // hele sesjonen. Da betaler kunden med kort i stedet for å bli stående.
    let sesjon;
    try {
      sesjon = await lagSesjon(vipps());
    } catch (e: any) {
      if (!vipps()) throw e;
      console.warn(`Vipps avvist av Stripe, bruker bare kort: ${e?.message || e}`);
      sesjon = await lagSesjon(false);
    }
    await db().execute({ sql: "UPDATE salgsordrer SET stripe_session = ?, betalingsmate = 'kort' WHERE id = ?", args: [sesjon.id, ordreId] });
    return { ordrenr, url: sesjon.url, betalt: false, merke };
  } catch (e: any) {
    // Uten betalingsside er reservasjonen verdiløs. Frigi den med en gang.
    await db().execute({ sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE id = ? AND status = 'apen'", args: [ordreId] });
    if (e instanceof SalgFeil) throw e;
    console.error("Stripe feilet:", e?.message);
    throw new SalgFeil(502, "Betalingen kunne ikke startes. Prøv igjen om litt.");
  }
}

// ── betaling bekreftet ──────────────────────────────────────────────────────
// Kalles fra Stripes webhook, og direkte når kreditten dekker alt. Den kan
// komme flere ganger for samme ordre — Stripe sender på nytt hvis svaret
// uteblir — så alt skjer bare hvis ordren ennå ikke er betalt.
export async function fullfør(ordreId: number, kilde: string, betalingsId?: string | null): Promise<boolean> {
  const tid = nå();
  const r = await db().execute({ sql: "SELECT * FROM salgsordrer WHERE id = ?", args: [ordreId] });
  const o: any = r.rows[0];
  if (!o) return false;
  if (!["apen", "utlopt"].includes(String(o.status))) return false;
  const linjer = await db().execute({ sql: "SELECT * FROM salgsordre_linjer WHERE ordre_id = ?", args: [ordreId] });

  const tx = await db().transaction("write");
  try {
    // Statusen er låsen. Kommer samme betaling to ganger samtidig, er det
    // bare én av dem som endrer raden.
    //
    // Rapportene teller pengene som kom inn — det kunden betalte med kort
    // eller Vipps. Kreditten er oppgjør for kort kunden solgte deg, ikke nye
    // penger. Frakten (med mva) regnes betalt med penger først; resten av
    // pengebeløpet er kort (avansemetoden).
    const opp = await tx.execute({
      sql: `UPDATE salgsordrer SET status = 'betalt', betalt_at = ?, uten_mva_ore = stripe_ore - CASE WHEN eksport = 1 THEN 0 ELSE MIN(frakt_ore + mva_varer_ore, stripe_ore) END,
              med_mva_ore = CASE WHEN eksport = 1 THEN 0 ELSE MIN(frakt_ore + mva_varer_ore, stripe_ore) END,
              stripe_betaling = COALESCE(?, stripe_betaling),
              admin_notat = CASE WHEN status = 'utlopt' OR utloper_at < ?
                THEN trim(COALESCE(admin_notat, '') || ' Betalt etter at reservasjonen var utløpt — sjekk at kortene finnes.')
                ELSE admin_notat END
             WHERE id = ? AND status IN ('apen', 'utlopt')`,
      args: [tid, betalingsId ?? null, tid, ordreId],
    });
    if (!opp.rowsAffected) {
      await tx.rollback();
      return false;
    }
    for (const l of linjer.rows as any[]) {
      if (erProdukt(l.card_id)) {
        await tx.execute({
          sql: "UPDATE produkter SET antall = antall - ?, updated_at = ? WHERE id = ?",
          args: [Math.abs(Number(l.antall)), tid, Number(String(l.card_id).slice(2))],
        });
        continue;
      }
      await tx.execute({
        sql: `INSERT INTO lager_bevegelser (card_id, finish, condition, antall, grunn, order_id, notat, created_at)
              VALUES (?, ?, ?, ?, 'salg', NULL, ?, ?)`,
        args: [l.card_id, l.finish, l.condition, -Math.abs(Number(l.antall)), `Salg ${o.ordrenr}`, tid],
      });
    }
    if (Number(o.kreditt_ore) > 0) {
      // Kreditten ble holdt av da kassen ble åpnet, så den skal finnes. Gjør
      // den ikke det, er kortene likevel betalt for med resten — ordren
      // bokføres, men merkes så du ser det.
      const saldo = await tx.execute({
        sql: "SELECT COALESCE(SUM(ore), 0) AS n FROM kreditt_bevegelser WHERE email = ?",
        args: [o.email],
      });
      if (Number(saldo.rows[0]?.n || 0) < Number(o.kreditt_ore)) {
        await tx.execute({
          sql: `UPDATE salgsordrer SET admin_notat = trim(COALESCE(admin_notat, '') || ' Kreditten strakk ikke til — kundens saldo er negativ.') WHERE id = ?`,
          args: [ordreId],
        });
      }
      await tx.execute({
        sql: `INSERT INTO kreditt_bevegelser (email, ore, grunn, notat, order_no, created_at) VALUES (?, ?, 'kjop', ?, ?, ?)`,
        args: [o.email, -Number(o.kreditt_ore), `Brukt på ordre ${o.ordrenr}`, o.ordrenr, tid],
      });
    }
    if (Number(o.gavekort_ore) > 0 && o.rabattkode) {
      await tx.execute({
        sql: `INSERT INTO rabattkode_bevegelser (kode_id, ore, grunn, notat, ordrenr, created_at)
              SELECT id, ?, 'kjop', ?, ?, ? FROM rabattkoder WHERE kode = ?`,
        args: [-Number(o.gavekort_ore), `Brukt på ordre ${o.ordrenr}`, o.ordrenr, tid, o.rabattkode],
      });
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => {});
    throw e;
  } finally {
    tx.close();
  }
  console.log(`Salgsordre ${o.ordrenr} betalt (${kilde}).`);
  // E-posten sendes etter at alt er bokført. Feiler den, er ordren likevel
  // betalt og registrert — den skal ikke rulles tilbake for en e-post.
  try {
    const { sendSalgsbekreftelse } = await import("./epost.js");
    await sendSalgsbekreftelse(ordreId);
  } catch (e: any) {
    console.error("Ordrebekreftelsen feilet:", e?.message);
  }
  return true;
}

// ── utløp ───────────────────────────────────────────────────────────────────
// Kasser som er forlatt, frigis. Har kunden en Stripe-side åpen, lukkes den
// først: da kan hen ikke betale for kort som ikke lenger er holdt av. Viser
// det seg at hen rakk å betale, fullføres ordren i stedet.
let sistSjekket = 0;
export async function utløpGamle(tvungen = false): Promise<number> {
  if (!tvungen && Date.now() - sistSjekket < 20_000) return 0;
  sistSjekket = Date.now();
  const tid = nå();
  // Åpne Vipps-kasser sjekkes hver gang, ikke bare når de går ut: Vipps
  // sier ikke fra selv, og kunden kan ha lukket nettleseren etter å ha
  // godkjent.
  const r = await db().execute({
    sql: `SELECT id, ordrenr, stripe_session, vipps_ref, stripe_ore, utloper_at FROM salgsordrer
           WHERE status = 'apen' AND (utloper_at <= ? OR vipps_ref IS NOT NULL)`,
    args: [tid],
  });
  let n = 0;
  for (const o of r.rows as any[]) {
    const utløpt = String(o.utloper_at) <= tid;
    if (o.vipps_ref) {
      if (!harVipps()) continue;
      try {
        const st = await sjekkVipps(o);
        if (st !== "venter" || !utløpt) continue;
        // Gått ut uten svar: lukk betalingen hos Vipps først, så kunden ikke
        // kan godkjenne kort som ikke lenger er holdt av.
        await avbrytVipps(String(o.vipps_ref)).catch(() => {});
        if ((await sjekkVipps(o)) === "betalt") continue;
      } catch (e: any) {
        console.error(`Kunne ikke sjekke Vipps for ${o.ordrenr}:`, e?.message);
        continue;
      }
    } else if (!utløpt) {
      continue;
    } else if (o.stripe_session && harStripe()) {
      try {
        const s = await stripe().checkout.sessions.retrieve(String(o.stripe_session));
        if (s.status === "complete" && s.payment_status === "paid") {
          await fullfør(Number(o.id), "stripe (oppdaget ved utløp)", betalingsId(s));
          continue;
        }
        // Fullført, men ikke betalt ennå: en betaling som bekreftes senere.
        // Kortene holdes til Stripe sier ja eller nei.
        if (s.status === "complete") continue;
        if (s.status === "open") await stripe().checkout.sessions.expire(String(o.stripe_session));
      } catch (e: any) {
        // Lukker ikke Stripe sesjonen, lar vi ordren stå til neste runde.
        console.error(`Kunne ikke lukke Stripe-sesjonen for ${o.ordrenr}:`, e?.message);
        continue;
      }
    }
    const u = await db().execute({
      sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE id = ? AND status = 'apen'",
      args: [o.id],
    });
    n += u.rowsAffected;
  }
  return n;
}

// Kunden trykket «tilbake» på Stripe-siden. Kortene frigis med en gang i
// stedet for å vente ut kvarteret.
export async function avbrytKasse(ordrenr: string, merke: string): Promise<void> {
  if (!riktigMerke(ordrenr, merke)) throw new SalgFeil(403, "Ugyldig lenke.");
  const r = await db().execute({
    sql: "SELECT id, ordrenr, stripe_session, vipps_ref, stripe_ore FROM salgsordrer WHERE ordrenr = ? AND status = 'apen'",
    args: [ordrenr],
  });
  const o: any = r.rows[0];
  if (!o) return;
  if (o.vipps_ref && harVipps()) {
    try {
      if ((await sjekkVipps(o)) !== "venter") return;
      await avbrytVipps(String(o.vipps_ref)).catch(() => {});
      if ((await sjekkVipps(o)) === "betalt") return;
    } catch {
      return;
    }
  } else if (o.stripe_session && harStripe()) {
    try {
      const s = await stripe().checkout.sessions.retrieve(String(o.stripe_session));
      if (s.status === "complete") return; // betalt likevel; webhooken tar resten
      if (s.status === "open") await stripe().checkout.sessions.expire(String(o.stripe_session));
    } catch {
      return;
    }
  }
  await db().execute({ sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE id = ? AND status = 'apen'", args: [o.id] });
}

// ── Vipps-status ────────────────────────────────────────────────────────────
// Henter betalingen hos Vipps og gjør det statusen tilsier: godkjent →
// trekk beløpet og fullfør ordren; avbrutt eller utløpt → frigi kortene.
export async function sjekkVipps(o: { id: any; ordrenr: any; vipps_ref: any; stripe_ore: any }): Promise<"betalt" | "avbrutt" | "venter"> {
  const ref = String(o.vipps_ref);
  const b = await hentVippsBetaling(ref);
  const beløp = Number(o.stripe_ore);
  const trukket = Number(b.aggregate?.capturedAmount?.value || 0);
  if (b.state === "AUTHORIZED" || trukket > 0) {
    if (Number(b.amount?.value) !== beløp || String(b.amount?.currency).toUpperCase() !== "NOK") {
      console.error(`Vipps-beløpet for ${o.ordrenr} stemmer ikke: ${b.amount?.value} mot ${beløp}.`);
      await db().execute({
        sql: `UPDATE salgsordrer SET admin_notat = trim(COALESCE(admin_notat, '') || ' Vipps-beløpet stemmer ikke med ordren — sjekk i Vipps-portalen.') WHERE id = ? AND COALESCE(admin_notat, '') NOT LIKE '%Vipps-beløpet%'`,
        args: [o.id],
      });
      return "venter";
    }
    if (trukket < beløp) await trekkVipps(ref, beløp - trukket);
    await fullfør(Number(o.id), "vipps");
    return "betalt";
  }
  if (b.state === "ABORTED" || b.state === "EXPIRED" || b.state === "TERMINATED") {
    await db().execute({ sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE id = ? AND status = 'apen'", args: [o.id] });
    return "avbrutt";
  }
  return "venter";
}

// Kvitteringen spør om en åpen Vipps-ordre: sjekk hos Vipps med en gang,
// så kunden ikke venter på neste runde.
export async function oppdaterVippsOrdre(ordrenr: string): Promise<void> {
  if (!harVipps()) return;
  const r = await db().execute({
    sql: "SELECT id, ordrenr, vipps_ref, stripe_ore FROM salgsordrer WHERE ordrenr = ? AND status = 'apen' AND vipps_ref IS NOT NULL",
    args: [ordrenr],
  });
  const o: any = r.rows[0];
  if (!o) return;
  try {
    await sjekkVipps(o);
  } catch (e: any) {
    console.error(`Vipps-status for ${ordrenr} feilet:`, e?.message);
  }
}

// ── webhook ─────────────────────────────────────────────────────────────────
export async function stripeHendelse(råKropp: Buffer, signatur: string): Promise<void> {
  const hemmelig = process.env.STRIPE_WEBHOOK_SECRET;
  if (!hemmelig) throw new SalgFeil(503, "STRIPE_WEBHOOK_SECRET mangler.");
  let h: Stripe.Event;
  try {
    h = stripe().webhooks.constructEvent(råKropp, signatur, hemmelig);
  } catch {
    throw new SalgFeil(400, "Ugyldig signatur.");
  }
  if (
    h.type === "checkout.session.completed" ||
    h.type === "checkout.session.async_payment_succeeded"
  ) {
    const s = h.data.object as Stripe.Checkout.Session;
    if (s.payment_status !== "paid") return; // venter på en betaling som tar tid
    const o = await db().execute({ sql: "SELECT id, ordrenr, stripe_ore FROM salgsordrer WHERE stripe_session = ?", args: [s.id] });
    const rad: any = o.rows[0];
    if (!rad) return;
    // Beløpet settes av oss og er signert av Stripe, så dette skal aldri slå
    // til. Gjør det likevel, er det en feil hos oss — og da skal ordren ikke
    // gå gjennom på et beløp ingen har sett.
    if (s.amount_total !== Number(rad.stripe_ore) || String(s.currency).toLowerCase() !== "nok") {
      console.error(`Beløpet for ${rad.ordrenr} stemmer ikke: Stripe ${s.amount_total} ${s.currency}, ordre ${rad.stripe_ore}.`);
      await db().execute({
        sql: `UPDATE salgsordrer SET admin_notat = trim(COALESCE(admin_notat, '') || ' Betalt beløp stemmer ikke med ordren — sjekk i Stripe.') WHERE id = ?`,
        args: [rad.id],
      });
      return;
    }
    await fullfør(Number(rad.id), "stripe", betalingsId(s));
  } else if (h.type === "checkout.session.expired" || h.type === "checkout.session.async_payment_failed") {
    const s = h.data.object as Stripe.Checkout.Session;
    await db().execute({
      sql: "UPDATE salgsordrer SET status = 'utlopt' WHERE stripe_session = ? AND status = 'apen'",
      args: [s.id],
    });
  }
}

// Betalings-ID-en trengs for å refundere til kortet senere.
const betalingsId = (s: Stripe.Checkout.Session) =>
  typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;

// ── oppslag ─────────────────────────────────────────────────────────────────
export const STATUSER = ["apen", "betalt", "pakket", "sendt", "kansellert", "utlopt"] as const;

export async function hentOrdre(ordrenr: string): Promise<any | null> {
  const r = await db().execute({
    sql: `SELECT salgsordrer.*,
                 (SELECT COALESCE(SUM(refusjon_ore), 0) FROM salgsordre_justeringer j
                   WHERE j.ordre_id = salgsordrer.id AND j.varslet_at IS NULL) AS uvarslet_retting_ore
            FROM salgsordrer WHERE ordrenr = ?`,
    args: [ordrenr],
  });
  const o: any = r.rows[0];
  if (!o) return null;
  // Samme rekkefølge som kjøpsordrene: sett, raritet, navn. Lista følger
  // hyllene, så kortene kan plukkes i én runde.
  const l = await db().execute({
    sql: `SELECT salgsordre_linjer.*,
                 (SELECT variant FROM cards WHERE cards.id = salgsordre_linjer.card_id) AS variant,
                 (SELECT er_scroll FROM cards WHERE cards.id = salgsordre_linjer.card_id) AS er_scroll,
                 (SELECT er_display FROM cards WHERE cards.id = salgsordre_linjer.card_id) AS er_display
            FROM salgsordre_linjer WHERE ordre_id = ? ORDER BY (produkt_id IS NOT NULL), ${SORTERING}, collector_number, finish, condition`,
    args: [o.id],
  });
  let ventende: any = null;
  try { ventende = o.ventende_retting ? JSON.parse(String(o.ventende_retting)) : null; } catch {}
  return {
    ...o,
    ventende,
    linjer: l.rows.map((x: any) => (x.produkt_id != null ? { ...x, produkt: true, utgave: "" } : { ...x, utgave: utgaveNavn(x) })),
  };
}

// Det kunden får se. Ingen interne notater.
export function offentlig(o: any) {
  if (!o) return null;
  const { admin_notat, stripe_session, kunde_id, uvarslet_retting_ore, ventende_retting, ventende, ...resten } = o;
  return resten;
}

export async function kundensOrdrer(kunde: { id: number; email: string; bekreftet?: boolean }) {
  // Også ordrer lagt inn som gjest med samme adresse, før kontoen fantes —
  // men bare når adressen er bekreftet. Ellers kunne hvem som helst
  // registrere en annens adresse og lese navn, adresse og ordrene deres.
  const medEpost = !!kunde.bekreftet;
  const r = await db().execute({
    sql: `SELECT ordrenr, status, created_at, betalt_at, sendt_at, varer_ore, frakt_ore, kreditt_ore, stripe_ore, rabattkode, rabatt_ore, gavekort_ore,
                 antall_kort, frakt_navn, sporingsnr
            FROM salgsordrer
           WHERE (kunde_id = ? ${medEpost ? "OR email = ?" : ""}) AND status NOT IN ('apen', 'utlopt')
           ORDER BY created_at DESC LIMIT 200`,
    args: medEpost ? [kunde.id, normaliserEpost(kunde.email)] : [kunde.id],
  });
  return r.rows;
}

export async function tilhørerKunde(o: any, kunde: { id: number; email: string; bekreftet?: boolean }): Promise<boolean> {
  if (Number(o.kunde_id) === kunde.id) return true;
  return !!kunde.bekreftet && String(o.email) === normaliserEpost(kunde.email);
}

// ── admin ───────────────────────────────────────────────────────────────────
export async function adminOrdrer(status: string) {
  await utløpGamle();
  const grupper: Record<string, string[]> = {
    // «Ikke behandlet» er alt som er betalt og ikke sendt.
    pakkes: ["betalt", "pakket"],
    sendt: ["sendt"],
    kansellert: ["kansellert"],
    apen: ["apen", "utlopt"],
  };
  const st = grupper[status] || grupper.pakkes;
  const r = await db().execute({
    sql: `SELECT id, ordrenr, kunde_navn, email, status, created_at, betalt_at, pakket_at, sendt_at,
                 varer_ore, frakt_ore, kreditt_ore, stripe_ore, rabattkode, rabatt_ore, gavekort_ore, antall_kort, frakt_navn, sporingsnr, utloper_at,
                 (SELECT COUNT(*) FROM salgsordre_linjer l WHERE l.ordre_id = salgsordrer.id) AS linjer
            FROM salgsordrer WHERE status IN (${st.map(() => "?").join(",")})
           ORDER BY ${status === "pakkes" ? "betalt_at ASC" : "created_at DESC"} LIMIT 500`,
    args: st,
  });
  const tall = await db().execute(
    "SELECT status, COUNT(*) AS n FROM salgsordrer GROUP BY status"
  );
  const antall: Record<string, number> = {};
  for (const x of tall.rows as any[]) antall[String(x.status)] = Number(x.n);
  return { ordrer: r.rows, antall };
}

// En beskjed til kunden (fra admin) står øverst i e-posten. Den føres også i
// notatet på ordren, med dato, så det står igjen hva kunden fikk vite.
async function loggBeskjed(ordreId: number, hva: string, beskjed: string) {
  const dato = new Date().toLocaleDateString("nb-NO", { timeZone: "Europe/Oslo" });
  await db().execute({
    sql: `UPDATE salgsordrer SET admin_notat = substr(trim(COALESCE(admin_notat, '') || char(10) || ?), 1, 4000) WHERE id = ?`,
    args: [`Beskjed til kunden (${hva}, ${dato}): ${beskjed}`, ordreId],
  });
}
const renBeskjed = (b: unknown) => String(b ?? "").trim().slice(0, 2000);

// Rettelser kunden ikke har fått vite om ennå. De står øverst i neste
// e-post (sendt eller kansellert), og merkes da som varslet.
async function uvarsledeRettelser(ordreId: number) {
  const r = await db().execute({
    sql: `SELECT * FROM salgsordre_justeringer WHERE ordre_id = ? AND varslet_at IS NULL ORDER BY id`,
    args: [ordreId],
  });
  return r.rows.map((x: any) => {
    let linjer: any[] = [];
    try { linjer = JSON.parse(String(x.linjer_json || "[]")); } catch {}
    return {
      id: Number(x.id),
      linjer: linjer.length ? linjer : [{ tekst: String(x.beskrivelse) }],
      refusjon_ore: Number(x.refusjon_ore),
      til_kort_ore: Number(x.til_kort_ore),
      til_kreditt_ore: Number(x.til_kreditt_ore),
      til_gavekort_ore: Number(x.til_gavekort_ore),
    };
  });
}
async function merkVarslet(ider: number[]) {
  if (!ider.length) return;
  await db().execute({
    sql: `UPDATE salgsordre_justeringer SET varslet_at = ? WHERE id IN (${ider.map(() => "?").join(",")})`,
    args: [nå(), ...ider],
  });
}

export async function settStatus(
  ordrenr: string,
  inn: { status?: string; sporingsnr?: string; admin_notat?: string; beskjed?: string }
): Promise<any> {
  const o = await hentOrdre(ordrenr);
  if (!o) throw new SalgFeil(404, "Fant ikke ordren.");
  // En rettelse som venter, gjennomføres når ordren merkes som sendt: alle
  // linjene samlet, med én refusjon. Feiler refusjonen, merkes ordren ikke
  // som sendt, og rettelsen står fortsatt og venter.
  if (inn.status === "sendt" && o.status !== "sendt" && o.ventende) {
    await justerOrdre(ordrenr, o.ventende.linjer || [], {
      bekreft: true, grunn: o.ventende.grunn || "", fraktOre: o.ventende.frakt_ore ?? null,
    });
  }
  const felt: string[] = [];
  const args: any[] = [];
  if (inn.sporingsnr !== undefined) {
    felt.push("sporingsnr = ?");
    args.push(String(inn.sporingsnr).trim().slice(0, 80) || null);
  }
  if (inn.admin_notat !== undefined) {
    felt.push("admin_notat = ?");
    args.push(String(inn.admin_notat).trim().slice(0, 2000) || null);
  }
  let blirSendt = false;
  if (inn.status && inn.status !== o.status) {
    // Bare fram og tilbake mellom de tre stegene etter betaling. Kansellering
    // har sin egen vei, fordi den flytter penger og kort.
    const lov = ["betalt", "pakket", "sendt"];
    if (!lov.includes(inn.status) || !lov.includes(String(o.status))) {
      throw new SalgFeil(400, "Den statusendringen er ikke mulig her.");
    }
    felt.push("status = ?");
    args.push(inn.status);
    if (inn.status === "pakket") felt.push(`pakket_at = COALESCE(pakket_at, '${nå()}')`);
    if (inn.status === "sendt") {
      felt.push(`sendt_at = '${nå()}'`, `pakket_at = COALESCE(pakket_at, '${nå()}')`);
      blirSendt = true;
    }
    if (inn.status === "betalt") felt.push("pakket_at = NULL", "sendt_at = NULL");
  }
  if (felt.length) {
    await db().execute({ sql: `UPDATE salgsordrer SET ${felt.join(", ")} WHERE id = ?`, args: [...args, o.id] });
  }
  if (blirSendt) {
    try {
      const beskjed = renBeskjed(inn.beskjed);
      const rettelser = await uvarsledeRettelser(Number(o.id));
      const { varsleSendt } = await import("./epost.js");
      const u = await varsleSendt(o.id, beskjed, rettelser);
      if (u.sendt) await merkVarslet(rettelser.map((r) => r.id));
      if (beskjed) await loggBeskjed(Number(o.id), "sendt", beskjed);
    } catch (e: any) {
      console.error("Varselet om sending feilet:", e?.message);
    }
  }
  return hentOrdre(ordrenr);
}

// Kansellering etter betaling. Kortene går tilbake på lager, og pengene
// tilbake til kunden — på én av to måter:
//
//   kort     Det som ble betalt med kort eller Vipps, refunderes dit hos
//            Stripe. Det som ble betalt med kreditt, går tilbake som kreditt.
//            Dette er hovedregelen i angrerettloven: tilbake samme vei.
//   kreditt  Hele beløpet som kreditt. Bare når kunden har sagt ja til det.
//
// Refusjonen hos Stripe gjøres før noe endres her, med en fast
// idempotensnøkkel: feiler den, er ingenting endret; feiler det som kommer
// etter, gir et nytt forsøk den samme refusjonen og ikke en til.
export async function kanseller(
  ordrenr: string,
  grunn: string,
  måte: "kort" | "kreditt" = "kort",
  beskjedInn?: string
): Promise<any> {
  const beskjed = renBeskjed(beskjedInn);
  const o = await hentOrdre(ordrenr);
  if (!o) throw new SalgFeil(404, "Fant ikke ordren.");
  if (!["betalt", "pakket"].includes(String(o.status))) {
    throw new SalgFeil(400, o.status === "sendt" ? "Ordren er sendt. Bruk retur i stedet." : "Ordren kan ikke kanselleres.");
  }
  const tid = nå();
  const kortdel = Number(o.stripe_ore);
  const tilKort = måte === "kort" && kortdel > 0;
  const erVipps = o.betalingsmate === "vipps";
  let refusjonsId: string | null = null;
  if (tilKort && erVipps) {
    if (!o.vipps_ref) throw new SalgFeil(400, "Fant ikke Vipps-betalingen for denne ordren. Refunder i Vipps-portalen, eller velg kreditt.");
    try {
      await refunderVipps(String(o.vipps_ref), kortdel);
      refusjonsId = String(o.vipps_ref);
    } catch (e: any) {
      throw new SalgFeil(502, `Vipps avviste refusjonen: ${e?.message || "ukjent feil"}. Ingenting er endret.`);
    }
  } else if (tilKort) {
    if (!o.stripe_betaling) {
      throw new SalgFeil(400, "Fant ikke betalingen hos Stripe for denne ordren. Refunder i Stripe, eller velg kreditt.");
    }
    try {
      const r = await stripe().refunds.create(
        { payment_intent: String(o.stripe_betaling), amount: kortdel, metadata: { ordrenr } },
        { idempotencyKey: `refusjon-${ordrenr}` }
      );
      refusjonsId = r.id;
    } catch (e: any) {
      throw new SalgFeil(502, `Stripe avviste refusjonen: ${e?.message || "ukjent feil"}. Ingenting er endret.`);
    }
  }
  // Gavekortdelen går alltid tilbake til gavekortet. Resten følger valget:
  // kortdelen til kortet og kredittdelen til kreditt, eller alt som kreditt.
  const tilGavekort = o.rabattkode ? Number(o.gavekort_ore) || 0 : 0;
  const tilKreditt = tilKort ? Number(o.kreditt_ore) : Number(o.kreditt_ore) + kortdel;
  const notat =
    `Kansellert: ${String(grunn || "").trim() || "uten oppgitt grunn"}.` +
    (tilKort ? ` ${(kortdel / 100).toFixed(2)} kr refundert til ${erVipps ? "Vipps" : "kort"} (${refusjonsId}).` : "") +
    (tilKreditt > 0 ? ` ${(tilKreditt / 100).toFixed(2)} kr som kreditt.` : "") +
    (tilGavekort > 0 ? ` ${(tilGavekort / 100).toFixed(2)} kr tilbake på gavekortet ${o.rabattkode}.` : "");

  const tx = await db().transaction("write");
  try {
    const u = await tx.execute({
      sql: `UPDATE salgsordrer SET status = 'kansellert', kansellert_at = ?,
              admin_notat = trim(COALESCE(admin_notat, '') || ' ' || ?)
             WHERE id = ? AND status IN ('betalt', 'pakket')`,
      args: [tid, notat, o.id],
    });
    if (!u.rowsAffected) throw new SalgFeil(409, "Ordren ble endret i mellomtiden. Last inn på nytt.");
    for (const l of o.linjer as any[]) {
      if (erProdukt(l.card_id)) {
        await tx.execute({
          sql: "UPDATE produkter SET antall = antall + ?, updated_at = ? WHERE id = ?",
          args: [Math.abs(Number(l.antall)), tid, Number(String(l.card_id).slice(2))],
        });
        continue;
      }
      await tx.execute({
        sql: `INSERT INTO lager_bevegelser (card_id, finish, condition, antall, grunn, order_id, notat, created_at)
              VALUES (?, ?, ?, ?, 'reversert', NULL, ?, ?)`,
        args: [l.card_id, l.finish, l.condition, Math.abs(Number(l.antall)), `Kansellert ${o.ordrenr}`, tid],
      });
    }
    if (tilKreditt > 0) {
      await tx.execute({
        sql: `INSERT INTO kreditt_bevegelser (email, ore, grunn, notat, order_no, created_at) VALUES (?, ?, 'refusjon', ?, ?, ?)`,
        args: [o.email, tilKreditt, `Kansellert ordre ${o.ordrenr}`, o.ordrenr, tid],
      });
    }
    if (tilGavekort > 0) {
      await tx.execute({
        sql: `INSERT INTO rabattkode_bevegelser (kode_id, ore, grunn, notat, ordrenr, created_at)
              SELECT id, ?, 'refusjon', ?, ?, ? FROM rabattkoder WHERE kode = ?`,
        args: [tilGavekort, `Kansellert ordre ${o.ordrenr}`, o.ordrenr, tid, o.rabattkode],
      });
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => {});
    throw e;
  } finally {
    tx.close();
  }
  try {
    const rettelser = await uvarsledeRettelser(Number(o.id));
    const { sendKansellering } = await import("./epost.js");
    const u = await sendKansellering(Number(o.id), {
      rettelser,
      til_kort_ore: tilKort ? kortdel : 0,
      til_kreditt_ore: tilKreditt,
      til_gavekort_ore: tilGavekort,
      betalt_med: erVipps ? "Vipps" : "kort",
      beskjed,
    });
    if (u.sendt) await merkVarslet(rettelser.map((r) => r.id));
  } catch (e: any) {
    console.error("E-posten om kanselleringen feilet:", e?.message);
  }
  if (beskjed) await loggBeskjed(Number(o.id), "kansellert", beskjed);
  // Hele ordren er refundert; en rettelse som ventet, har ingenting å gjøre.
  await db().execute({ sql: "UPDATE salgsordrer SET ventende_retting = NULL WHERE id = ?", args: [o.id] });
  return hentOrdre(ordrenr);
}

// Rettelse som venter til ordren merkes som sendt. Ingenting refunderes og
// ingenting endres i ordren nå; bare planen lagres, så du kan rette flere
// linjer underveis i pakkingen og kunden får én refusjon og én e-post.
// Lagres hele planen på nytt hver gang. Ingen endrede linjer fjerner den.
export async function lagreVentendeRetting(
  ordrenr: string,
  endringer: { id: number; antall: number }[],
  valg: { tilbakePåLager?: boolean; grunn?: string; fraktOre?: number | null } = {}
): Promise<any> {
  const o = await hentOrdre(ordrenr);
  if (!o) throw new SalgFeil(404, "Fant ikke ordren.");
  if (!["betalt", "pakket"].includes(String(o.status))) {
    throw new SalgFeil(400, "Bare ordrer som ikke er sendt, kan få en rettelse som venter.");
  }
  const før = new Map((o.linjer as any[]).map((l) => [Number(l.id), Number(l.antall)]));
  const endret = (endringer || []).filter((e) => før.has(Number(e.id)) && Number(e.antall) !== før.get(Number(e.id)));
  const nyFrakt = valg.fraktOre == null ? null : Number(valg.fraktOre);
  const fraktEndret = nyFrakt != null && nyFrakt !== Number(o.frakt_ore || 0);
  if (!endret.length && !fraktEndret) {
    await db().execute({ sql: "UPDATE salgsordrer SET ventende_retting = NULL WHERE id = ?", args: [o.id] });
    return { forslag: null, ordre: await hentOrdre(ordrenr) };
  }
  // Samme kontroll og utregning som når rettelsen gjøres.
  const { forslag } = await justerOrdre(ordrenr, endret, { fraktOre: fraktEndret ? nyFrakt : null });
  const plan = {
    linjer: endret.map((e) => ({ id: Number(e.id), antall: Number(e.antall), tilbake: !!valg.tilbakePåLager })),
    frakt_ore: fraktEndret ? nyFrakt : null,
    grunn: String(valg.grunn || "").trim().slice(0, 300),
    refusjon_ore: forslag.refusjon_ore,
    tekst: [
      ...forslag.linjer.map((l: any) => `${l.card_name} ${l.fra} → ${l.til}`),
      ...(forslag.frakt ? [`frakt ${kroner(forslag.frakt.fra)} → ${kroner(forslag.frakt.til)}`] : []),
    ].join(", "),
    lagret_at: nå(),
  };
  await db().execute({
    sql: "UPDATE salgsordrer SET ventende_retting = ? WHERE id = ?",
    args: [JSON.stringify(plan), o.id],
  });
  return { forslag, ordre: await hentOrdre(ordrenr) };
}

// Rettelse etter betaling: færre av et kort enn ordren sa, fordi beholdningen
// var feil. Antallet settes ned (ned til 0 fjerner linjen), summen regnes på
// nytt, og mellomlegget går tilbake til kunden samme vei som det kom:
// kort/Vipps først, så kreditt, så gavekort.
//
// Frakten kan også settes ned eller fjernes (fraktOre), for eksempel når
// kunden har lagt inn to ordrer og betalt porto to ganger. Den kan rettes
// alene, uten at noen kortlinjer endres.
//
// Uten bekreft regnes det bare ut, så admin ser beløpet før noe skjer.
//
// Kortet går ikke tilbake på lager med mindre du ber om det: oftest rettes
// ordren fordi kortet ikke fantes, og da er lageret riktig som det er.
export async function justerOrdre(
  ordrenr: string,
  endringer: { id: number; antall: number; tilbake?: boolean }[],
  valg: { tilbakePåLager?: boolean; grunn?: string; bekreft?: boolean; beskjed?: string; fraktOre?: number | null } = {}
): Promise<any> {
  const o = await hentOrdre(ordrenr);
  if (!o) throw new SalgFeil(404, "Fant ikke ordren.");
  if (!["betalt", "pakket", "sendt"].includes(String(o.status))) {
    throw new SalgFeil(400, "Bare betalte ordrer kan rettes.");
  }
  const fraktFør = Number(o.frakt_ore) || 0;
  let fraktEtter = fraktFør;
  if (valg.fraktOre != null) {
    const f = Number(valg.fraktOre);
    if (!Number.isInteger(f) || f < 0) throw new SalgFeil(400, "Frakten må være et beløp, null eller mer.");
    if (f > fraktFør) throw new SalgFeil(400, `Frakten kan bare settes ned. Kunden har betalt ${kroner(fraktFør)}.`);
    fraktEtter = f;
  }
  const fraktEndret = fraktEtter !== fraktFør;
  const ny = new Map<number, number>();
  const tilLager = new Map<number, boolean>();
  for (const e of endringer || []) {
    if (typeof e?.tilbake === "boolean") tilLager.set(Number(e.id), e.tilbake);
    const n = Number(e?.antall);
    if (!Number.isInteger(n) || n < 0) throw new SalgFeil(400, "Antallet må være et helt tall, null eller mer.");
    ny.set(Number(e.id), n);
  }
  const linjer = (o.linjer as any[]).map((l) => {
    const gammel = Number(l.antall);
    const nytt = ny.has(Number(l.id)) ? ny.get(Number(l.id))! : gammel;
    if (nytt > gammel) throw new SalgFeil(400, `${l.card_name}: antallet kan bare settes ned. Kunden har betalt for ${gammel}.`);
    return { ...l, gammel, nytt };
  });
  const endret = linjer.filter((l) => l.nytt !== l.gammel);
  if (!endret.length && !fraktEndret) throw new SalgFeil(400, "Ingenting er endret.");
  const kortIgjen = linjer.reduce((n, l) => n + l.nytt, 0);
  if (!kortIgjen) throw new SalgFeil(400, "Da er det ingenting igjen i ordren. Kanseller den i stedet.");

  const gammelVarer = Number(o.varer_ore) || 0;
  const gammelRabatt = Number(o.rabatt_ore) || 0;
  const nyVarer = linjer.reduce((n, l) => n + Number(l.enhet_ore) * l.nytt, 0);
  // Prosentrabatten følger varene: samme andel av det som er igjen.
  const nyRabatt = gammelVarer ? Math.round((nyVarer * gammelRabatt) / gammelVarer) : 0;
  const nySealed = linjer.filter((l) => Number(l.mva) === 1).reduce((n, l) => n + Number(l.enhet_ore) * l.nytt, 0);
  const nyMvaVarer = nyVarer ? Math.round(nySealed * (1 - nyRabatt / nyVarer)) : 0;
  const refusjon = gammelVarer - gammelRabatt - (nyVarer - nyRabatt) + (fraktFør - fraktEtter);

  const stripeFør = Number(o.stripe_ore) || 0;
  const kredittFør = Number(o.kreditt_ore) || 0;
  const gavekortFør = o.rabattkode ? Number(o.gavekort_ore) || 0 : 0;
  let rest = refusjon;
  const tilKort = Math.min(rest, stripeFør);
  rest -= tilKort;
  const tilKreditt = Math.min(rest, kredittFør);
  rest -= tilKreditt;
  const tilGavekort = Math.min(rest, gavekortFør);
  rest -= tilGavekort;
  if (rest > 0) throw new SalgFeil(400, "Beløpet som skal tilbake, er større enn det som er betalt. Ta kontakt med utvikler.");

  // Pengedelen i rapporten, regnet på samme måte som ved betaling: frakt og
  // sealed regnes betalt med penger først.
  const delt = (penger: number, frakt: number, mvaVarer: number) => {
    const med = Number(o.eksport) === 1 ? 0 : Math.min(frakt + mvaVarer, penger);
    return { med, uten: penger - med };
  };
  const før = delt(stripeFør, fraktFør, Number(o.mva_varer_ore) || 0);
  const etter = delt(stripeFør - tilKort, fraktEtter, nyMvaVarer);
  const betaltMed = o.betalingsmate === "vipps" ? "Vipps" : "kort";

  const forslag = {
    refusjon_ore: refusjon,
    til_kort_ore: tilKort,
    til_kreditt_ore: tilKreditt,
    til_gavekort_ore: tilGavekort,
    betalt_med: betaltMed,
    linjer: endret.map((l) => ({ id: l.id, card_name: l.card_name, fra: l.gammel, til: l.nytt })),
    frakt: fraktEndret ? { fra: fraktFør, til: fraktEtter } : null,
  };
  if (!valg.bekreft) return { forslag };
  if (refusjon <= 0) throw new SalgFeil(400, "Det er ingenting å refundere.");

  const fraktTekst = fraktEndret ? `Frakt: ${kroner(fraktFør)} → ${kroner(fraktEtter)}` : "";
  const beskrivelse = [
    ...endret.map((l) => `${l.card_name}${l.utgave ? ` (${l.utgave})` : ""} ${l.gammel} → ${l.nytt}`),
    ...(fraktTekst ? [fraktTekst.toLowerCase()] : []),
  ].join(", ");
  // Samme rettelse to ganger (dobbeltklikk, nytt forsøk) gir samme nøkkel og
  // dermed ikke en refusjon til. En ny rettelse senere får en ny.
  const fingeravtrykk = [
    ...endret.map((l) => `${l.id}:${l.gammel}-${l.nytt}`),
    ...(fraktEndret ? [`f:${fraktFør}-${fraktEtter}`] : []),
  ].join(",");
  let refusjonsId: string | null = null;
  if (tilKort > 0) {
    if (o.betalingsmate === "vipps") {
      if (!o.vipps_ref) throw new SalgFeil(400, "Fant ikke Vipps-betalingen for denne ordren. Refunder i Vipps-portalen.");
      try {
        await refunderVipps(String(o.vipps_ref), tilKort, `justering-${o.vipps_ref}-${fingeravtrykk}`);
        refusjonsId = String(o.vipps_ref);
      } catch (e: any) {
        throw new SalgFeil(502, `Vipps avviste refusjonen: ${e?.message || "ukjent feil"}. Ingenting er endret.`);
      }
    } else {
      if (!o.stripe_betaling) throw new SalgFeil(400, "Fant ikke betalingen hos Stripe for denne ordren. Refunder i Stripe.");
      try {
        const r = await stripe().refunds.create(
          { payment_intent: String(o.stripe_betaling), amount: tilKort, metadata: { ordrenr, justering: fingeravtrykk } },
          { idempotencyKey: `justering-${ordrenr}-${fingeravtrykk}` }
        );
        refusjonsId = r.id;
      } catch (e: any) {
        throw new SalgFeil(502, `Stripe avviste refusjonen: ${e?.message || "ukjent feil"}. Ingenting er endret.`);
      }
    }
  }

  const tid = nå();
  const notat =
    `Rettet ${new Date(tid).toLocaleDateString("nb-NO", { timeZone: "Europe/Oslo" })}: ${beskrivelse}.` +
    (String(valg.grunn || "").trim() ? ` ${String(valg.grunn).trim()}.` : "") +
    (tilKort ? ` ${(tilKort / 100).toFixed(2)} kr refundert til ${betaltMed}.` : "") +
    (tilKreditt ? ` ${(tilKreditt / 100).toFixed(2)} kr som kreditt.` : "") +
    (tilGavekort ? ` ${(tilGavekort / 100).toFixed(2)} kr tilbake på gavekortet ${o.rabattkode}.` : "");

  const tx = await db().transaction("write");
  try {
    // Tallene ordren hadde da beløpet ble regnet ut, er låsen: har noe
    // endret ordren i mellomtiden, stopper vi før noe skrives.
    const u = await tx.execute({
      sql: `UPDATE salgsordrer
               SET varer_ore = ?, rabatt_ore = ?, mva_varer_ore = ?, antall_kort = ?, frakt_ore = ?,
                   stripe_ore = stripe_ore - ?, kreditt_ore = kreditt_ore - ?, gavekort_ore = gavekort_ore - ?,
                   admin_notat = trim(COALESCE(admin_notat, '') || ' ' || ?),
                   ventende_retting = NULL
             WHERE id = ? AND varer_ore = ? AND stripe_ore = ? AND kreditt_ore = ? AND frakt_ore = ?
               AND status IN ('betalt', 'pakket', 'sendt')`,
      args: [nyVarer, nyRabatt, nyMvaVarer, kortIgjen, fraktEtter, tilKort, tilKreditt, tilGavekort, notat,
             o.id, gammelVarer, stripeFør, kredittFør, fraktFør],
    });
    if (!u.rowsAffected) throw new SalgFeil(409, "Ordren ble endret i mellomtiden. Last inn på nytt.");
    for (const l of endret) {
      if (l.nytt === 0) await tx.execute({ sql: "DELETE FROM salgsordre_linjer WHERE id = ?", args: [l.id] });
      else await tx.execute({ sql: "UPDATE salgsordre_linjer SET antall = ? WHERE id = ?", args: [l.nytt, l.id] });
      if (!(tilLager.get(Number(l.id)) ?? valg.tilbakePåLager)) continue;
      const tilbake = l.gammel - l.nytt;
      if (erProdukt(l.card_id)) {
        await tx.execute({
          sql: "UPDATE produkter SET antall = antall + ?, updated_at = ? WHERE id = ?",
          args: [tilbake, tid, Number(String(l.card_id).slice(2))],
        });
      } else {
        await tx.execute({
          sql: `INSERT INTO lager_bevegelser (card_id, finish, condition, antall, grunn, order_id, notat, created_at)
                VALUES (?, ?, ?, ?, 'reversert', NULL, ?, ?)`,
          args: [l.card_id, l.finish, l.condition, tilbake, `Rettet ${o.ordrenr}`, tid],
        });
      }
    }
    if (tilKreditt > 0) {
      await tx.execute({
        sql: `INSERT INTO kreditt_bevegelser (email, ore, grunn, notat, order_no, created_at) VALUES (?, ?, 'refusjon', ?, ?, ?)`,
        args: [o.email, tilKreditt, `Rettet ordre ${o.ordrenr}`, o.ordrenr, tid],
      });
    }
    if (tilGavekort > 0) {
      await tx.execute({
        sql: `INSERT INTO rabattkode_bevegelser (kode_id, ore, grunn, notat, ordrenr, created_at)
              SELECT id, ?, 'refusjon', ?, ?, ? FROM rabattkoder WHERE kode = ?`,
        args: [tilGavekort, `Rettet ordre ${o.ordrenr}`, o.ordrenr, tid, o.rabattkode],
      });
    }
    await tx.execute({
      sql: `INSERT INTO salgsordre_justeringer
              (ordre_id, beskrivelse, refusjon_ore, til_kort_ore, til_kreditt_ore, til_gavekort_ore,
               uten_mva_ore, med_mva_ore, refusjon_id, linjer_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [o.id, beskrivelse, refusjon, tilKort, tilKreditt, tilGavekort,
             før.uten - etter.uten, før.med - etter.med, refusjonsId,
             JSON.stringify([
               ...endret.map((l) => ({ card_name: l.card_name + (l.utgave ? ` (${l.utgave})` : ""), fra: l.gammel, til: l.nytt })),
               ...(fraktTekst ? [{ tekst: fraktTekst, frakt: true }] : []),
             ]),
             tid],
    });
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => {});
    throw e;
  } finally {
    tx.close();
  }

  // Før sending: ingen e-post nå. Rettelsen står øverst i e-posten kunden
  // får når ordren merkes som sendt, så det blir én e-post og ikke to.
  // Er ordren allerede sendt, kommer det ingen e-post senere, så den går nå.
  if (o.status === "sendt") {
    try {
      const { sendJustering } = await import("./epost.js");
      const u = await sendJustering(Number(o.id), { ...forslag, beskjed: renBeskjed(valg.beskjed) });
      if (u.sendt) {
        await db().execute({
          sql: "UPDATE salgsordre_justeringer SET varslet_at = ? WHERE ordre_id = ? AND varslet_at IS NULL",
          args: [nå(), o.id],
        });
      }
    } catch (e: any) {
      console.error("E-posten om rettelsen feilet:", e?.message);
    }
    if (renBeskjed(valg.beskjed)) await loggBeskjed(Number(o.id), "rettet", renBeskjed(valg.beskjed));
  }
  return { forslag, ordre: await hentOrdre(ordrenr) };
}

// ── statistikk ──────────────────────────────────────────────────────────────
// Omsetning er alt kunden betalte for (kort og frakt), uansett om det ble
// betalt med kreditt eller kort. Kansellerte ordrer telles ikke.
const måned = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
function osloMåned(iso: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo", year: "numeric", month: "2-digit" })
    .format(new Date(iso)).slice(0, 7);
}

async function tallForMåned(mnd: string) {
  // Et døgn ekstra i hver ende; osloMåned avgjør.
  const [å, m] = mnd.split("-").map(Number);
  const fra = new Date(Date.UTC(å, m - 1, 1) - 86400000).toISOString();
  const til = new Date(Date.UTC(å, m, 1) + 86400000).toISOString();
  const r = await db().execute({
    sql: `SELECT betalt_at, stripe_ore, antall_kort, annonse FROM salgsordrer
           WHERE status IN ('betalt', 'pakket', 'sendt') AND betalt_at >= ? AND betalt_at < ?`,
    args: [fra, til],
  });
  let omsetning = 0, ordrer = 0, kort = 0;
  const annonse = { ordrer: 0, omsetning_ore: 0 };
  for (const x of r.rows as any[]) {
    if (osloMåned(String(x.betalt_at)) !== mnd) continue;
    // Pengene som kom inn, som i rapportene. Kreditt telles ikke.
    omsetning += Number(x.stripe_ore) || 0;
    ordrer += 1;
    kort += Number(x.antall_kort);
    if (x.annonse) {
      annonse.ordrer += 1;
      annonse.omsetning_ore += Number(x.stripe_ore) || 0;
    }
  }
  return { maaned: mnd, omsetning_ore: omsetning, ordrer, kort, annonse };
}

// Ordrer fra Google Ads per måned, regnet fra ordrene hver gang. Den loggede
// historikken har ikke tallet, og det skal ikke stå fast: det er bare for
// å se om annonsene lønner seg.
async function annonserPerMåned() {
  const r = await db().execute(
    `SELECT betalt_at, stripe_ore FROM salgsordrer
      WHERE annonse IS NOT NULL AND status IN ('betalt', 'pakket', 'sendt') AND betalt_at IS NOT NULL`
  );
  const kart = new Map<string, { ordrer: number; omsetning_ore: number }>();
  for (const x of r.rows as any[]) {
    const mnd = osloMåned(String(x.betalt_at));
    const m = kart.get(mnd) || { ordrer: 0, omsetning_ore: 0 };
    m.ordrer += 1;
    m.omsetning_ore += Number(x.stripe_ore) || 0;
    kart.set(mnd, m);
  }
  return kart;
}

export async function salgsstatistikk() {
  const nåMnd = osloMåned(nå());
  const [å, m] = nåMnd.split("-").map(Number);
  const forrige = måned(new Date(Date.UTC(å, m - 2, 1)));

  // Logg forrige måned når den er over, én gang. Står den allerede, røres
  // den ikke — det loggede tallet er det du sammenligner med.
  const logget = await db().execute({ sql: "SELECT 1 FROM salg_statistikk WHERE maaned = ?", args: [forrige] });
  if (!logget.rows.length) {
    const t = await tallForMåned(forrige);
    const første = await db().execute(
      "SELECT MIN(betalt_at) AS t FROM salgsordrer WHERE status IN ('betalt','pakket','sendt','kansellert')"
    );
    // En måned før det første salget noensinne er ikke en måned med null
    // salg, det er en måned før butikken fantes. Den logges ikke.
    const førsteMnd = første.rows[0]?.t ? osloMåned(String(første.rows[0].t)) : null;
    if (førsteMnd && forrige >= førsteMnd) {
      await db().execute({
        sql: `INSERT OR IGNORE INTO salg_statistikk (maaned, omsetning_ore, ordrer, kort, logget_at) VALUES (?, ?, ?, ?, ?)`,
        args: [t.maaned, t.omsetning_ore, t.ordrer, t.kort, nå()],
      });
    }
  }

  const historikk = await db().execute("SELECT * FROM salg_statistikk ORDER BY maaned DESC LIMIT 36");
  const annonser = await annonserPerMåned();
  return {
    denne: await tallForMåned(nåMnd),
    forrige: await tallForMåned(forrige),
    historikk: (historikk.rows as any[]).map((h) => ({
      ...h,
      annonse: annonser.get(String(h.maaned)) || { ordrer: 0, omsetning_ore: 0 },
    })),
  };
}
