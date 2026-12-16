import { db, hentSettings, normaliser, CONDITION_NAVN, type Condition, type Settings } from "./db.js";
import { prisØre, hentAlleSetRules, hentManuellePriser, hentEgneConditions, standardRegel, type SetRule } from "./pricing.js";
import { hentKvoterBulk, regnLedig } from "./quota.js";
import { finnKandidater, type Kandidat } from "./bulk.js";
import { byggIndeks, finnSett } from "./settnavn.js";
import { rekkefølgeNøkkel } from "./rekkefolge.js";

// ─────────────────────────────────────────────────────────────────────────────
// KATALOG
// ─────────────────────────────────────────────────────────────────────────────
// Alt kunden ser går gjennom her: hvilke utgaver som er aktuelle, hvilke
// conditions settet tar imot, hva de betales med, og hvor mange det er plass
// til. Kunden får aldri se kort jeg ikke vil ha.

export type Tilbud = {
  card_id: string;
  name: string;
  set_code: string;
  set_name: string;
  collector_number: string | null;
  rarity: string | null;
  image_uri: string | null;
  finish: "nonfoil" | "foil";
  available: number;
  // Beløpet er i øre. Kunden ser kroner, men alt regnes og lagres i øre.
  conditions: { condition: Condition; navn: string; ore: number }[];
  // Plassen i kortrekkefølgen (se rekkefolge.ts). Kurven sorterer på denne,
  // så den alltid står likt med kvitteringen og pakklisten.
  rekkefolge: string;
};

async function byggTilbud(
  kandidater: Kandidat[],
  regler: Map<string, SetRule>,
  s: Settings
): Promise<Tilbud[]> {
  const nøkler: { card_id: string; finish: string }[] = [];
  for (const k of kandidater) {
    if (k.has_nonfoil) nøkler.push({ card_id: k.card_id, finish: "nonfoil" });
    if (k.has_foil) nøkler.push({ card_id: k.card_id, finish: "foil" });
  }
  const kvoter = await hentKvoterBulk(nøkler);
  const manuelle = await hentManuellePriser(kandidater.map((k) => k.card_id));
  const egne = await hentEgneConditions(kandidater.map((k) => k.card_id));

  const ut: Tilbud[] = [];
  for (const k of kandidater) {
    const regel = regler.get(k.set_code) || standardRegel(k.set_code, s);
    for (const finish of ["nonfoil", "foil"] as const) {
      if (finish === "nonfoil" && !k.has_nonfoil) continue;
      if (finish === "foil" && !k.has_foil) continue;

      const kvote = regnLedig(kvoter.get(`${k.card_id}:${finish}`), finish, regel);
      if (kvote.available <= 0) continue;

      const manuell = manuelle.get(`${k.card_id}:${finish}`) ?? null;
      // Kortets egen liste slår settets, der du har satt en.
      const mine = egne.get(k.card_id) ?? null;
      const conditions = (mine ?? regel.conditions)
        .map((c) => ({
          condition: c,
          navn: CONDITION_NAVN[c],
          ore: prisØre(k, finish, c, regel, s, manuell, mine),
        }))
        .filter((c) => c.ore > 0);
      if (!conditions.length) continue;

      ut.push({
        card_id: k.card_id,
        name: k.name,
        set_code: k.set_code,
        set_name: k.set_name,
        collector_number: k.collector_number,
        rarity: k.rarity,
        image_uri: k.image_uri,
        finish,
        available: kvote.available,
        conditions,
        rekkefolge: rekkefølgeNøkkel({ set_name: k.set_name, finish, rarity: k.rarity, card_name: k.name }),
      });
    }
  }
  return ut;
}

