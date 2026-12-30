import { createClient, type Client } from "@libsql/client";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HER = dirname(fileURLToPath(import.meta.url));

let klient: Client | null = null;

export function db(): Client {
  if (klient) return klient;
  const url = process.env.DATABASE_URL || "file:./korthaien-kjop.db";
  klient = createClient({
    url,
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  });
  return klient;
}

export async function migrate(): Promise<void> {
  const rå = readFileSync(join(HER, "schema.sql"), "utf8");
  // Kommentarene fjernes før vi splitter. En semikolon inne i en kommentar
  // ville ellers delt setningen i to, og feilen («incomplete input») peker
  // ingen steder i nærheten av årsaken.
  const sql = rå
    .split("\n")
    .map((l) => {
      const i = l.indexOf("--");
      return i === -1 ? l : l.slice(0, i);
    })
    .join("\n");
  const setninger = sql
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

  // Rekkefølgen er viktig. Tabellene først, så kolonner som er kommet til
  // senere, og indeksene til slutt — en indeks på en kolonne som ennå ikke
  // er lagt til feiler, og CREATE TABLE IF NOT EXISTS rører ikke en tabell
  // som allerede finnes.
  const indekser = setninger.filter((s) => /^CREATE\s+(UNIQUE\s+)?INDEX/i.test(s));
  const resten = setninger.filter((s) => !indekser.includes(s));

  for (const s of resten) await db().execute(s);
  await leggTilNyeKolonner();
  for (const s of indekser) await db().execute(s);
  // Nye kolonner er tomme til de fylles. Uten dette ville dobbeltsidige kort
  // fortsatt bomme, og feilen ville vært usynlig — kolonnen finnes jo.
  await fyllForsidenavn();
  await kortSettnavn();
  const { sikreLagersaldo } = await import("./lagersaldo.js");
  await sikreLagersaldo();
  // Ordrer som alt var gjort opp da frysingen kom, fryses slik de står nå.
  if (fryseOppgjorte) {
    fryseOppgjorte = false;
    // Én setning for alle, så oppstarten ikke venter på hundrevis av runder.
    const { KJØP_SORTERING: SORTERING } = await import("./orders.js");
    const kol = (await db().execute("PRAGMA table_info(order_lines)")).rows
      .map((r: any) => String(r.name)).filter((n) => n !== "lager_condition" && n !== "lager_fordeling");
    const felt = kol.map((n) => `'${n}', ${n}`).join(", ");
    await db().execute(`
      UPDATE orders SET kundevisning_json = json_object(
        'total_ore', COALESCE(total_ore, 0), 'total_nok', total_nok,
        'linjer', json(COALESCE((
          SELECT json_group_array(json_object(${felt}))
            FROM (SELECT * FROM order_lines WHERE order_id = orders.id AND fjernet_at IS NULL ORDER BY ${SORTERING})
        ), '[]')))
       WHERE credit_sent_at IS NOT NULL AND kundevisning_json IS NULL`);
  }
}

