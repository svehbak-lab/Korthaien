// Salg fra Google Ads: ordren husker annonsen, og statistikken teller den
// per måned, både for salg og innkjøp.
import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const DB = `/tmp/annonse-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;
const { db, migrate } = await import("../src/db.ts");
const { renAnnonse, kildeFor } = await import("../src/annonse.ts");
const { grupper } = await import("../src/statistikk.ts");
const { salgsstatistikk } = await import("../src/salg.ts");
await migrate();
process.on("exit", () => rmSync(DB, { force: true }));

test("annonsen renses før den lagres", () => {
  assert.equal(renAnnonse("Salg-Magic_2026"), "salg-magic_2026");
  assert.equal(renAnnonse("<script>"), "script");
  assert.equal(renAnnonse(""), null);
  assert.equal(renAnnonse(undefined), null);
  assert.equal(renAnnonse("x".repeat(80)).length, 40);
});

test("kilden: Google, Facebook-annonse eller Facebook", () => {
  assert.equal(kildeFor("google"), "google");
  assert.equal(kildeFor("google_salg"), "google"); // eldre verdi med kampanjenavn
  assert.equal(kildeFor("facebook-annonse"), "facebook-annonse");
  assert.equal(kildeFor("facebook"), "facebook");
  assert.equal(kildeFor("tiktok"), null);
  assert.equal(kildeFor(null), null);
});

test("innkjøp: ordrer fra annonser telles per måned, avlyste ikke", () => {
  const t = "2026-12-10T12:00:00.000Z";
  const [m] = grupper([
    { created_at: t, status: "received", total_ore: 10000, annonse: "google" },
    { created_at: t, status: "received", total_ore: 5000 },
    { created_at: t, status: "received", total_ore: 2500, annonse: "facebook" },
    { created_at: t, status: "cancelled", total_ore: 9000, annonse: "google" },
  ]);
  assert.deepEqual(m.kilder.google, { ordrer: 1, omsetning_ore: 10000 });
  assert.deepEqual(m.kilder.facebook, { ordrer: 1, omsetning_ore: 2500 });
  assert.deepEqual(m.kilder["facebook-annonse"], { ordrer: 0, omsetning_ore: 0 });
});

test("salg: denne måneden og historikken viser ordrer fra annonser", async () => {
  const nå = new Date();
  const iMnd = new Date(Date.UTC(nå.getUTCFullYear(), nå.getUTCMonth(), 15, 12)).toISOString();
  const iFjor = "2025-03-15T12:00:00.000Z";
  let n = 0;
  const ordre = (betalt, status, ore, annonse) =>
    db().execute({
      sql: `INSERT INTO salgsordrer (ordrenr, kunde_navn, email, status, created_at, betalt_at, stripe_ore, antall_kort, annonse)
            VALUES (?, 'K N', 'k@x.no', ?, ?, ?, ?, 1, ?)`,
      args: [`S-${++n}`, status, betalt, betalt, ore, annonse],
    });
  await ordre(iMnd, "betalt", 20000, "google");
  await ordre(iMnd, "sendt", 5000, null);
  await ordre(iMnd, "kansellert", 7000, "google");
  await ordre(iMnd, "betalt", 4000, "facebook-annonse");
  await ordre(iFjor, "sendt", 3000, "salg");
  await db().execute(`INSERT INTO salg_statistikk (maaned, omsetning_ore, ordrer, kort, logget_at) VALUES ('2025-03', 3000, 1, 1, '2025-04-01')`);

  const s = await salgsstatistikk();
  assert.deepEqual(s.denne.kilder.google, { ordrer: 1, omsetning_ore: 20000 });
  assert.deepEqual(s.denne.kilder["facebook-annonse"], { ordrer: 1, omsetning_ore: 4000 });
  assert.equal(s.denne.ordrer, 3);
  const mars = s.historikk.find((h) => h.maaned === "2025-03");
  // «salg» er verken Google eller Facebook, så den telles ikke.
  assert.deepEqual(mars.kilder.google, { ordrer: 0, omsetning_ore: 0 });
});