// ── enkeltsøk ────────────────────────────────────────────────────────────────
export async function søk(opts: {
  q?: string;
  set?: string;
  rarity?: string;
  limit?: number;
}): Promise<Tilbud[]> {
  const s = await hentSettings();
  const regler = await hentAlleSetRules(s);
  const args: any[] = [];
  // Tokens kjøpes inn som andre kort, når token-settet er slått på og
  // prisen møter kriteriene. Serienummererte holdes utenfor.
  const hvor: string[] = ["c.er_serialized = 0"];

  if (opts.q) {
    // Kunden skriver «Bonecrusher Giant», Scryfall kaller det
    // «Bonecrusher Giant // Stomp». Begge skal treffe.
    hvor.push("(c.name_norm LIKE ? OR c.front_norm LIKE ? OR c.back_norm LIKE ?)");
    const n = normaliser(opts.q) + "%";
    args.push(n, n, n);
  }
  if (opts.set) {
    hvor.push("c.set_code = ?");
    args.push(opts.set.toLowerCase());
  }
  if (opts.rarity) {
    hvor.push("c.rarity = ?");
    args.push(opts.rarity.toLowerCase());
  }
  if (!hvor.length) return [];

  // Vi henter bredt og filtrerer på kvote etterpå, siden «vil jeg ha dette»
  // avhenger av beholdning og reservasjoner som ikke ligger i cards-tabellen.
  const r = await db().execute({
    sql: `SELECT c.id AS card_id, c.name, c.set_code, COALESCE(s.visningsnavn, s.name) AS set_name,
                 c.collector_number, c.rarity, c.image_uri, c.usd, c.usd_foil,
                 c.has_foil, c.has_nonfoil, c.er_token, c.er_serialized, c.released_at
            FROM cards c LEFT JOIN sets s ON s.code = c.set_code
           WHERE ${hvor.join(" AND ")}
           ORDER BY c.name, CAST(c.collector_number AS INTEGER), c.collector_number
           LIMIT 1200`,
    args,
  });

  const kandidater = r.rows.map(radTilKandidat);
  const tilbud = await byggTilbud(kandidater, regler, s);
  return tilbud.slice(0, opts.limit || 1500);
}

// ── gjenoppslag ──────────────────────────────────────────────────────────────
// Kurven i nettleseren husker bare kort-ID, finish og tilstand. Priser og
// kvoter hentes hit hver gang den åpnes, slik at kunden ser hva som faktisk
// gjelder nå og ikke det som gjaldt da hen la kortet inn.
export async function tilbudFor(nøkler: { card_id: string }[]): Promise<Tilbud[]> {
  const ider = [...new Set(nøkler.map((n) => String(n.card_id)).filter(Boolean))].slice(0, 1500);
  if (!ider.length) return [];
  const s = await hentSettings();
  const regler = await hentAlleSetRules(s);
  const r = await db().execute({
    sql: `SELECT c.id AS card_id, c.name, c.set_code, COALESCE(s.visningsnavn, s.name) AS set_name,
                 c.collector_number, c.rarity, c.image_uri, c.usd, c.usd_foil,
                 c.has_foil, c.has_nonfoil, c.er_token, c.er_serialized, c.released_at
            FROM cards c LEFT JOIN sets s ON s.code = c.set_code
           WHERE c.er_serialized = 0 AND c.id IN (${ider.map(() => "?").join(",")})`,
    args: ider,
  });
  return byggTilbud(r.rows.map(radTilKandidat), regler, s);
}

// ── bulkoppløsning ───────────────────────────────────────────────────────────
export type BulkResultat = {
  linje: number;
  rå: string;
  qty: number;
  navn: string;
  status: "løst" | "velg" | "ikke_ønsket" | "ukjent" | "feil";
  melding?: string;
  // Tilstanden kunden skrev på linjen, hvis vi kjente den igjen. Frontend
  // forhåndsvelger den — men bare der settet faktisk tar imot den.
  condHint: Condition | null;
  // Valgene er i en annen finish enn linjen sa (løst søk uten sett). De er
  // forslag kunden må velge aktivt — de legges aldri inn med «Legg til alle».
  annenFinish?: boolean;
  valg: Tilbud[];
};

// Settnavn i klamme («[Magic 2010]») må slås opp mot settlista. Indeksen
// bygges én gang per bulkkall, ikke én gang per linje.
async function settIndeks() {
  const r = await db().execute("SELECT code, name FROM sets");
  return byggIndeks(r.rows.map((x: any) => ({ code: String(x.code), name: String(x.name) })));
}

