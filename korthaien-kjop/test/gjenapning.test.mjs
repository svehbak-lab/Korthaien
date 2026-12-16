// En kjøpsordre som er lagt inn i beholdningen og så åpnes på nytt.
//
// Feilen som rettes her: «Åpne på nytt» tok kortene ut av lageret, men lot
// kvoten stå som frigitt. Da ble «Legg inn i beholdningen» borte, og selv
// om den ble kalt, svarte bokføringen «allerede bokført». Kortene var
// verken på lager eller reservert.

import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const DB = `/tmp/gjenapning-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;
process.env.LAGERKILDE = "bok";

const { db, migrate, normaliser, settSetting } = await import("../src/db.ts");
const { lagOrdre } = await import("../src/orders.ts");
const { beholdningFor, bokførOrdre, reverserOrdre } = await import("../src/lager.ts");
const { hentKvote, frigiKvote, holdKvoteIgjen, ordrerMedLagerhull } = await import("../src/quota.ts");
const { hentSetRule } = await import("../src/pricing.ts");

await migrate();
process.on("exit", () => rmSync(DB, { force: true }));
await settSetting("usd_nok", 10);
await settSetting("min_order_ore", 1);

await db().execute(
  "INSERT INTO sets (code,name,released_at,card_count,parent_code) VALUES ('isd','Innistrad','2011-09-30',264,NULL)"
);
await db().execute({
  sql: `INSERT INTO set_rules (set_code,enabled,wanted_default,wanted_foil,conditions,ladder,buy_pct,updated_at)
        VALUES ('isd',1,40,10,?,?,NULL,'2026-01-01')`,
  args: [JSON.stringify(["NM", "EX"]), JSON.stringify({ NM: 100, EX: 80 })],
});
for (const [id, navn] of [["lil", "Liliana of the Veil"], ["bolt", "Brimstone Volley"]]) {
  await db().execute({
    sql: `INSERT INTO cards (id,oracle_id,name,name_norm,front_norm,back_norm,variant,set_code,
                             collector_number,rarity,usd,usd_foil,has_nonfoil,has_foil,image_uri,released_at)
          VALUES (?,?,?,?,NULL,NULL,'vanlig','isd','1','mythic',10,12,1,1,NULL,'2011-09-30')`,
    args: [id, id, navn, normaliser(navn)],
  });
}

async function nyOrdre(card_id, qty) {
  await db().execute("UPDATE orders SET status = 'cancelled'");
  const o = await lagOrdre({
    customer_name: "Kari",
    email: "kari@example.com",
    linjer: [{ card_id, finish: "nonfoil", condition: "NM", qty }],
  });
  const r = await db().execute({ sql: "SELECT id FROM orders WHERE order_no = ?", args: [o.order_no] });
  return Number(r.rows[0].id);
}

const settStatus = (id, status) =>
  db().execute({ sql: "UPDATE orders SET status = ? WHERE id = ?", args: [status, id] });

const reservert = async (card_id) =>
  (await hentKvote(card_id, "nonfoil", "isd", await hentSetRule("isd"))).reserved;

test("en ordre som er åpnet på nytt, kan legges inn igjen", async () => {
  const før = await beholdningFor("bolt", "nonfoil", "NM");
  const id = await nyOrdre("bolt", 3);
  await bokførOrdre(id);
  await reverserOrdre(id);
  assert.equal(await beholdningFor("bolt", "nonfoil", "NM"), før);

  const igjen = await bokførOrdre(id);
  assert.equal(igjen.ført, 1);
  assert.equal(await beholdningFor("bolt", "nonfoil", "NM"), før + 3);
});

test("to klikk etter gjenåpning gir ikke kortene to ganger", async () => {
  const før = await beholdningFor("lil", "nonfoil", "NM");
  const id = await nyOrdre("lil", 2);
  await bokførOrdre(id);
  await reverserOrdre(id);
  await bokførOrdre(id);
  const tredje = await bokførOrdre(id);
  assert.equal(tredje.ført, 0);
  assert.match(tredje.grunn, /allerede/);
  assert.equal(await beholdningFor("lil", "nonfoil", "NM"), før + 2);
});

test("gjenåpning holder kvoten igjen, så kortene ikke blir borte fra begge sider", async () => {
  const id = await nyOrdre("bolt", 4);
  await settStatus(id, "stocked");
  await bokførOrdre(id);
  await frigiKvote(id);
  assert.equal(await reservert("bolt"), 0, "lagt inn: kortene teller i beholdningen, ikke som reservert");

  // Slik «Åpne på nytt» gjør det nå.
  await reverserOrdre(id);
  await holdKvoteIgjen(id);
  assert.equal(await reservert("bolt"), 4, "åpnet igjen: ordren holder kvoten til kortene legges inn");

  const o = await db().execute({ sql: "SELECT kvote_frigitt_at FROM orders WHERE id = ?", args: [id] });
  assert.equal(o.rows[0].kvote_frigitt_at, null, "«Legg inn i beholdningen» skal vises igjen");
});

test("lagerhull finner ordrer som ble åpnet på nytt før rettingen", async () => {
  // Slik det ble før: lageret motpostert, kvoten stående som frigitt.
  const gammel = await nyOrdre("lil", 1);
  await settStatus(gammel, "stocked");
  await bokførOrdre(gammel);
  await frigiKvote(gammel);
  await reverserOrdre(gammel);

  // En vanlig ordre som er lagt inn, skal ikke med.
  const vanlig = await nyOrdre("bolt", 1);
  await db().execute({ sql: "UPDATE orders SET status = 'stocked' WHERE id = ?", args: [gammel] });
  await settStatus(vanlig, "stocked");
  await bokførOrdre(vanlig);
  await frigiKvote(vanlig);

  const funnet = (await ordrerMedLagerhull()).map((o) => o.id);
  assert.ok(funnet.includes(gammel));
  assert.ok(!funnet.includes(vanlig));

  await holdKvoteIgjen(gammel);
  assert.ok(!(await ordrerMedLagerhull()).some((o) => o.id === gammel), "rettet ordre forsvinner fra lista");
});
