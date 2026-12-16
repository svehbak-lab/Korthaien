import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Kunden limte inn vanlige commons og fikk dem «løst» som foil: den vanlige
// utgaven ble ikke kjøpt (under minsteprisen / kvote 0), foilen ble det, og
// bulkoppløsningen falt tilbake på det som var igjen.
const DB = `/tmp/bulkfinish-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;

const { db, migrate, normaliser } = await import("../src/db.ts");
const { parseBulk } = await import("../src/bulk.ts");
const { løsBulk } = await import("../src/catalog.ts");

await migrate();
process.on("exit", () => rmSync(DB, { force: true }));

// Settet kjøper bare foil.
await db().execute({
  sql: "INSERT INTO sets (code,name,released_at,card_count,parent_code) VALUES ('m10','Magic 2010','2009-07-17',300,NULL)",
});
await db().execute({
  sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,wanted_foil,conditions,ladder,buy_pct,updated_at)
        VALUES ('m10',1,0,4,?,?,NULL,'2026-01-01')`,
  args: [JSON.stringify(["NM"]), JSON.stringify({ NM: 100 })],
});
async function kort(id, navn, nr, { nonfoil = 1, foil = 1 } = {}) {
  await db().execute({
    sql: `INSERT INTO cards (id,oracle_id,name,name_norm,front_norm,back_norm,variant,set_code,
                             collector_number,rarity,usd,usd_foil,has_nonfoil,has_foil,image_uri,released_at)
          VALUES (?,?,?,?,NULL,NULL,'vanlig','m10',?,'common',2,5,?,?,NULL,'2009-07-17')`,
    args: [id, navn, navn, normaliser(navn), nr, nonfoil, foil],
  });
}
await kort("elves", "Llanowar Elves", "190");
await kort("bare-foil", "Shiny Promo", "300", { nonfoil: 0, foil: 1 });
// Som Seventh Edition: «339» er den vanlige, «339★» foilen — to kort.
await kort("fjell-vanlig", "Mountain", "339", { nonfoil: 1, foil: 0 });
await kort("fjell-foil", "Mountain", "339★", { nonfoil: 0, foil: 1 });
await kort("bare-vanlig", "Plain Card", "400", { nonfoil: 1, foil: 0 });

const én = async (t) => (await løsBulk(parseBulk(t)))[0];

test("vanlig linje med sett blir ikke foil når vanlig ikke kjøpes", async () => {
  const r = await én("4 Llanowar Elves (M10) 190");
  assert.equal(r.status, "ikke_ønsket");
  assert.equal(r.valg.length, 0);
  assert.match(r.melding, /Kjøpes ikke for øyeblikket/);
});

test("vanlig linje uten sett gir foil bare som forslag, aldri løst", async () => {
  const r = await én("4 Llanowar Elves");
  assert.equal(r.status, "velg");
  assert.equal(r.annenFinish, true);
  assert.equal(r.valg[0].finish, "foil");
});

test("foil-markert linje løses som foil", async () => {
  const r = await én("1 Llanowar Elves (M10) 190 *F*");
  assert.equal(r.status, "løst");
  assert.equal(r.valg[0].finish, "foil");
  assert.equal(r.annenFinish, undefined);
});

test("trykk som bare finnes i foil løses som foil uten markering", async () => {
  const r = await én("1 Shiny Promo (M10) 300");
  assert.equal(r.status, "løst");
  assert.equal(r.valg[0].finish, "foil");
});

test("«339★ *F*» treffer foilkortet med stjerne, ikke det vanlige 339", async () => {
  const r = await én("1 Mountain (M10) 339★ *F*");
  assert.equal(r.status, "løst");
  assert.equal(r.valg[0].card_id, "fjell-foil");
  assert.equal(r.valg[0].finish, "foil");
});

test("«339 *F*» uten stjerne finner foilkortet med samme nummer pluss stjerne", async () => {
  const r = await én("1 Mountain (M10) 339 *F*");
  assert.equal(r.status, "løst");
  assert.equal(r.valg[0].card_id, "fjell-foil");
  assert.equal(r.melding, undefined);
});

test("foil på et trykk som ikke finnes i foil løses aldri av seg selv", async () => {
  const r = await én("1 Plain Card (M10) 400 *F*");
  assert.notEqual(r.status, "løst");
});

test("CSV fra ManaBox matches på sett og samlernummer", async () => {
  const { tolkCsv } = await import("../src/csv.ts");
  const { løsCsv } = await import("../src/catalog.ts");
  const csv = [
    "Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Condition",
    'Llanowar Elves,M10,Magic 2010,190,foil,common,2,1,,near_mint',
    '"Llanowar Elves",M10,Magic 2010,190,normal,common,3,2,,near_mint',
    "Shiny Promo,M10,Magic 2010,300,normal,common,1,3,,lightly_played",
    "Ukjent Kort,XYZ,Ingen,1,normal,common,1,4,,near_mint",
  ].join("\n");
  const { linjer } = tolkCsv(csv);
  assert.equal(linjer.length, 4);
  assert.equal(linjer[0].foil, true);
  assert.equal(linjer[0].qty, 2);
  const r = await løsCsv(linjer);
  assert.equal(r[0].status, "løst");
  assert.equal(r[0].valg[0].finish, "foil");
  // Vanlig kjøpes ikke i dette settet.
  assert.equal(r[1].status, "ikke_ønsket");
  // Bare-foil-trykket er foil uansett hva filen sier.
  assert.equal(r[2].status, "løst");
  assert.equal(r[2].valg[0].finish, "foil");
  assert.equal(r[3].status, "ukjent");
});

test("CSV med semikolon og Deckbox-kolonner", async () => {
  const { tolkCsv } = await import("../src/csv.ts");
  const { linjer } = tolkCsv("Count;Name;Edition;Card Number;Condition;Foil\n4;Llanowar Elves;Magic 2010;190;Near Mint;foil\n");
  assert.equal(linjer.length, 1);
  assert.equal(linjer[0].qty, 4);
  assert.equal(linjer[0].sett, "Magic 2010");
  assert.equal(linjer[0].nummer, "190");
  assert.equal(linjer[0].cond, "NM");
  assert.equal(linjer[0].foil, true);
});