export async function løsBulk(linjer: ReturnType<typeof import("./bulk.js").parseBulk>): Promise<BulkResultat[]> {
  const s = await hentSettings();
  const regler = await hentAlleSetRules(s);
  // Indeksen bygges først når en linje trenger den, og bare én gang.
  let indeks: Awaited<ReturnType<typeof settIndeks>> | null = null;
  const hentIndeks = async () => (indeks ??= await settIndeks());
  let koder: Set<string> | null = null;
  const hentKoder = async () =>
    (koder ??= new Set((await db().execute("SELECT code FROM sets")).rows.map((x: any) => String(x.code).toLowerCase())));
  const ut: BulkResultat[] = [];

  for (const l of linjer) {
    const grunn = { linje: l.linje, rå: l.rå, qty: l.qty, navn: l.navn, condHint: l.condHint };
    if (l.feil) {
      ut.push({ ...grunn, status: "feil", melding: l.feil, valg: [] });
      continue;
    }

    let settHint = l.settHint;
    // Et kort ord i egen kolonne kan være et settnavn og ikke en kode:
    // «Alpha», «Beta», «Ice». Finnes ikke koden, slås ordet opp som navn —
    // og finnes det heller ikke, droppes det, så navnet alene får prøve.
    if (settHint && !(await hentKoder()).has(settHint)) {
      const t = finnSett(settHint, await hentIndeks());
      settHint = t ? t.code : null;
    }
    // «[Magic 2010]» er et settnavn, ikke en kode. Vi godtar bare entydige
    // treff — to mulige sett er verre enn ingen, for da gjetter vi feil pris.
    if (!settHint && l.settNavnHint) {
      const t = finnSett(l.settNavnHint, await hentIndeks());
      if (t) settHint = t.code;
    }

    let kandidater = await finnKandidater(l.navn, settHint, l.nummerHint);

    // «Liliana of the Veil Innistrad» — settnavnet står bakerst uten
    // parentes. Fant vi ingenting med hele navnet, prøver vi å skille av de
    // siste ordene og slå dem opp som sett. Vi begynner med det lengste
    // halet: «Modern Horizons 3» må prøves før «3».
    if (!kandidater.length) {
      // «Modern Horizons 3» slutter på et tall, og tallet ble tolket som
      // samlernummer lenger opp. Derfor prøver vi også varianten der det
      // settes tilbake på navnet.
      const varianter: [string, string | null][] = [[l.navn, l.nummerHint]];
      if (l.nummerHint) varianter.push([`${l.navn} ${l.nummerHint}`, null]);

      for (const [helt, nummer] of varianter) {
        if (kandidater.length) break;
        const ord = helt.split(/\s+/).filter(Boolean);
        for (let n = Math.min(5, ord.length - 1); n >= 1 && !kandidater.length; n--) {
          const start = ord.slice(0, ord.length - n).join(" ");
          if (start.length < 2) continue;
          const t = finnSett(ord.slice(ord.length - n).join(" "), await hentIndeks());
          if (!t) continue;
          // Uten settet ville dette blitt et treff på alle trykk. Vi krever
          // at kortet faktisk finnes i settet, ellers var ikke halet et
          // settnavn — bare noen ord som tilfeldigvis lignet.
          const medSett = await finnKandidater(start, t.code, nummer);
          const iSettet = medSett.filter((k) => k.set_code === t.code);
          if (iSettet.length) {
            kandidater = iSettet;
            grunn.navn = start;
            settHint = t.code;
          }
        }
      }
    }

    if (!kandidater.length) {
      ut.push({ ...grunn, status: "ukjent", melding: "Fant ikke kortet. Sjekk stavemåten.", valg: [] });
      continue;
    }

    // Kunden skrev foil, men trykket vi traff finnes ikke i foil. I eldre
    // sett er foilen ofte et eget kort med eget nummer — Seventh Edition har
    // «339» (vanlig) og «339★» (foil). Da leter vi etter en foilutgave med
    // samme navn i samme sett, helst med samme nummer pluss stjerne eller kors.
    let ingenFoil = false;
    if (l.foil && kandidater.every((k) => !k.has_foil)) {
      const sett = settHint || (new Set(kandidater.map((k) => k.set_code)).size === 1 ? kandidater[0].set_code : null);
      if (sett) {
        const iSettet = (await finnKandidater(grunn.navn, sett, null)).filter((k) => k.set_code === sett && k.has_foil);
        const grunnNr = (n: string | null) => String(n || "").toLowerCase().replace(/[★†]$/, "");
        const ønsketNr = l.nummerHint ? grunnNr(l.nummerHint) : null;
        const sammeNr = ønsketNr ? iSettet.filter((k) => grunnNr(k.collector_number) === ønsketNr) : [];
        const foilKort = sammeNr.length ? sammeNr : ønsketNr ? [] : iSettet;
        if (foilKort.length) {
          kandidater = foilKort;
        } else {
          ingenFoil = true;
        }
      } else {
        ingenFoil = true;
      }
    }

    let valg = await byggTilbud(kandidater, regler, s);

    // Finish er et krav, ikke et forslag. Uten foil-markering har kunden den
    // vanlige utgaven. Tidligere falt vi tilbake på alle valgene når den
    // ønskede finishen ikke ble kjøpt — og siden den vanlige commonen ofte er
    // under minsteprisen mens foilen ikke er det, ble linjen «løst» som foil.
    // Kunden la den i kurven og sendte vanlige kort på en foil-ordre.
    //
    // Unntaket er trykk som bare finnes i én finish: et foil-only-trykk er
    // foil uansett hva linjen sier.
    const ønsket = l.foil ? "foil" : "nonfoil";
    const perKort = new Map(kandidater.map((k) => [k.card_id, k]));
    const finnesIØnsket = (id: string) => {
      const k = perKort.get(id);
      return !k || (ønsket === "foil" ? k.has_foil : k.has_nonfoil);
    };
    const medFinish = valg.filter((v) => v.finish === ønsket || !finnesIØnsket(v.card_id));

    // Med sett på linjen vet vi hvilket trykk det er, og da er finishen
    // bestemt: ingen treff i riktig finish betyr «kjøpes ikke». Uten sett er
    // det et løst søk, og da er det greit å vise den andre finishen som
    // forslag — men aldri løse linjen automatisk med den.
    let feilFinish = false;
    if (medFinish.length || settHint) valg = medFinish;
    else feilFinish = valg.length > 0;
    // Foil ble bedt om, men finnes ikke: vis den vanlige, men løs aldri
    // linjen av seg selv. Kunden må bekrefte at det er den hen har.
    if (ingenFoil && valg.length) feilFinish = true;

    if (!valg.length) {
      ut.push({
        ...grunn,
        status: "ikke_ønsket",
        melding: "Kjøpes ikke for øyeblikket — kvoten er full, settet er ikke aktivt, eller prisen er under minstegrensen.",
        valg: [],
      });
      continue;
    }

    // Ett mulig trykk: løst. Flere: kunden må peke ut riktig utgave selv.
    // Dette er hele poenget med steget — å gjette her ville gitt meg feil
    // kort i posten og kunden feil pris.
    const løst = valg.length === 1 && !feilFinish;
    let melding: string | undefined = feilFinish
      ? ingenFoil
        ? "Dette trykket finnes ikke i foil. Dette er den vanlige utgaven — velg bare hvis det er det du har."
        : l.foil
        ? "Foil-utgaven kjøpes ikke nå. Dette er vanlige utgaver — velg bare hvis det er det du har."
        : "Den vanlige utgaven kjøpes ikke nå. Dette er foil — velg bare hvis kortet ditt faktisk er foil."
      : løst
        ? undefined
        : `${valg.length} utgaver — velg den du faktisk har`;

    // Skrev kunden en tilstand jeg ikke tar imot for dette settet, må det sies
    // med én gang. Ellers oppdager hen det først i kassen.
    if (l.condHint && løst && !valg[0].conditions.some((c) => c.condition === l.condHint)) {
      const tilbudt = valg[0].conditions.map((c) => c.condition).join(", ");
      melding = `Jeg tar ikke imot ${l.condHint} fra dette settet — bare ${tilbudt}.`;
    }

    ut.push({ ...grunn, status: løst ? "løst" : "velg", melding, valg, ...(feilFinish ? { annenFinish: true } : {}) });
  }
  return ut;
}

