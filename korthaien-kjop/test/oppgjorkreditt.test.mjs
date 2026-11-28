// Kjøpsordre gjort opp som kreditt (etter overgangen): kreditten føres på
// e-postadressen, én gang, og ordren merkes som gjort opp uten kode.
import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const DB = `/tmp/oppgjorkreditt-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;
delete process.env.RESEND_KEY;

const { db, migrate } = await import("../src/db.ts");
const { gjørOppSomKreditt } = await import("../src/orders.ts");
const { saldo } = await import("../src/kreditt.ts");

await migrate();
process.on("exit", () => rmSync(DB, { force: true }));

test("oppgjør som kreditt føres én gang på e-postadressen", async () => {
  const nå = new Date().toISOString();
  const r = await db().execute({
    sql: `INSERT INTO orders (order_no, customer_name, email, status, total_nok, total_ore, quoted_ore, created_at, expires_at)
          VALUES ('K-1001', 'Ola', ' Ola@Eksempel.no ', 'received', 123, 12345, 12345, ?, ?) RETURNING id`,
    args: [nå, nå],
  });
  const id = Number(r.rows[0].id);
  await gjørOppSomKreditt(id, "Ett kort var EX");
  await gjørOppSomKreditt(id, "Ett kort var EX");
  assert.equal(await saldo("ola@eksempel.no"), 12345);
  const o = (await db().execute({ sql: "SELECT * FROM orders WHERE id = ?", args: [id] })).rows[0];
  assert.equal(o.discount_code, null);
  assert.ok(o.credit_sent_at);
  assert.equal(o.credit_note, "Ett kort var EX");
});

test("etter oppgjøret ser kunden ordren slik den var, selv om du retter den", async () => {
  const { hentOrdre, kundevisning, oppdaterTotal } = await import("../src/orders.ts");
  const nå = new Date().toISOString();
  const r = await db().execute({
    sql: `INSERT INTO orders (order_no, customer_name, email, status, total_nok, total_ore, quoted_ore, created_at, expires_at)
          VALUES ('K-2002', 'Kari', 'kari@eksempel.no', 'received', 20, 2000, 2000, ?, ?) RETURNING id`,
    args: [nå, nå],
  });
  const id = Number(r.rows[0].id);
  await db().execute({
    sql: `INSERT INTO order_lines (order_id, card_id, finish, condition, condition_start, qty, unit_nok, unit_ore, unit_ore_start, card_name, set_name, set_code, collector_number)
          VALUES (?, 'x', 'nonfoil', 'EX', 'EX', 2, 10, 1000, 1000, 'Prøvekort', 'Prøvesett', 'tst', '1')`,
    args: [id],
  });
  await gjørOppSomKreditt(id, null);
  // Rettet etter oppgjøret: fire kort i stedet for to.
  await db().execute({ sql: "UPDATE order_lines SET qty_received = 4 WHERE order_id = ?", args: [id] });
  await oppdaterTotal(id);
  const o = await hentOrdre("K-2002");
  assert.equal(Number(o.total_ore), 4000, "admin ser den rettede ordren");
  const fryst = kundevisning(o);
  assert.equal(fryst.total_ore, 2000, "kunden ser ordren slik den var ved oppgjøret");
  assert.equal(fryst.linjer.length, 1);
  assert.equal(fryst.linjer[0].qty_received, null);
});

test("ordrer gjort opp før frysingen kom, fryses slik de står", async () => {
  const { kundevisning, hentOrdre } = await import("../src/orders.ts");
  await db().execute("UPDATE orders SET kundevisning_json = NULL WHERE order_no = 'K-2002'");
  await db().execute("ALTER TABLE orders DROP COLUMN kundevisning_json");
  await migrate();
  const fryst = kundevisning(await hentOrdre("K-2002"));
  assert.equal(fryst.total_ore, 4000);
  assert.equal(fryst.linjer.length, 1);
  assert.equal(fryst.linjer[0].card_name, "Prøvekort");
  assert.equal(fryst.linjer[0].lager_condition, undefined);
});