// Kolonner lagt til etter at noen allerede har en database i drift.
let fryseOppgjorte = false;
async function leggTilNyeKolonner(): Promise<void> {
  const kolonner = async (tabell: string) => {
    const r = await db().execute(`PRAGMA table_info(${tabell})`);
    return new Set(r.rows.map((x: any) => String(x.name)));
  };

  const cards = await kolonner("cards");
  if (cards.size && !cards.has("front_norm")) {
    await db().execute("ALTER TABLE cards ADD COLUMN front_norm TEXT");
  }
  if (cards.size && !cards.has("back_norm")) {
    await db().execute("ALTER TABLE cards ADD COLUMN back_norm TEXT");
  }
  if (cards.size && !cards.has("variant")) {
    await db().execute("ALTER TABLE cards ADD COLUMN variant TEXT NOT NULL DEFAULT 'vanlig'");
  }

  const kat = await kolonner("mystore_categories");
  if (kat.size && !kat.has("gjettet")) {
    await db().execute("ALTER TABLE mystore_categories ADD COLUMN gjettet INTEGER NOT NULL DEFAULT 0");
  }
  if (kat.size && !kat.has("forslag")) {
    await db().execute("ALTER TABLE mystore_categories ADD COLUMN forslag TEXT");
  }

  // Kortopplysninger for produktside og filtre. Fylles først ved neste
  // Scryfall-import — kolonnene står tomme til da, og ingenting avhenger av
  // dem, så siden virker som før i mellomtiden.
  const intKol = await kolonner("salg_intervaller");
  if (intKol.size && !intKol.has("faktor")) {
    await db().execute("ALTER TABLE salg_intervaller ADD COLUMN faktor REAL");
  }
  if (intKol.size && !intKol.has("avrunding")) {
    await db().execute("ALTER TABLE salg_intervaller ADD COLUMN avrunding TEXT");
  }

  const kortKol = await kolonner("cards");
  for (const [navn, type] of [
    ["type_line", "TEXT"], ["oracle_text", "TEXT"], ["mana_cost", "TEXT"],
    ["cmc", "REAL"], ["colors", "TEXT"], ["color_identity", "TEXT"],
    ["power", "TEXT"], ["toughness", "TEXT"], ["loyalty", "TEXT"],
    ["keywords", "TEXT"], ["artist", "TEXT"], ["legalities", "TEXT"],
    ["reserved", "INTEGER NOT NULL DEFAULT 0"],
    ["er_token", "INTEGER NOT NULL DEFAULT 0"],
    ["er_serialized", "INTEGER NOT NULL DEFAULT 0"],
    ["er_display", "INTEGER NOT NULL DEFAULT 0"],
    ["er_scroll", "INTEGER NOT NULL DEFAULT 0"],
    // Cardmarket-pris i euro fra Scryfall. Brukes bare til anslag (lagersalg),
    // ikke til butikkens eller kjøpslistas priser.
    ["eur", "REAL"],
    ["eur_foil", "REAL"],
  ] as const) {
    if (kortKol.size && !kortKol.has(navn)) {
      await db().execute(`ALTER TABLE cards ADD COLUMN ${navn} ${type}`);
    }
  }

  const settKol = await kolonner("sets");
  if (settKol.size && !settKol.has("parent_code")) {
    await db().execute("ALTER TABLE sets ADD COLUMN parent_code TEXT");
  }

  if (settKol.size && !settKol.has("visningsnavn")) {
    await db().execute("ALTER TABLE sets ADD COLUMN visningsnavn TEXT");
  }

  const settRegler = await kolonner("set_rules");
  const regler = await kolonner("set_rules");
  if (regler.size && !regler.has("wanted_foil")) {
    await db().execute("ALTER TABLE set_rules ADD COLUMN wanted_foil INTEGER NOT NULL DEFAULT 0");
  }
  // Høyeste samlernummer i standardsettet. Tomt betyr at settet ikke har et
  // grunnsett verdt å summere — Commander-sett og Art Series, for eksempel.
  if (regler.size && !regler.has("grunnsett_til")) {
    await db().execute("ALTER TABLE set_rules ADD COLUMN grunnsett_til INTEGER");
  }

  const lenker = await kolonner("mystore_links");
  if (lenker.size && !lenker.has("kilde")) {
    await db().execute("ALTER TABLE mystore_links ADD COLUMN kilde TEXT");
  }

  const lager = await kolonner("mystore_stock");
  if (lager.size && !lager.has("product_name")) {
    await db().execute("ALTER TABLE mystore_stock ADD COLUMN product_name TEXT");
  }
  if (lager.size && !lager.has("category")) {
    await db().execute("ALTER TABLE mystore_stock ADD COLUMN category TEXT");
  }
  // Din egen utsalgspris, i øre. Står tom til neste lagersynk har kjørt.
  if (lager.size && !lager.has("pris_ore")) {
    await db().execute("ALTER TABLE mystore_stock ADD COLUMN pris_ore INTEGER");
  }
  if (lager.size && !lager.has("inn_at")) {
    await db().execute("ALTER TABLE mystore_stock ADD COLUMN inn_at TEXT");
    // Første gang: når kortet sist kom inn i lagerboken. Kort som har kommet
    // inn i Mystore etter september, får tidspunktet ved neste synk der
    // antallet øker.
    await db().execute(`UPDATE mystore_stock SET inn_at = (
      SELECT MAX(b.created_at) FROM lager_bevegelser b
       WHERE b.card_id = mystore_stock.card_id AND b.finish = mystore_stock.finish AND b.antall > 0)`);
  }

  // Beløp gikk fra hele kroner til øre. De gamle kolonnene blir stående —
  // de er NOT NULL, og å bygge om tabellen for å bli kvitt dem er ikke verdt
  // risikoen. De fylles fortsatt med avrundede kroner.
  const linjer = await kolonner("order_lines");
  if (linjer.size && !linjer.has("unit_ore")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN unit_ore INTEGER NOT NULL DEFAULT 0");
    await db().execute("UPDATE order_lines SET unit_ore = unit_nok * 100");
  }

  // Egen kjøpsandel per sett. Uten den måtte du regnet baklengs i trappen —
  // 80 % av markedsprisen med en global sats på 70 blir NM 114 i trappen, og
  // det er ingen som klarer å lese ut av et grensesnitt.
  if (regler.size && !regler.has("buy_pct")) {
    await db().execute("ALTER TABLE set_rules ADD COLUMN buy_pct REAL");
  }

  const linjer2 = await kolonner("order_lines");
  if (linjer2.size && !linjer2.has("unit_ore_start")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN unit_ore_start INTEGER NOT NULL DEFAULT 0");
    await db().execute("UPDATE order_lines SET unit_ore_start = unit_ore");
  }
  if (linjer2.size && !linjer2.has("condition_start")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN condition_start TEXT");
    await db().execute("UPDATE order_lines SET condition_start = condition");
  }

  if (linjer2.size && !linjer2.has("rarity")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN rarity TEXT");
    await db().execute(`UPDATE order_lines SET rarity =
      (SELECT c.rarity FROM cards c WHERE c.id = order_lines.card_id)`);
  }
  if (linjer2.size && !linjer2.has("set_name_start")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN set_name_start TEXT");
  }
  if (linjer2.size && !linjer2.has("kilde")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN kilde TEXT NOT NULL DEFAULT 'kunde'");
  }
  if (linjer2.size && !linjer2.has("fjernet_at")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN fjernet_at TEXT");
  }
  // Tilstanden kortet legges på lager med, når den avviker fra det kunden
  // fikk betalt for. Kunden merker gjerne alt EX for sikkerhets skyld; du
  // betaler EX, men legger dem inn som NM. Tom = samme som condition.
  if (linjer2.size && !linjer2.has("lager_condition")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN lager_condition TEXT");
  }
  // Fordeling på flere tilstander når kortene på én linje ikke er like gode,
  // f.eks. {"NM":3,"EX":1}. Bare for lageret — kunden og beløpet berøres ikke.
  if (linjer2.size && !linjer2.has("lager_fordeling")) {
    await db().execute("ALTER TABLE order_lines ADD COLUMN lager_fordeling TEXT");
  }
  const fraktKol = await kolonner("frakt_alternativer");
  if (fraktKol.size && !fraktKol.has("soner")) {
    await db().execute("ALTER TABLE frakt_alternativer ADD COLUMN soner TEXT NOT NULL DEFAULT 'NO'");
  }
  // Høyeste ordreverdi alternativet vises for (øre). NULL = ingen grense.
  if (fraktKol.size && !fraktKol.has("maks_ore")) {
    await db().execute("ALTER TABLE frakt_alternativer ADD COLUMN maks_ore INTEGER");
  }
  if (fraktKol.size && !fraktKol.has("bring_produkt")) {
    await db().execute("ALTER TABLE frakt_alternativer ADD COLUMN bring_produkt TEXT");
  }
  if (fraktKol.size && !fraktKol.has("bring_oppsett")) {
    await db().execute("ALTER TABLE frakt_alternativer ADD COLUMN bring_oppsett TEXT");
  }
  // Ordre sendt ut av Norge: eksport, uten norsk mva på frakt og varer.
  const salgKol = await kolonner("salgsordrer");
  if (salgKol.size && !salgKol.has("eksport")) {
    await db().execute("ALTER TABLE salgsordrer ADD COLUMN eksport INTEGER NOT NULL DEFAULT 0");
  }
  // Språket kunden handlet på; styrer språket i e-postene om ordren.
  if (salgKol.size && !salgKol.has("sprak")) {
    await db().execute("ALTER TABLE salgsordrer ADD COLUMN sprak TEXT NOT NULL DEFAULT 'no'");
  }
  // Fraktetikett fra Bring (bring.ts).
  for (const [k, t] of [["bring_etikett_url", "TEXT"], ["bring_sendingsnr", "TEXT"], ["bring_test", "INTEGER"]]) {
    if (salgKol.size && !salgKol.has(k)) await db().execute(`ALTER TABLE salgsordrer ADD COLUMN ${k} ${t}`);
  }
  const besokKol = await kolonner("besok");
  if (besokKol.size && !besokKol.has("land")) await db().execute("ALTER TABLE besok ADD COLUMN land TEXT");
  if (besokKol.size && !besokKol.has("enhet")) await db().execute("ALTER TABLE besok ADD COLUMN enhet TEXT");
  if (besokKol.size && !besokKol.has("nett")) await db().execute("ALTER TABLE besok ADD COLUMN nett TEXT");
  if (besokKol.size && !besokKol.has("datasenter")) {
    await db().execute("ALTER TABLE besok ADD COLUMN datasenter INTEGER NOT NULL DEFAULT 0");
  }
  // Ordren slik kunden så den da kreditten ble gitt (orders.ts, frysKundevisning).
  const ordreKol = await kolonner("orders");
  if (ordreKol.size && !ordreKol.has("kundevisning_json")) {
    await db().execute("ALTER TABLE orders ADD COLUMN kundevisning_json TEXT");
    fryseOppgjorte = true;
  }

  const ordre = await kolonner("orders");
  if (ordre.size && !ordre.has("salgsverdi_ore")) {
    await db().execute("ALTER TABLE orders ADD COLUMN salgsverdi_ore INTEGER");
  }
  if (ordre.size && !ordre.has("total_ore")) {
    await db().execute("ALTER TABLE orders ADD COLUMN total_ore INTEGER NOT NULL DEFAULT 0");
    await db().execute("UPDATE orders SET total_ore = total_nok * 100");
  }
  // Det kunden ble forespeilet, frosset ved innsending. unit_ore endrer seg
  // når du justerer tilstand ved mottak, og uten disse ville vi ikke lenger
  // kunne si hva avviket besto i.
  // Når kortene faktisk er lagt inn i Mystore, og kvoten derfor kan slippes.
  //
  // Dette var før bundet til oppgjøret: gjorde du opp, var kvoten fri. Men
  // oppgjøret skjer når kunden skal ha pengene sine, og innleggingen skjer
  // når du rekker det. I mellomrommet var kortene verken i beholdningen
  // eller reservert, og da kunne de samme kortene loves bort på nytt.
  //
  // Backfillen står inne i grenen som lager kolonnen, så den går én gang.
  // Kjørte den hver oppstart, ville den frigitt enhver ordre du nettopp har
  // gjort opp og ikke rukket å legge inn — altså selve feilen vi retter.
  if (ordre.size && !ordre.has("kvote_frigitt_at")) {
    await db().execute("ALTER TABLE orders ADD COLUMN kvote_frigitt_at TEXT");
    // Alt som allerede er ute av løpet regnes som frigitt. Uten dette ville
    // hver eneste historiske ordre begynt å reservere kvote i natt.
    await db().execute(
      `UPDATE orders
          SET kvote_frigitt_at = COALESCE(credit_sent_at, received_at, created_at)
        WHERE status IN ('stocked', 'cancelled', 'expired')`
    );
  }
  if (ordre.size && !ordre.has("quoted_ore")) {
    await db().execute("ALTER TABLE orders ADD COLUMN quoted_ore INTEGER NOT NULL DEFAULT 0");
    await db().execute("UPDATE orders SET quoted_ore = total_ore");
  }
  if (ordre.size && !ordre.has("vilkar_godtatt")) {
    await db().execute("ALTER TABLE orders ADD COLUMN vilkar_godtatt TEXT");
  }
  // Rabattkoden lages manuelt i Mystore og limes inn her. Når den er sendt,
  // er credit_sent_at satt — det er dét som skiller «mottatt» fra «gjort opp».
  if (ordre.size && !ordre.has("discount_code")) {
    await db().execute("ALTER TABLE orders ADD COLUMN discount_code TEXT");
  }
  if (ordre.size && !ordre.has("credit_sent_at")) {
    await db().execute("ALTER TABLE orders ADD COLUMN credit_sent_at TEXT");
  }
  if (ordre.size && !ordre.has("credit_note")) {
    await db().execute("ALTER TABLE orders ADD COLUMN credit_note TEXT");
  }
  // Annonsen kunden kom fra (se annonse.ts). Bare til statistikk.
  if (ordre.size && !ordre.has("annonse")) {
    await db().execute("ALTER TABLE orders ADD COLUMN annonse TEXT");
  }

  // Manuell pris var først et kronebeløp for Near Mint. Det viste seg tyngre
  // å vedlikeholde enn en dollarpris hentet fra en butikk, siden kronebeløpet
  // må regnes om for hånd hver gang kursen flytter seg. Vi bygger tabellen om
  // og regner de gamle radene tilbake til dollar.
  const priser = await kolonner("card_prices");
  if (priser.size && priser.has("nm_ore") && !priser.has("usd")) {
    const s = await hentSettings();
    const deler = s.usd_nok * (s.buy_pct / 100) * 100;
    await db().execute(`CREATE TABLE card_prices_ny (
      card_id TEXT NOT NULL,
      finish TEXT NOT NULL CHECK (finish IN ('nonfoil','foil')),
      usd REAL NOT NULL,
      kilde TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (card_id, finish))`);
    await db().execute({
      sql: `INSERT INTO card_prices_ny (card_id, finish, usd, kilde, updated_at)
            SELECT card_id, finish, nm_ore / ?, note, updated_at FROM card_prices WHERE nm_ore > 0`,
      args: [deler || 1],
    });
    await db().execute("DROP TABLE card_prices");
    await db().execute("ALTER TABLE card_prices_ny RENAME TO card_prices");
  }

  // Kuppjakten. Egne tabeller og ikke kolonner på cards, fordi dette er
  // opplysninger om andre butikker — ikke om kortene.
  await db().execute(`CREATE TABLE IF NOT EXISTS kupp_sjekk (
    card_id TEXT NOT NULL,
    finish TEXT NOT NULL,
    sist_sjekket TEXT,
    siste_status TEXT,
    PRIMARY KEY (card_id, finish))`);

  // Dine egne priser der de spriker fra salgsprisen din. Avviket er
  // fortegnsbærende: positivt = priset for lavt, negativt = for høyt.
  // Kort du har huket av i arbeidslista. Prisen lagres med, så merket
  // bare gjelder den prisen — endrer den seg, er det en ny vurdering.
  await db().execute(`CREATE TABLE IF NOT EXISTS kupp_rettet (
    card_id TEXT NOT NULL,
    finish TEXT NOT NULL,
    pris_ore INTEGER NOT NULL,
    rettet_at TEXT NOT NULL,
    PRIMARY KEY (card_id, finish))`);

  await db().execute(`CREATE TABLE IF NOT EXISTS kupp_egen (
    card_id TEXT NOT NULL,
    finish TEXT NOT NULL,
    url TEXT NOT NULL,
    tittel TEXT,
    pris_ore INTEGER NOT NULL,
    salg_ore INTEGER NOT NULL,
    marked_ore INTEGER,
    condition TEXT,
    collector_number TEXT,
    antall INTEGER,
    avvik_pct INTEGER NOT NULL,
    usikker INTEGER NOT NULL DEFAULT 0,
    forst_sett TEXT NOT NULL,
    sist_sett TEXT NOT NULL,
    borte_at TEXT,
    PRIMARY KEY (card_id, finish, url))`);

  await db().execute(
    "CREATE INDEX IF NOT EXISTS idx_kupp_egen ON kupp_egen (borte_at, avvik_pct)"
  );

  await db().execute(`CREATE TABLE IF NOT EXISTS kupp_treff (
    card_id TEXT NOT NULL,
    finish TEXT NOT NULL,
    shop TEXT NOT NULL,
    url TEXT NOT NULL,
    shop_name TEXT,
    tittel TEXT,
    pris_ore INTEGER NOT NULL,
    frakt_ore INTEGER,
    condition TEXT,
    collector_number TEXT,
    in_stock INTEGER,
    salg_ore INTEGER NOT NULL,
    marked_ore INTEGER,
    avvik_pct INTEGER NOT NULL,
    usikker INTEGER NOT NULL DEFAULT 0,
    forst_sett TEXT NOT NULL,
    sist_sett TEXT NOT NULL,
    borte_at TEXT,
    PRIMARY KEY (card_id, finish, shop, url))`);

  await db().execute(
    "CREATE INDEX IF NOT EXISTS idx_kupp_avvik ON kupp_treff (borte_at, avvik_pct DESC)"
  );

  // Ett øyeblikksbilde av lageret per dag. Egen tabell og ikke kolonner,
  // fordi dette er den eneste serien i basen som skal vokse for alltid.
  // Datoen er nøkkel: kjører synken to ganger samme dag, skal den siste
  // gjelde og ikke bli et ekstra punkt i kurven.
  await db().execute(`CREATE TABLE IF NOT EXISTS lager_historikk (
    dato TEXT PRIMARY KEY,
    antall INTEGER NOT NULL DEFAULT 0,
    antall_foil INTEGER NOT NULL DEFAULT 0,
    verdi_ore INTEGER NOT NULL DEFAULT 0,
    verdi_foil_ore INTEGER NOT NULL DEFAULT 0,
    butikk_kort INTEGER NOT NULL DEFAULT 0,
    butikk_ore INTEGER NOT NULL DEFAULT 0,
    malt_at TEXT)`);

  // Salgsordrene ble lagt inn for rapportene før kassen fantes. Kolonnene
  // kassen trenger, kommer til her for databaser som allerede har tabellen.
  const so = await kolonner("salgsordrer");
  if (so.size) {
    const nye: [string, string][] = [
      ["kunde_id", "INTEGER"], ["telefon", "TEXT"], ["adresse", "TEXT"], ["postnr", "TEXT"],
      ["poststed", "TEXT"], ["land", "TEXT"], ["frakt_id", "INTEGER"], ["frakt_navn", "TEXT"],
      ["frakt_ore", "INTEGER NOT NULL DEFAULT 0"], ["varer_ore", "INTEGER NOT NULL DEFAULT 0"],
      ["kreditt_ore", "INTEGER NOT NULL DEFAULT 0"], ["stripe_ore", "INTEGER NOT NULL DEFAULT 0"],
      ["stripe_session", "TEXT"], ["stripe_betaling", "TEXT"], ["utloper_at", "TEXT"], ["antall_kort", "INTEGER NOT NULL DEFAULT 0"],
      ["pakket_at", "TEXT"], ["sendt_at", "TEXT"], ["kansellert_at", "TEXT"], ["sporingsnr", "TEXT"],
      ["kunde_notat", "TEXT"], ["admin_notat", "TEXT"],
      ["rabattkode", "TEXT"], ["rabatt_ore", "INTEGER NOT NULL DEFAULT 0"], ["gavekort_ore", "INTEGER NOT NULL DEFAULT 0"],
      ["mva_varer_ore", "INTEGER NOT NULL DEFAULT 0"],
      ["betalingsmate", "TEXT"], ["vipps_ref", "TEXT"], ["ventende_retting", "TEXT"],
      ["annonse", "TEXT"],
    ];
    for (const [navn, type] of nye) {
      if (!so.has(navn)) await db().execute(`ALTER TABLE salgsordrer ADD COLUMN ${navn} ${type}`);
    }
  }

  if (lager.size) await ryddFeilkoblinger();

  const st = await kolonner("sets");
  if (st.size && !st.has("set_type")) await db().execute("ALTER TABLE sets ADD COLUMN set_type TEXT");
  // Antall kort i selve settet slik det er trykket (ONE: 271), uten
  // showcase, borderless og andre varianter som card_count teller med (479).
  if (st.size && !st.has("printed_size")) await db().execute("ALTER TABLE sets ADD COLUMN printed_size INTEGER");
  if (st.size && !st.has("ikon")) await db().execute("ALTER TABLE sets ADD COLUMN ikon TEXT");

  // Rettelser varsles nå i «sendt»-e-posten i stedet for i en egen. De som
  // fantes fra før, fikk sin e-post da de ble gjort.
  const sj = await kolonner("salgsordre_justeringer");
  if (sj.size && !sj.has("linjer_json")) await db().execute("ALTER TABLE salgsordre_justeringer ADD COLUMN linjer_json TEXT");
  if (sj.size && !sj.has("varslet_at")) {
    await db().execute("ALTER TABLE salgsordre_justeringer ADD COLUMN varslet_at TEXT");
    await db().execute("UPDATE salgsordre_justeringer SET varslet_at = created_at");
  }

  const sl = await kolonner("salgsordre_linjer");
  if (sl.size && !sl.has("produkt_id")) await db().execute("ALTER TABLE salgsordre_linjer ADD COLUMN produkt_id INTEGER");
  if (sl.size && !sl.has("mva")) await db().execute("ALTER TABLE salgsordre_linjer ADD COLUMN mva INTEGER NOT NULL DEFAULT 0");

  const pr = await kolonner("produkter");
  if (pr.size && !pr.has("foil")) await db().execute("ALTER TABLE produkter ADD COLUMN foil INTEGER NOT NULL DEFAULT 0");
  if (pr.size && !pr.has("antall_kort")) await db().execute("ALTER TABLE produkter ADD COLUMN antall_kort INTEGER");

  // Ordrer betalt før rapportene gikk over til pengebeløpet: delvis betalt
  // med kreditt, men ført med hele ordresummen. Engangs i praksis — etterpå
  // er summen lik stripe_ore og raden treffes ikke igjen.
  if ((await kolonner("salgsordrer")).has("uten_mva_ore")) {
    await db().execute(`UPDATE salgsordrer
      SET med_mva_ore = MIN(frakt_ore, stripe_ore), uten_mva_ore = stripe_ore - MIN(frakt_ore, stripe_ore)
      WHERE betalt_at IS NOT NULL AND kreditt_ore > 0
        AND uten_mva_ore + med_mva_ore = varer_ore + frakt_ore`);
  }

  const ku = await kolonner("kunder");
  if (ku.size && !ku.has("epost_bekreftet_at")) {
    await db().execute("ALTER TABLE kunder ADD COLUMN epost_bekreftet_at TEXT");
  }
  for (const [navn, type] of [
    ["kilde", "TEXT NOT NULL DEFAULT 'konto'"], ["nyhetsbrev", "INTEGER NOT NULL DEFAULT 0"],
    ["mystore_ordrer", "INTEGER"], ["mystore_ordreverdi_ore", "INTEGER"], ["mystore_sist_inne", "TEXT"],
    // Når kunden sist sa ja eller nei til nyhetsbrev — dokumentasjon på samtykket.
    ["nyhetsbrev_endret_at", "TEXT"],
  ] as const) {
    if (ku.size && !ku.has(navn)) await db().execute(`ALTER TABLE kunder ADD COLUMN ${navn} ${type}`);
  }

  const um = await kolonner("mystore_unmatched");
  if (um.size && !um.has("category")) {
    await db().execute("ALTER TABLE mystore_unmatched ADD COLUMN category TEXT");
  }
  if (um.size && !um.has("set_code")) {
    await db().execute("ALTER TABLE mystore_unmatched ADD COLUMN set_code TEXT");
  }
}

