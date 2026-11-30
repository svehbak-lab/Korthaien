// Telling av besøkende i butikken, også dem som ikke logger inn.
//
// Butikken er en statisk side; det vi ser, er kallene den gjør mot serveren
// for kort og priser. Hver besøkende kjennes igjen på en kode av IP-adresse,
// nettleser og et hemmelig tall som byttes hver natt. Ingen IP lagres og ingen
// informasjonskapsel settes, så det trengs ikke samtykke — og etter midnatt
// kan ingen koble en rad til en person.
//
// Tellingen samles i minnet og skrives samlet hvert femte minutt: én rad per
// besøkende per dag, med antall kall. Det holder databaseforbruket nede.
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import type { Request, Response, NextFunction } from "express";
import { db } from "./db.js";
import { hentIp } from "./ratelimit.js";
import { hvilkenSkraper } from "./skrapere.js";
import { LAND } from "./land.js";

// Flere kall enn dette på en dag er ikke et menneske som blar.
export const MAKS_TREFF_MENNESKE = 1500;

const ROBOT = /bot|crawl|spider|slurp|scrape|curl|wget|python|node-fetch|undici|axios|go-http|java\/|okhttp|httpclient|headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed|facebookexternalhit|preview|monitor|uptime|lagervarsel|mtgprice/i;

export function osloDag(d = new Date()): string {
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Oslo" });
}

// Ser det ut som en vanlig nettleser som kommer fra butikken?
export function erNettleser(req: Request): boolean {
  const agent = String(req.headers["user-agent"] || "");
  if (!agent || !/Mozilla\//.test(agent) || ROBOT.test(agent)) return false;
  // Nettlesere sender alltid språk. Skript glemmer det som regel.
  if (!req.headers["accept-language"]) return false;
  if (hvilkenSkraper(req)) return false;
  return true;
}

let salt: { dato: string; verdi: string } | null = null;
async function dagensSalt(dato: string): Promise<string> {
  if (salt?.dato === dato) return salt.verdi;
  // Lagres, så en omstart midt på dagen ikke teller alle på nytt. Byttes
  // når datoen skifter, og gårsdagens forsvinner.
  const r = await db().execute("SELECT value FROM settings WHERE key = 'besok_salt'");
  try {
    const lagret = r.rows[0] ? JSON.parse(String(r.rows[0].value)) : null;
    if (lagret?.dato === dato && lagret.verdi) return (salt = lagret).verdi;
  } catch {}
  salt = { dato, verdi: randomBytes(16).toString("hex") };
  await db().execute({
    sql: "INSERT INTO settings (key, value) VALUES ('besok_salt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    args: [JSON.stringify(salt)],
  });
  return salt.verdi;
}

// Landet slås opp lokalt fra IP-adressen (geoip-country), ingenting sendes
// ut. Lastes først når det trengs.
let geo: any = null;
export function landFor(ip: string): string | null {
  try {
    geo ??= createRequire(import.meta.url)("geoip-country");
    return geo.lookup(ip.replace(/^::ffff:/, ""))?.country || null;
  } catch { return null; }
}

// Hvem eier IP-adressen? Slås opp lokalt (ip-location-db, CC-BY-4.0).
// Skytjenester og serverhoteller er roboter og verktøy, ikke folk som handler.
let asn: any = null;
export function nettFor_(ip: string): string | null {
  try {
    if (!asn) {
      const krev = createRequire(import.meta.url);
      const { Reader } = krev("mmdb-lib");
      const fs = krev("node:fs");
      asn = new Reader(fs.readFileSync(krev.resolve("@ip-location-db/asn-mmdb/asn.mmdb")));
    }
    const o = asn.get(ip.replace(/^::ffff:/, ""))?.autonomous_system_organization;
    return o ? String(o).slice(0, 60) : null;
  } catch { return null; }
}

// iCloud Privat videresending og VPN-er som Cloudflare WARP går gjennom
// Apple, Akamai, Cloudflare og Fastly — det er ekte folk, så de unntas.
const IKKE_DATASENTER = /apple|akamai|cloudflare|fastly/i;
const DATASENTER = /amazon|google|microsoft|alibaba|tencent|huawei|baidu|bytedance|kingsoft|ucloud|hetzner|\bovh|digitalocean|linode|vultr|choopa|oracle|contabo|scaleway|online s\.?a\.?s|leaseweb|m247|hostinger|ionos|datacamp|cdn77|psychz|quadranet|colocrossing|g-?core|servers\.com|hostwinds|kamatera|upcloud|netcup|zenlayer|frantech|datapacket|hivelocity|worldstream|nforce|serverius|hosting|server|cloud|data ?cent(er|re)|\bvps\b|colo/i;
export function erDatasenter(nett: string | null): boolean {
  if (!nett) return false;
  return !IKKE_DATASENTER.test(nett) && DATASENTER.test(nett);
}

export function enhetFor(agent: string): string {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(agent)) return "nettbrett";
  if (/Mobile|iPhone|Android/i.test(agent)) return "mobil";
  return "pc";
}