export function radTilKandidat(x: any): Kandidat {
  return {
    card_id: String(x.card_id),
    name: String(x.name),
    set_code: String(x.set_code),
    set_name: String(x.set_name || x.set_code),
    collector_number: x.collector_number ? String(x.collector_number) : null,
    rarity: x.rarity ? String(x.rarity) : null,
    image_uri: x.image_uri ? String(x.image_uri) : null,
    usd: x.usd === null ? null : Number(x.usd),
    usd_foil: x.usd_foil === null ? null : Number(x.usd_foil),
    has_foil: !!Number(x.has_foil),
    has_nonfoil: !!Number(x.has_nonfoil),
    er_token: !!Number(x.er_token),
    er_serialized: !!Number(x.er_serialized),
    released_at: x.released_at ? String(x.released_at) : null,
  };
}

// ── CSV ──────────────────────────────────────────────────────────────────────
// Store filer fra skanneapper. Linje for linje som i løsBulk ville tatt
// minutter for 3000 linjer; her slås kortene opp samlet på Scryfall-ID eller
// sett + samlernummer. Bare linjer som mangler begge (eller ikke treffer) går
// gjennom den vanlige navnetolkningen, og bare et begrenset antall av dem.
const MAKS_NAVNEOPPSLAG = 150;
const KOLONNER_KORT = `c.id AS card_id, c.name, c.set_code, COALESCE(s.visningsnavn, s.name) AS set_name,
                 c.collector_number, c.rarity, c.image_uri, c.usd, c.usd_foil,
                 c.has_foil, c.has_nonfoil, c.er_token, c.er_serialized, c.released_at`;