// Fyller front_norm og back_norm for kort som mangler dem. Kjøres av
// migreringen og av `npm run reindeks`, så du slipper en full import.
// Universes Beyond-sett heter «Magic: The Gathering | Star Trek» hos
// Scryfall (eller «Magic: The Gathering—FINAL FANTASY»). Da havner de under
// M i alle lister, og navnet er langt overalt. Får de ikke et visningsnavn
// fra deg, får de det her: navnet uten «Magic: The Gathering» foran.
// Settet du har gitt et navn selv, røres ikke.
export async function kortSettnavn(): Promise<number> {
  const r = await db().execute(`
    UPDATE sets SET visningsnavn = trim(ltrim(substr(name, 21), ' |—–-:'))
     WHERE (visningsnavn IS NULL OR visningsnavn = '')
       AND name LIKE 'Magic: The Gathering%'
       AND length(trim(ltrim(substr(name, 21), ' |—–-:'))) > 0`);
  return r.rowsAffected || 0;
}

export async function fyllForsidenavn(logg: (s: string) => void = () => {}): Promise<number> {
  const r = await db().execute(
    `SELECT id, name FROM cards
      WHERE name LIKE '%//%' AND (front_norm IS NULL OR back_norm IS NULL)`
  );
  if (!r.rows.length) return 0;
  logg(`  ${r.rows.length} dobbeltsidige kort får for- og baksidenavn…`);
  const rader = r.rows.map((x: any) => {
    const deler = String(x.name).split("//");
    return {
      sql: "UPDATE cards SET front_norm = ?, back_norm = ? WHERE id = ?",
      args: [
        normaliser(deler[0]),
        deler[1] ? normaliser(deler[1]) : null,
        String(x.id),
      ],
    };
  });
  for (let i = 0; i < rader.length; i += 300) await db().batch(rader.slice(i, i + 300), "write");
  return rader.length;
}

