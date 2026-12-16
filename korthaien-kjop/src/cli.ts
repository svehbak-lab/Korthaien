import "dotenv/config";
import { db, migrate, settSetting, fyllForsidenavn, hentSettings } from "./db.js";
import { importerScryfall, importerSett } from "./import-scryfall.js";
import { synkMystore, gjettKategorier } from "./mystore.js";
import { lagSkrivefeilrapport } from "./skrivefeil.js";
import { ryddOpp, angreOpprydding } from "./rydd.js";
import { analyserGruppe, skrivAnalyse } from "./analyser.js";
import { helsesjekk } from "./helse.js";
import { utløpGamleOrdrer } from "./orders.js";
import { hvorfor } from "./hvorfor.js";
import { varsleJobbfeil } from "./epost.js";
import { åpningsbeholdningFraMystore, avvikMotMystore } from "./lager.js";
import { kjørKuppjakt, hentKuppOppsett } from "./kupp.js";
import { overgangsstatus, gjennomførOvergang } from "./overgang.js";
import { butikklagerSql, settBokSomLagerkilde, lagerkilde } from "./lager.js";

// Prøvekjøring av overgangsknappen mot en KOPI av databasen. Viser tallene
// før og etter, og hvilke kort som får en annen beholdning i butikken.
// Nekter å kjøre uten OVERGANG_TEST=kopi i miljøet, så den ikke kan
// startes mot den ekte databasen ved et uhell.
async function overgangTest() {
  if (process.env.OVERGANG_TEST !== "kopi") {
    throw new Error("Sett OVERGANG_TEST=kopi (og DATABASE_URL til kopien) for å prøvekjøre overgangen.");
  }
  const vert = String(process.env.DATABASE_URL || "").replace(/^\w+:\/\//, "").split("/")[0];
  console.log(`Database: ${vert}`);
  const lager = async () => {
    const r = await db().execute(
      `SELECT l.card_id, l.finish, SUM(l.antall) AS n, MAX(c.name) AS name, MAX(c.set_code) AS sett
         FROM (${butikklagerSql()}) l LEFT JOIN cards c ON c.id = l.card_id
        GROUP BY l.card_id, l.finish HAVING n <> 0`
    );
    const kart = new Map<string, { n: number; navn: string }>();
    for (const x of r.rows as any[]) {
      kart.set(`${x.card_id}:${x.finish}`, { n: Number(x.n), navn: `${x.name || x.card_id} (${x.sett || "?"}, ${x.finish})` });
    }
    return kart;
  };
  const sum = (k: Map<string, { n: number }>) => [...k.values()].reduce((a, b) => a + b.n, 0);
  const innst = async () => {
    const r = await db().execute(`SELECT key, value FROM settings WHERE key IN ('lagerkilde', 'krev_konto')`);
    return Object.fromEntries((r.rows as any[]).map((x) => [x.key, x.value]));
  };

  settBokSomLagerkilde(false);
  const før = await overgangsstatus();
  const lagerFør = await lager();
  console.log("\n── FØR ──");
  console.log(`Lagerkilde: ${lagerkilde()}  Innstillinger: ${JSON.stringify(await innst())}`);
  console.log(`Mystore-speilet: ${før.mystore.kort} kort, ${før.mystore.stk} stk. Sist synket ${før.mystore.sist_synket}`);
  console.log(`Lagerboken: ${før.bok.map((b) => `${b.grunn} ${b.stk} stk.`).join(", ") || "tom"}`);
  console.log(`Butikken viser: ${lagerFør.size} kort, ${sum(lagerFør)} stk.`);
  console.log(`Åpne/usendte salgsordrer: ${før.usendte_salg}  Kjøp ikke lagt inn: ${før.kjop_ikke_lagt_inn}`);

  const etter = await gjennomførOvergang();
  const lagerEtter = await lager();
  console.log("\n── ETTER ──");
  console.log(`Lagerkilde: ${lagerkilde()}  Innstillinger: ${JSON.stringify(await innst())}`);
  console.log(`Lagerboken: ${etter.bok.map((b) => `${b.grunn} ${b.stk} stk.`).join(", ") || "tom"}`);
  console.log(`Butikken viser: ${lagerEtter.size} kort, ${sum(lagerEtter)} stk.`);

  const avvik: string[] = [];
  for (const k of new Set([...lagerFør.keys(), ...lagerEtter.keys()])) {
    const a = lagerFør.get(k)?.n || 0, b = lagerEtter.get(k)?.n || 0;
    if (a !== b) avvik.push(`  ${(lagerFør.get(k) || lagerEtter.get(k))!.navn}: ${a} → ${b}`);
  }
  console.log(`\nKort med annen beholdning i butikken etter overgangen: ${avvik.length}`);
  if (avvik.length) {
    console.log("(Salg i den nye butikken som Mystore ikke vet om, kommer tilbake på lager.)");
    avvik.slice(0, 60).forEach((l) => console.log(l));
    if (avvik.length > 60) console.log(`  … og ${avvik.length - 60} til`);
  }
  console.log("\nPrøvekjøringen er ferdig. Kopien kan slettes.");
}

// Kommandolinje for jobbene. Render kjører disse som cron.

const kommando = process.argv[2];

async function seed() {
  // Et lite sett ekte kortdata så du kan klikke gjennom løsningen før den
  // fulle importen er kjørt. Prisene er ikke oppdaterte — de er testdata.
  await db().batch(
    [
      { sql: `INSERT INTO sets (code,name,released_at,card_count) VALUES ('leb','Limited Edition Beta','1993-10-04',302) ON CONFLICT(code) DO NOTHING`, args: [] },
      { sql: `INSERT INTO sets (code,name,released_at,card_count) VALUES ('inv','Invasion','2000-10-02',350) ON CONFLICT(code) DO NOTHING`, args: [] },
      { sql: `INSERT INTO sets (code,name,released_at,card_count) VALUES ('mh2','Modern Horizons 2','2021-06-18',303) ON CONFLICT(code) DO NOTHING`, args: [] },
    ],
    "write"
  );

  const kort: [string, string, string, string, string, number, number | null, number][] = [
    // id, navn, sett, nummer, raritet, usd, usd_foil, has_foil
    ["seed-leb-bolt", "Lightning Bolt", "leb", "162", "common", 220, null, 0],
    ["seed-inv-bolt", "Lightning Bolt", "inv", "0", "common", 4.5, 30, 1],
    ["seed-mh2-bolt", "Lightning Bolt", "mh2", "401", "common", 3.2, 9.5, 1],
    ["seed-inv-void", "Void", "inv", "163", "rare", 1.4, 6, 1],
    ["seed-mh2-raga", "Ragavan, Nimble Pilferer", "mh2", "138", "mythic", 42, 68, 1],
    ["seed-leb-ance", "Ancestral Recall", "leb", "48", "rare", 9500, null, 0],
  ];
  await db().batch(
    kort.map(([id, navn, sett, nr, rar, usd, foil, harFoil]) => ({
      sql: `INSERT INTO cards (id,oracle_id,name,name_norm,set_code,collector_number,rarity,usd,usd_foil,has_nonfoil,has_foil,image_uri,released_at)
            VALUES (?,?,?,?,?,?,?,?,?,1,?,NULL,NULL)
            ON CONFLICT(id) DO UPDATE SET usd=excluded.usd, usd_foil=excluded.usd_foil`,
      args: [id, id, navn, navn.toLowerCase().replace(/[^a-z0-9]/g, ""), sett, nr, rar, usd, foil, harFoil],
    })),
    "write"
  );

  const nå = new Date().toISOString();
  await db().batch(
    [
      // Invasion: 8 av hvert, tar imot NM og EX
      { sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,conditions,ladder,updated_at) VALUES ('inv',1,8,?,?,?)
              ON CONFLICT(set_code) DO UPDATE SET enabled=1, wanted_default=8, conditions=excluded.conditions, ladder=excluded.ladder`,
        args: [JSON.stringify(["NM", "EX"]), JSON.stringify({ NM: 100, EX: 85 }), nå] },
      // Beta: NM og EX, men ikke VG og G
      { sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,conditions,ladder,updated_at) VALUES ('leb',1,2,?,?,?)
              ON CONFLICT(set_code) DO UPDATE SET enabled=1, wanted_default=2, conditions=excluded.conditions, ladder=excluded.ladder`,
        args: [JSON.stringify(["NM", "EX"]), JSON.stringify({ NM: 100, EX: 80 }), nå] },
      // MH2: bare NM, som er standarden
      { sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,conditions,ladder,updated_at) VALUES ('mh2',1,4,NULL,NULL,?)
              ON CONFLICT(set_code) DO UPDATE SET enabled=1, wanted_default=4`,
        args: [nå] },
      // Du har 2 Invasion-bolts fra før, så kunden kan selge deg 6
      { sql: `INSERT INTO mystore_stock (card_id,finish,qty,product_id,synced_at) VALUES ('seed-inv-bolt','nonfoil',2,'demo',?)
              ON CONFLICT(card_id,finish) DO UPDATE SET qty=2`, args: [nå] },
    ],
    "write"
  );
  console.log("Testdata lagt inn: 3 sett, 6 kort, 2 på lager av Invasion-bolt.");
}

await migrate();
// Etter overgangen leser jobbene lagerboken, som serveren gjør.
settBokSomLagerkilde((await hentSettings()).lagerkilde === "bok");

// Cron-jobber feiler i stillhet med mindre noen ser etter. De som kjører
// uten tilsyn sender nå en e-post når de ryker, og avslutter med feilkode så
// Render også melder fra.
const UTEN_TILSYN = new Set(["import", "mystore", "expire", "kupp"]);

try {
  switch (kommando) {
    case "import":
      await importerScryfall();
      try {
        const { kontrollerLagersaldo } = await import("./lagersaldo.js");
        const avvik = await kontrollerLagersaldo();
        if (avvik) console.log(`Lagersaldo: ${avvik} avvik mot lagerboken — bygget på nytt.`);
      } catch (e: any) {
        console.error("Kontroll av lagersaldo feilet:", e?.message);
      }
      // Dagens punkt i lagerkurven. Ble før tatt av Mystore-synken, som ikke
      // kjører lenger. Nye priser først, så verdien er dagens.
      try {
        const { lagreLagermåling } = await import("./statistikk.js");
        const m = await lagreLagermåling();
        console.log(`Lagermåling ${m.dato}: ${m.antall + m.antall_foil} kort.`);
      } catch (e: any) {
        console.error("Lagermålingen feilet:", e?.message);
      }
      break;
    case "mystore":
      // --alle (eller MYSTORE_ALLE=1 på cron-jobben): hent alle sett, ikke
      // bare dem du kjøper fra. Trengs for etterføringen etter overgangen.
      await synkMystore(undefined, { alleSett: process.argv.includes("--alle") || process.env.MYSTORE_ALLE === "1" });
      break;
    case "seed":
      await seed();
      break;
    case "gjett":
      await gjettKategorier(console.log, {
        bareForeslå: process.argv.includes("--kun-forslag"),
        påNytt: process.argv.includes("--pa-nytt"),
      });
      break;
    case "sett":
      // Bare settlista. Går på sekunder, mot minutter for hele katalogen.
      await importerSett();
      break;
    case "helse":
      await helsesjekk();
      break;
    case "analyser": {
      const koder = process.argv.slice(3).filter((a) => !a.startsWith("--"));
      if (!koder.length) {
        // Uten argument tar vi de største gruppene, som er der svaret ligger.
        const r = await db().execute(`
          SELECT set_code, COUNT(*) AS n FROM mystore_unmatched
           WHERE set_code IS NOT NULL GROUP BY set_code ORDER BY n DESC LIMIT 5`);
        koder.push(...r.rows.map((x: any) => String(x.set_code)));
        console.log(`Ingen settkode oppgitt — tar de ${koder.length} største gruppene.`);
      }
      for (const k of koder) skrivAnalyse(k, await analyserGruppe(k));
      break;
    }
    case "rydd":
      if (process.argv.includes("--angre")) await angreOpprydding();
      else await ryddOpp({ rapportSti: "gjenstaende.csv" });
      break;
    case "skrivefeil":
      await lagSkrivefeilrapport(process.argv[3] || "skrivefeil.csv");
      break;
    case "reindeks": {
      const n = await fyllForsidenavn(console.log);
      console.log(n ? `${n} dobbeltsidige kort oppdatert.` : "Alt er allerede indeksert.");
      break;
    }
    case "overgang-test":
      await overgangTest();
      break;
    case "lager-fra-mystore":
      await åpningsbeholdningFraMystore();
      break;
    case "lageravvik": {
      const rader = await avvikMotMystore(40);
      if (!rader.length) console.log("Ingen avvik. Eget lager og Mystore er i takt.");
      for (const r of rader as any[]) {
        console.log(`${String(r.name || r.card_id).padEnd(34)} ${String(r.set_code || "").padEnd(6)} ${String(r.finish).padEnd(8)} Mystore ${r.mystore}  eget ${r.eget}`);
      }
      break;
    }
    case "lagerhull": {
      // Kjøpsordrer som ble åpnet på nytt etter innlegging, før feilen ble
      // rettet. Uten --rett vises de bare. Med --rett holder de kvoten igjen,
      // og «Legg inn i beholdningen» dukker opp på ordren i admin.
      const { ordrerMedLagerhull, holdKvoteIgjen } = await import("./quota.js");
      const rett = process.argv.includes("--rett");
      const ordrer = await ordrerMedLagerhull();
      if (!ordrer.length) {
        console.log("Ingen kjøpsordrer med lagerhull.");
        break;
      }
      for (const o of ordrer) {
        console.log(`${o.order_no.padEnd(10)} status ${o.status.padEnd(9)} lagt inn ${o.kvote_frigitt_at}`);
        if (rett) await holdKvoteIgjen(o.id);
      }
      console.log(rett
        ? `\n${ordrer.length} ordre(r) holder kvoten igjen. Åpne dem i admin og trykk «Legg inn i beholdningen».`
        : `\n${ordrer.length} ordre(r). Kjør «npm run lagerhull -- --rett» for å rette dem.`);
      break;
    }
    case "hvorfor":
      await hvorfor(process.argv.slice(3).join(" "));
      break;
    case "kupp": {
      // Står den av i admin, skal jobben si fra og gå ut uten feil —
      // ellers ville cron sendt deg en e-post hver natt om at den nektet.
      const oppsett = await hentKuppOppsett();
      if (!oppsett.aktiv) {
        console.log("Kuppjakten er slått av i admin. Hopper over.");
        break;
      }
      await kjørKuppjakt();
      break;
    }
    case "expire":
      console.log(`${await utløpGamleOrdrer()} ordrer utløpt.`);
      break;
    case "sett-kurs": {
      const kurs = Number(process.argv[3]);
      if (!Number.isFinite(kurs) || kurs <= 0) throw new Error("Oppgi en kurs, f.eks. 10.6");
      await settSetting("usd_nok", kurs);
      console.log(`USD/NOK satt til ${kurs}`);
      break;
    }
    default:
      console.log("Bruk: kupp | import | sett | mystore | gjett | helse | hvorfor <kortnavn> | lager-fra-mystore | lageravvik | lagerhull [--rett] | analyser [settkode…] | skrivefeil | rydd | reindeks | seed | expire | sett-kurs <tall>");
  }
} catch (feil) {
  console.error(feil);
  if (UTEN_TILSYN.has(kommando)) {
    const r = await varsleJobbfeil(kommando, feil);
    if (!r.sendt) console.error(`Klarte ikke varsle på e-post: ${r.grunn}`);
  }
  process.exit(1);
}

process.exit(0);
