// Kortrekkefølgen finnes i to former – ORDER BY for databasen og en nøkkel
// for kurven – og de skal aldri gi ulikt svar. Navnene under er valgt fordi
// norsk alfabetisk sortering og databasens tegn-for-tegn gir ulik rekkefølge
// på dem, eller fordi de bryter enkle antakelser (komma, apostrof, Æ, «//»,
// et sett som er starten på et annet).

import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const DB = `/tmp/rekkefolge-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;
process.env.LAGERKILDE = "bok";

const { db, migrate, normaliser, settSetting } = await import("../src/db.ts");
const { KJØP_SORTERING, rekkefølgeNøkkel, sammenlignNøkler } = await import("../src/rekkefolge.ts");
const { lagOrdre, hentOrdre } = await import("../src/orders.ts");
const { tilbudFor } = await import("../src/catalog.ts");

await migrate();
process.on("exit", () => rmSync(DB, { force: true }));
await settSetting("usd_nok", 10);
await settSetting("min_order_ore", 1);

const RADER = [
  ["Zendikar Rising", "nonfoil", "mythic", "Kozilek, Butcher of Truth", "NM"],
  ["Zendikar Rising", "nonfoil", "mythic", "Kozilek's Return", "NM"],
  ["Zendikar", "foil", "rare", "Æther Vial", "EX"],
  ["Zendikar", "nonfoil", "rare", "Aether Vial", "NM"],
  ["Zendikar", "nonfoil", "rare", "Æther Vial", "VG"],
  ["Zendikar", "nonfoil", "rare", "Æther Vial", "NM"],
  ["Zendikar", "nonfoil", "common", "Fire // Ice", "G"],
  ["Zendikar", "nonfoil", null, "_____ Goblin", "NM"],
  ["Zendikar", "nonfoil", "special", "Fire-Belly Changeling", "NM"],
  ["Zendikar", "nonfoil", "uncommon", "Fireball", "EX"],
  ["Æther Revolt", "nonfoil", "rare", "Lim-Dûl's Vault", "NM"],
  ["Alliances", "nonfoil", "rare", "Lim-Dul the Necromancer", "NM"],
];

test("databasen og nøkkelen sorterer likt", async () => {
  await db().execute(`CREATE TABLE _r (set_name TEXT, finish TEXT, rarity TEXT, card_name TEXT, condition TEXT)`);
  for (const r of RADER) await db().execute({ sql: "INSERT INTO _r VALUES (?,?,?,?,?)", args: r });
  const sql = (await db().execute(`SELECT * FROM _r ORDER BY ${KJØP_SORTERING}`)).rows
    .map((x) => `${x.set_name}|${x.finish}|${x.card_name}|${x.condition}`);
  const js = RADER
    .map(([set_name, finish, rarity, card_name, condition]) => ({ set_name, finish, rarity, card_name, condition }))
    .sort((a, b) => sammenlignNøkler(rekkefølgeNøkkel(a), rekkefølgeNøkkel(b)))
    .map((x) => `${x.set_name}|${x.finish}|${x.card_name}|${x.condition}`);
  assert.deepEqual(js, sql);
});

test("regelen: sett, vanlige før foil, raritet, navn, tilstand", () => {
  const n = (set_name, finish, rarity, card_name, condition) =>
    rekkefølgeNøkkel({ set_name, finish, rarity, card_name, condition });
  const før = (a, b) => assert.ok(sammenlignNøkler(a, b) < 0);
  før(n("Zendikar", "foil", "mythic", "A"), n("Zendikar Rising", "nonfoil", "common", "A"));
  før(n("Zendikar", "nonfoil", "common", "Z"), n("Zendikar", "foil", "mythic", "A"));
  før(n("Zendikar", "nonfoil", "mythic", "Z"), n("Zendikar", "nonfoil", "rare", "A"));
  før(n("Zendikar", "nonfoil", "common", "Z"), n("Zendikar", "nonfoil", null, "A"));
  før(n("Zendikar", "nonfoil", "rare", "Kozilek's Return"), n("Zendikar", "nonfoil", "rare", "Kozilek, Butcher of Truth"));
  før(n("Zendikar", "nonfoil", "rare", "A", "NM"), n("Zendikar", "nonfoil", "rare", "A", "EX"));
  før(n("Zendikar", "nonfoil", "rare", "A", "VG"), n("Zendikar", "nonfoil", "rare", "A", "G"));
});

test("kurven sortert på tilbudene står likt med den lagrede ordren", async () => {
  const sett = [["zen", "Zendikar"], ["znr", "Zendikar Rising"]];
  for (const [kode, navn] of sett) {
    await db().execute({ sql: "INSERT INTO sets (code,name,released_at,card_count,parent_code) VALUES (?,?,'2020-01-01',300,NULL)", args: [kode, navn] });
    await db().execute({
      sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,wanted_foil,conditions,ladder,buy_pct,updated_at)
            VALUES (?,1,8,4,?,?,NULL,'2026-01-01')`,
      args: [kode, JSON.stringify(["NM", "EX"]), JSON.stringify({ NM: 100, EX: 80 })],
    });
  }
  const kort = [
    ["k1", "znr", "Kozilek, Butcher of Truth", "mythic"],
    ["k2", "znr", "Kozilek's Return", "mythic"],
    ["k3", "zen", "Æther Vial", "rare"],
    ["k4", "zen", "Aether Vial", "rare"],
    ["k5", "zen", "Fire // Ice", "common"],
    ["k6", "zen", "Fireball", "uncommon"],
  ];
  for (const [id, set, navn, rarity] of kort) {
    await db().execute({
      sql: `INSERT INTO cards (id,oracle_id,name,name_norm,front_norm,back_norm,variant,set_code,
                               collector_number,rarity,usd,usd_foil,has_nonfoil,has_foil,image_uri,released_at)
            VALUES (?,?,?,?,NULL,NULL,'vanlig',?,'1',?,10,12,1,1,NULL,'2020-01-01')`,
      args: [id, id, navn, normaliser(navn), set, rarity],
    });
  }

  // Slik kurven gjør det: tilbud fra serveren, en linje per tilbud og tilstand,
  // sortert på nøkkelen og så tilstandens plass i tilbudets liste.
  const tilbud = await tilbudFor(kort.map(([card_id]) => ({ card_id })));
  assert.ok(tilbud.every((t) => typeof t.rekkefolge === "string" && t.rekkefolge.length > 0));
  const kurv = tilbud.flatMap((t) => t.conditions.map((c, i) => ({ t, condition: c.condition, i })));
  kurv.sort((a, b) => sammenlignNøkler(a.t.rekkefolge, b.t.rekkefolge) || a.i - b.i);
  const iKurven = kurv.map((l) => `${l.t.card_id}:${l.t.finish}:${l.condition}`);

  // Kunden sender kurven i en annen rekkefølge – lagringen skal ikke bry seg.
  const linjer = [...kurv].reverse().map((l) => ({ card_id: l.t.card_id, finish: l.t.finish, condition: l.condition, qty: 1 }));
  const o = await lagOrdre({ customer_name: "Kari", email: "kari@example.com", linjer });
  const lagret = (await hentOrdre(o.order_no)).linjer.map((l) => `${l.card_id}:${l.finish}:${l.condition}`);

  assert.deepEqual(iKurven, lagret);
  assert.ok(iKurven.indexOf("k2:nonfoil:NM") < iKurven.indexOf("k1:nonfoil:NM"), "Kozilek's Return før Kozilek, Butcher of Truth");
});

test("kjøpsordren husker annonsen selgeren kom fra, renset", async () => {
  const r = await db().execute("SELECT id FROM cards LIMIT 1");
  const o = await lagOrdre({
    customer_name: "Kari Nordmann", email: "kari@example.com", annonse: "Innkjop_Selg-kort!",
    linjer: [{ card_id: r.rows[0].id, finish: "nonfoil", condition: "NM", qty: 1 }],
  });
  const lagret = await db().execute({ sql: "SELECT annonse FROM orders WHERE order_no = ?", args: [o.order_no] });
  assert.equal(lagret.rows[0].annonse, "innkjop_selg-kort");
});