// Mobiler på IPv6 bytter adresse flere ganger om dagen innenfor samme nett
// (/64). Uten dette ble én telefon talt som mange besøkende.
export function nettFor(ip: string): string {
  const ren = ip.replace(/^::ffff:/, "");
  if (!ren.includes(":")) return ren;
  const deler = ren.split("::");
  const venstre = deler[0] ? deler[0].split(":") : [];
  const høyre = deler.length > 1 && deler[1] ? deler[1].split(":") : [];
  const fylt = [...venstre, ...Array(Math.max(0, 8 - venstre.length - høyre.length)).fill("0"), ...høyre];
  return fylt.slice(0, 4).map((x) => x.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

const kø = new Map<string, { n: number; land: string | null; enhet: string; nett: string | null }>(); // "dato|hash
let saltFor = "";
let saltVerdi = "";

export async function registrer(ip: string, agent: string, nå = new Date()): Promise<void> {
  const dato = osloDag(nå);
  if (saltFor !== dato) { saltVerdi = await dagensSalt(dato); saltFor = dato; }
  const hash = createHash("sha256").update(`${saltVerdi}|${nettFor(ip)}|${agent}`).digest("base64url").slice(0, 22);
  const nøkkel = `${dato}|${hash}`;
  const før = kø.get(nøkkel);
  if (før) før.n++;
  else kø.set(nøkkel, { n: 1, land: landFor(ip), enhet: enhetFor(agent), nett: nettFor_(ip) });
}

export async function skrivBesøk(): Promise<void> {
  if (!kø.size) return;
  const rader = [...kø.entries()];
  kø.clear();
  const sql = `INSERT INTO besok (dato, hash, treff, land, enhet, nett, datasenter) VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(dato, hash) DO UPDATE SET treff = treff + excluded.treff`;
  for (let i = 0; i < rader.length; i += 200) {
    await db().batch(
      rader.slice(i, i + 200).map(([k, v]) => {
        const [dato, hash] = k.split("|");
        return { sql, args: [dato, hash, v.n, v.land, v.enhet, v.nett, erDatasenter(v.nett) ? 1 : 0] };
      }),
      "write"
    );
  }
}

// Mellomvare på butikkens API. Teller og går videre — feiler tellingen,
// merker kunden ingenting.
export function tellBesøk(req: Request, _res: Response, next: NextFunction) {
  if (req.method === "GET" && erNettleser(req)) {
    registrer(hentIp(req), String(req.headers["user-agent"] || "")).catch(() => {});
  }
  next();
}

let tidtaker: NodeJS.Timeout | null = null;
export function startBesøksskriver() {
  if (tidtaker) return;
  tidtaker = setInterval(() => skrivBesøk().catch((e) => console.error("Besøkstelling:", e?.message)), 5 * 60 * 1000);
  tidtaker.unref?.();
  const avslutt = () => { skrivBesøk().catch(() => {}); };
  process.once("SIGTERM", avslutt);
  process.once("beforeExit", avslutt);
}

// Hvem som telles som en ekte besøkende: ikke for mange kall, ikke fra et
// datasenter, og fra et land vi sender til (eller ukjent land).
const LANDLISTE = LAND.map((l) => `'${l}'`).join(",");
export const EKTE = `treff <= ${MAKS_TREFF_MENNESKE} AND datasenter = 0 AND (land IS NULL OR land IN (${LANDLISTE}))`;

// Unike besøkende per dag, uten robotene.
export async function besøkPerDag(fra: string): Promise<Map<string, number>> {
  await skrivBesøk().catch(() => {});
  const r = await db().execute({
    sql: `SELECT dato, COUNT(*) AS n FROM besok WHERE dato >= ? AND ${EKTE} GROUP BY dato`,
    args: [fra],
  });
  return new Map((r.rows as any[]).map((x) => [String(x.dato), Number(x.n)]));
}

// Hvem var det en bestemt dag? Per land: hvor mange, hvor mange på mobil og
// hvor mange som bare gjorde ett kall — og hva som ble tatt bort, og hvorfor.
export async function besøkDetaljer(dato: string) {
  await skrivBesøk().catch(() => {});
  const q = (sql: string) => db().execute({ sql, args: [dato] });
  const [land, nett, bort] = await Promise.all([
    q(`SELECT COALESCE(land, '?') AS k, COUNT(*) AS n,
              SUM(CASE WHEN enhet IN ('mobil','nettbrett') THEN 1 ELSE 0 END) AS mobil,
              SUM(CASE WHEN treff = 1 THEN 1 ELSE 0 END) AS ett
         FROM besok WHERE dato = ? AND ${EKTE} GROUP BY 1 ORDER BY n DESC`),
    q(`SELECT COALESCE(nett, '?') AS k, COUNT(*) AS n FROM besok WHERE dato = ? AND ${EKTE} GROUP BY 1 ORDER BY n DESC LIMIT 6`),
    q(`SELECT SUM(CASE WHEN treff > ${MAKS_TREFF_MENNESKE} THEN 1 ELSE 0 END) AS roboter,
              SUM(CASE WHEN treff <= ${MAKS_TREFF_MENNESKE} AND datasenter = 1 THEN 1 ELSE 0 END) AS datasenter,
              SUM(CASE WHEN treff <= ${MAKS_TREFF_MENNESKE} AND datasenter = 0 AND land IS NOT NULL AND land NOT IN (${LANDLISTE}) THEN 1 ELSE 0 END) AS utenfor
         FROM besok WHERE dato = ?`),
  ]);
  const b: any = bort.rows[0] || {};
  return {
    dato,
    land: (land.rows as any[]).map((x) => ({ k: String(x.k), n: Number(x.n), mobil: Number(x.mobil), ett: Number(x.ett) })),
    nett: (nett.rows as any[]).map((x) => ({ k: String(x.k), n: Number(x.n) })),
    bort: { roboter: Number(b.roboter || 0), datasenter: Number(b.datasenter || 0), utenfor: Number(b.utenfor || 0) },
  };
}

// Rader eldre enn to år trengs ikke; tallet per dag er det som betyr noe.
export async function ryddBesøk(): Promise<void> {
  const grense = osloDag(new Date(Date.now() - 730 * 86400000));
  await db().execute({ sql: "DELETE FROM besok WHERE dato < ?", args: [grense] });
}