// ── innstillinger ────────────────────────────────────────────────────────────
export type Ladder = Record<string, number>;
export type SalgTrinn = { fra_ore: number; EX: number; VG: number; G: number };

export const CONDITIONS = ["NM", "EX", "VG", "G"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const CONDITION_NAVN: Record<Condition, string> = {
  NM: "Near Mint",
  EX: "Excellent",
  VG: "Very Good",
  G: "Good",
};

export type Settings = {
  usd_nok: number;
  // EUR/NOK fra Norges Bank, bare til euroanslaget i den engelske kassen.
  eur_nok: number;
  buy_pct: number;
  // Begge beløpene er i øre. Se beregnØre i pricing.ts.
  min_buy_ore: number;
  min_order_ore: number;
  // Minste markedspris i dollar, per sjeldenhet. Under denne kjøpes kortet
  // ikke i det hele tatt. Terskelen ligger på markedsprisen og ikke på
  // utbetalingen, så den ikke flytter seg når du endrer kjøpsandelen.
  min_usd: Record<string, number>;
  // Salgssiden. Egen trapp, fordi den tjener motsatt formål av kjøpstrappen:
  // den bestemmer hvor mye mindre du tar, ikke hvor mye mindre du betaler.
  salg_trapp: Record<string, number>;
  // Salgstrappen i trinn etter NM-prisen i butikken (øre), som hos Card
  // Kingdom: dyre kort i dårligere tilstand holder mer av verdien. Første
  // trinn starter på 0. Avløser salg_trapp, som står igjen bare for å kunne
  // leses av eldre kode.
  salg_trinn: SalgTrinn[];
  // Brukes på kort som er dyrere enn alle intervallene. 1,0 er markedspris.
  salg_faktor: number;
  // Avrunding i øre. 100 gir hele kroner.
  salg_avrunding: number;
  // Laveste salgspris (øre) for rare og mythic, i alle tilstander. Ellers
  // drar trappen et 10-kroners rarekort ned til 8, 7 og 5 kr.
  salg_min_rare_ore: number;
  // Samme for common og uncommon.
  salg_min_common_ore: number;
  // Avsender på fraktetiketter fra Bring, og om bestillingene er test.
  avsender_navn: string;
  avsender_adresse: string;
  avsender_postnr: string;
  avsender_poststed: string;
  avsender_telefon: string;
  avsender_epost: string;
  bring_test: boolean;
  // Engelsk i butikken: av til du slår det på. Admin kan forhåndsvise med ?lang=en.
  engelsk_aktiv: boolean;
  default_conditions: Condition[];
  default_ladder: Ladder;
  order_expiry_days: number;
  ship_to: string;
  // Butikkens utseende. Ligger her og ikke i nettleseren: det er butikkens
  // utseende, ikke den enkeltes. Temaene er definert i admin/src/styles.css.
  tema: string;
  // Settene i raden på forsiden. Tom liste betyr «følg de nyeste
  // automatisk» — og det er det den skal gjøre, så ingen trenger å huske å
  // bytte den.
  forside_sett: string[];
  // Toppbildet på forsiden: bildet, en tekst du skriver selv, hvor teksten
  // står, og eventuelt settet et trykk fører til (se toppbanner.ts).
  toppbanner: {
    bilde_id: number | null;
    tekst?: string | null;
    tekst_en?: string | null;
    plassering?: "hjorne" | "knapp";
    sett?: string | null;
    aktiv: boolean;
  } | null;
  // Foretaket. Staar paa returssiden og i kassen, og skal kunne rettes uten
  // en utrulling — et organisasjonsnummer i koden er et som ingen finner.
  firmanavn: string;
  org_nr: string;
  // Hvem som betaler returfrakten naar kunden angrer. Loven lar deg velge,
  // men du maa si det paa forhaand: sier du ingenting, maa du dekke den selv.
  retur_frakt: "kunde" | "butikk";
  // Hva en MTGO-tix gir i butikkreditt. Tix byttes online etter avtale;
  // siden i butikken viser prisen og regner ut kreditten.
  tix_kreditt_ore: number;
  // Dagen den nye butikken tok over (ÅÅÅÅ-MM-DD). Står den, sier
  // innloggingen at kunder fra før må velge nytt passord første gang.
  overgang_dato: string;
  // Sealed og komplette sett i butikken. Slått av, forsvinner menyen,
  // forsiden og sidene for dem.
  vis_sealed: boolean;
  // Landingssiden under overgangen: kundene ser bare den, admin ser butikken.
  stengt: { aktiv: boolean; tittel?: string; tekst?: string } | null;
  // Settes av overgangsknappen. Da leser butikken lagerboken (se lager.ts).
  lagerkilde: "mystore" | "bok";
  // Etter overgangen: konto kreves for å handle og for å sende inn kort.
  krev_konto: boolean;
  // Komplette sett prises automatisk: enkeltvis minus denne prosenten,
  // avrundet til nærmeste …49/…99. null = fast pris på hvert produkt.
  komplettsett_rabatt_pct: number | null;
};

const STANDARD: Settings = {
  usd_nok: 9.33,
  eur_nok: 11.7,
  buy_pct: 70,
  // Ingen bunn per kort. Er kortet verdt ti øre, får kunden ti øre — et kort
  // som vises til 0 kr får kunden til å tro hen blir lurt.
  min_buy_ore: 1,
  // Bunn per ordre. Under denne summen dekker ikke oppgjøret håndteringen.
  min_order_ore: 20000,
  // Ingen terskel som utgangspunkt. Sett common og uncommon til for eksempel
  // 0.5 for å slippe å motta bulk du likevel ikke tjener på å håndtere.
  min_usd: { common: 0, uncommon: 0, rare: 0, mythic: 0 },
  salg_trapp: { NM: 100, EX: 85, VG: 70, G: 55 },
  // Card Kingdoms trinn ($15, $25 og $100), regnet om med faktor 13.
  // Samme stige for vanlige og foil.
  salg_trinn: [
    { fra_ore: 0, EX: 80, VG: 70, G: 50 },
    { fra_ore: 19500, EX: 85, VG: 70, G: 50 },
    { fra_ore: 32500, EX: 85, VG: 75, G: 65 },
    { fra_ore: 130000, EX: 90, VG: 80, G: 70 },
  ],
  salg_faktor: 1.0,
  salg_avrunding: 100,
  salg_min_rare_ore: 1000,
  salg_min_common_ore: 500,
  avsender_navn: "",
  avsender_adresse: "",
  avsender_postnr: "",
  avsender_poststed: "",
  avsender_telefon: "",
  avsender_epost: "",
  bring_test: true,
  engelsk_aktiv: false,
  // NM er standard for alle sett, slik du beskrev.
  default_conditions: ["NM"],
  default_ladder: { NM: 100, EX: 85, VG: 70, G: 55 },
  order_expiry_days: 14,
  ship_to: "Svein Bakke\nLørenvangen 23C\n0585 Oslo\n91774561",
  tema: "dagens",
  forside_sett: [],
  toppbanner: null,
  firmanavn: "KORTHAIEN SVEIN-HARALD BAKKE",
  org_nr: "914503493",
  retur_frakt: "kunde",
  tix_kreditt_ore: 1000,
  overgang_dato: "",
  vis_sealed: true,
  stengt: null,
  lagerkilde: "mystore",
  krev_konto: false,
  komplettsett_rabatt_pct: null,
};

export async function hentSettings(): Promise<Settings> {
  const rader = await db().execute("SELECT key, value FROM settings");
  const ut: any = { ...STANDARD };
  for (const r of rader.rows) {
    const k = String(r.key);
    if (!(k in STANDARD)) continue;
    try {
      ut[k] = JSON.parse(String(r.value));
    } catch {
      ut[k] = r.value;
    }
  }
  return ut as Settings;
}

export async function settSetting(key: keyof Settings, value: unknown): Promise<void> {
  await db().execute({
    sql: "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    args: [key, JSON.stringify(value)],
  });
}

// Ligaturer og særnorske tegn overlever ikke NFD-dekomponering — Æ blir bare
// borte i stedet for «ae». Butikken skriver «Æther Rift» der Scryfall skriver
// «Aether Rift», og uten denne oversettelsen finner de aldri hverandre. Det
// samme gjelder en kunde som skriver kortnavnet slik det står trykt på kortet.
const TEGN: [RegExp, string][] = [
  [/æ/g, "ae"], [/ø/g, "o"], [/å/g, "a"],
  [/œ/g, "oe"], [/ß/g, "ss"], [/đ/g, "d"], [/ð/g, "d"], [/þ/g, "th"],
];

export function normaliser(s: string): string {
  let ut = (s || "").toLowerCase();
  for (const [re, erstatning] of TEGN) ut = ut.replace(re, erstatning);
  return ut
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// Neste nummer i en serie, formatert: K-00034, S-15000. Atomisk — telleren
// økes og leses i samme setning.
export async function nesteNummer(serie: "kjop" | "salg"): Promise<string> {
  const r = await db().execute({
    sql: `UPDATE nummerserier SET neste = neste + 1 WHERE navn = ?
          RETURNING prefiks, neste - 1 AS nr, siffer`,
    args: [serie],
  });
  const x: any = r.rows[0];
  if (!x) throw new Error(`Nummerserien «${serie}» finnes ikke.`);
  return `${x.prefiks}${String(x.nr).padStart(Number(x.siffer) || 0, "0")}`;
}

// Feilkoblinger til displayutgaver og scroll-showcaser. Kjøres ved oppstart,
// etter Scryfall-importen og etter hver Mystore-synk. Flaggene (er_display,
// er_scroll) settes først av importen, så kjøres ryddingen bare ved oppstart,
// kan den komme før flaggene finnes og ikke gjøre noe — det skjedde med
// Gandalf the Grey #658 natten etter at scroll-flagget kom.
export async function ryddFeilkoblinger(): Promise<number> {
  let n = 0;
  // Displaykort som er koblet til noe annet enn en displayutgave (The Wise
  // Mothman landet på showcasen #343). Synken kobler dem riktig neste gang
  // den ser produktet, men ikke alle sett synkes hver natt — derfor ryddes de
  // feilkoblede her også. Manuelle koblinger røres ikke.
  n += (await db().execute(`DELETE FROM mystore_stock
    WHERE lower(product_name) LIKE '%display commander%'
      AND card_id NOT IN (SELECT id FROM cards WHERE er_display = 1)
      AND product_id NOT IN (SELECT product_id FROM mystore_links WHERE card_id IS NOT NULL AND product_id IS NOT NULL)`)).rowsAffected;
  // Samme for scroll-showcase: Gandalf the Grey (showcase #322) landet på
  // scroll-showcasen #658. Uten «scroll» i produktnavnet hører ikke
  // produktet hjemme der.
  n += (await db().execute(`DELETE FROM mystore_stock
    WHERE lower(COALESCE(product_name, '')) NOT LIKE '%scroll%'
      AND card_id IN (SELECT id FROM cards WHERE er_scroll = 1)
      AND product_id NOT IN (SELECT product_id FROM mystore_links WHERE card_id IS NOT NULL AND product_id IS NOT NULL)`)).rowsAffected;
  return n;
}
