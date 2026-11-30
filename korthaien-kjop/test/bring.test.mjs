import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const DB = `/tmp/bring-${process.pid}.db`;
rmSync(DB, { force: true });
process.env.DATABASE_URL = `file:${DB}`;
const { db, migrate, settSetting } = await import("../src/db.ts");
const bring = await import("../src/bring.ts");
await migrate();
process.on("exit", () => rmSync(DB, { force: true }));

const ordre = {
  id: 1, ordrenr: "S-1001", kunde_navn: "Sven Svensson", adresse: "Storgatan 1", postnr: "111 22",
  poststed: "Stockholm", land: "SE", email: "sven@eksempel.se", telefon: "0046701234567",
  varer_ore: 45000, antall_kort: 3, frakt_id: null,
};
const valg = { produkt: "3639", vekt_g: 80, lengde: 23, bredde: 13, hoyde: 2 };
const avsender = { navn: "Korthaien", adresse: "Gata 1", postnr: "0150", poststed: "Oslo", telefon: "99999999", epost: "a@b.no" };

test("forespørselen har adresse fra ordren og tolldeklarasjon til utlandet", () => {
  const f = bring.bookingForespørsel(ordre, valg, avsender, "123");
  const c = f.consignments[0];
  assert.equal(c.product.customerNumber, "123");
  assert.equal(c.parties.recipient.countryCode, "SE");
  assert.equal(c.parties.recipient.contact.phoneNumber, "+46701234567");
  assert.equal(c.parties.sender.contact.phoneNumber, "+4799999999");
  assert.equal(c.packages[0].weightInKg, 0.08);
  const d = c.customsInformation.customsDeclarations[0];
  assert.equal(d.amount, 450);
  assert.equal(d.customsArticleNumber, "950440");
  assert.equal(d.numberOfPieces, 3);
});

test("innenlands: ingen tolldeklarasjon", () => {
  const f = bring.bookingForespørsel({ ...ordre, land: "NO", postnr: "0150", poststed: "Oslo" }, valg, avsender, "123");
  assert.equal(f.consignments[0].customsInformation, undefined);
});

test("bestilling i testmodus lagrer etiketten, men ikke som sporingsnummer", async () => {
  process.env.MYBRING_UID = "u@x.no"; process.env.MYBRING_API_KEY = "k"; process.env.MYBRING_KUNDENR = "123";
  for (const [k, v] of Object.entries({ avsender_adresse: "Gata 1", avsender_postnr: "0150", avsender_poststed: "Oslo", avsender_telefon: "99999999" })) await settSetting(k, v);
  const nå = new Date().toISOString();
  await db().execute({
    sql: `INSERT INTO salgsordrer (id, ordrenr, kunde_navn, email, adresse, postnr, poststed, land, status, varer_ore, frakt_ore, created_at)
          VALUES (1, 'S-1001', 'Sven', 'sven@eksempel.se', 'Storgatan 1', '111 22', 'Stockholm', 'SE', 'betalt', 45000, 9000, ?)`,
    args: [nå],
  }).catch(async (e) => { console.error(e.message); throw e; });
  let hode;
  bring._brukHent(async (_url, init) => {
    hode = init.headers;
    return { ok: true, status: 200, data: { consignments: [{ confirmation: { consignmentNumber: "70438101", links: { labels: "https://x/l.pdf" } } }] } };
  });
  const r = await bring.lagEtikett(ordre, valg);
  assert.equal(r.test, true);
  assert.equal(hode["X-Bring-Test-Indicator"], "true");
  const o = (await db().execute("SELECT sporingsnr, bring_etikett_url, bring_sendingsnr FROM salgsordrer WHERE id = 1")).rows[0];
  assert.equal(o.bring_etikett_url, "https://x/l.pdf");
  assert.equal(o.bring_sendingsnr, "70438101");
  assert.equal(o.sporingsnr, null);
});

test("feil fra Bring gis videre som tekst", async () => {
  bring._brukHent(async () => ({ ok: false, status: 400, data: { consignments: [{ errors: [{ code: "X", messages: [{ message: "Ugyldig postnummer", lang: "en" }] }] }] } }));
  await assert.rejects(bring.lagEtikett(ordre, valg), /Ugyldig postnummer/);
});

test("Print lapp regner vekt og mål ut fra ordren", () => {
  const brev = bring.autoValg({ antall_kort: 10 }, "3639");
  assert.deepEqual(brev, { produkt: "3639", vekt_g: 50, lengde: 23, bredde: 16, hoyde: 2 });
  const pakke = bring.autoValg({ antall_kort: 100 }, "0340");
  assert.equal(pakke.vekt_g, 230);
  assert.equal(pakke.hoyde, 3);
});

test("Rekommandert Sending får tilleggstjenesten Rekommandert", () => {
  const f = bring.bookingForespørsel(ordre, { ...valg, produkt: "3636" }, avsender, "123");
  assert.deepEqual(f.consignments[0].product.additionalServices, [{ id: "2000" }]);
  const g = bring.bookingForespørsel(ordre, { ...valg, produkt: "3639" }, avsender, "123");
  assert.equal(g.consignments[0].product.additionalServices, undefined);
});