export async function løsCsv(linjer: import("./csv.js").CsvLinje[]): Promise<BulkResultat[]> {
  const s = await hentSettings();
  const regler = await hentAlleSetRules(s);
  const settRader = (await db().execute("SELECT code, name FROM sets")).rows as any[];
  const koder = new Set(settRader.map((x) => String(x.code).toLowerCase()));
  const indeks = byggIndeks(settRader.map((x) => ({ code: String(x.code), name: String(x.name) })));
  const settKode = new Map<string, string | null>();
  const kodeFor = (sett: string | null) => {
    if (!sett) return null;
    if (!settKode.has(sett)) {
      const lav = sett.toLowerCase();
      settKode.set(sett, koder.has(lav) ? lav : finnSett(sett, indeks)?.code ?? null);
    }
    return settKode.get(sett)!;
  };

  // 1. Scryfall-ID
  const ider = [...new Set(linjer.map((l) => l.scryfall).filter(Boolean) as string[])];
  const perId = new Map<string, Kandidat>();
  for (let i = 0; i < ider.length; i += 400) {
    const del = ider.slice(i, i + 400);
    const r = await db().execute({
      sql: `SELECT ${KOLONNER_KORT} FROM cards c LEFT JOIN sets s ON s.code = c.set_code
             WHERE c.er_serialized = 0 AND c.id IN (${del.map(() => "?").join(",")})`,
      args: del,
    });
    for (const x of r.rows) { const k = radTilKandidat(x); perId.set(k.card_id, k); }
  }

  // 2. Sett + samlernummer, ett oppslag per sett.
  const perSett = new Map<string, Set<string>>();
  for (const l of linjer) {
    if (l.scryfall && perId.has(l.scryfall)) continue;
    const kode = kodeFor(l.sett);
    if (!kode || !l.nummer) continue;
    if (!perSett.has(kode)) perSett.set(kode, new Set());
    perSett.get(kode)!.add(l.nummer.toLowerCase());
  }
  const perNummer = new Map<string, Kandidat>();
  for (const [kode, numre] of perSett) {
    const liste = [...numre];
    for (let i = 0; i < liste.length; i += 400) {
      const del = liste.slice(i, i + 400);
      const r = await db().execute({
        sql: `SELECT ${KOLONNER_KORT} FROM cards c LEFT JOIN sets s ON s.code = c.set_code
               WHERE c.er_serialized = 0 AND c.set_code = ? AND lower(c.collector_number) IN (${del.map(() => "?").join(",")})`,
        args: [kode, ...del],
      });
      for (const x of r.rows) {
        const k = radTilKandidat(x);
        perNummer.set(`${k.set_code}:${String(k.collector_number).toLowerCase()}`, k);
      }
    }
  }

  // 3. Tilbud for alle treff samlet.
  const kandidater = new Map<string, Kandidat>();
  const treff: (Kandidat | null)[] = linjer.map((l) => {
    const k = (l.scryfall && perId.get(l.scryfall)) ||
      (l.nummer && kodeFor(l.sett) ? perNummer.get(`${kodeFor(l.sett)}:${l.nummer.toLowerCase()}`) : undefined) || null;
    if (k) kandidater.set(k.card_id, k);
    return k;
  });
  const alle = [...kandidater.values()];
  const tilbud = new Map<string, Tilbud>();
  for (let i = 0; i < alle.length; i += 500) {
    for (const t of await byggTilbud(alle.slice(i, i + 500), regler, s)) tilbud.set(`${t.card_id}:${t.finish}`, t);
  }

  // 4. Resten: navnetolkningen, for et begrenset antall linjer.
  const uten = linjer.map((l, i) => ({ l, i })).filter(({ i }) => !treff[i]);
  const tolkes = uten.slice(0, MAKS_NAVNEOPPSLAG);
  const { parseBulk } = await import("./bulk.js");
  const navnesvar = new Map<number, BulkResultat>();
  if (tolkes.length) {
    const tekst = tolkes.map(({ l }) => l.rå).join("\n");
    const tolket = parseBulk(tekst, tolkes.length);
    const løst = await løsBulk(tolket);
    // parseBulk kan dele en linje i flere (tilstandsfordeling); CSV-linjene
    // har én tilstand hver, så rekkefølgen følger linjene én til én.
    løst.forEach((r, j) => { if (tolkes[j]) navnesvar.set(tolkes[j].i, r); });
  }

  return linjer.map((l, i): BulkResultat => {
    const grunn = { linje: i + 1, rå: l.rå, qty: l.qty, navn: l.navn, condHint: l.cond };
    const k = treff[i];
    if (!k) {
      const svar = navnesvar.get(i);
      if (svar) return { ...svar, linje: i + 1, rå: l.rå, qty: l.qty, condHint: svar.condHint ?? l.cond };
      return { ...grunn, status: "ukjent", melding: "Fant ikke kortet ut fra sett og samlernummer.", valg: [] };
    }
    // Finishen i filen gjelder, men et trykk som bare finnes i én finish er
    // det uansett hva filen sier.
    const finish = l.foil ? (k.has_foil ? "foil" : "nonfoil") : (k.has_nonfoil ? "nonfoil" : "foil");
    const t = tilbud.get(`${k.card_id}:${finish}`);
    const navn = k.name;
    if (!t) {
      return {
        ...grunn, navn, status: "ikke_ønsket",
        melding: "Kjøpes ikke for øyeblikket — kvoten er full, settet er ikke aktivt, eller prisen er under minstegrensen.",
        valg: [],
      };
    }
    let melding: string | undefined;
    if (l.cond && !t.conditions.some((c) => c.condition === l.cond)) {
      melding = `Jeg tar ikke imot ${l.cond} fra dette settet — bare ${t.conditions.map((c) => c.condition).join(", ")}.`;
    }
    return { ...grunn, navn, status: "løst", melding, valg: [t] };
  });
}
