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

const kø = new Map<string, { n: number; land: string | null; enhet: string }>(); // "dato|hash
let saltFor = "";
let saltVerdi = "";

export async function registrer(ip: string, agent: string, nå = new Date()): Promise<void> {
  const dato = osloDag(nå);
  if (saltFor !== dato) { saltVerdi = await dagensSalt(dato); saltFor = dato; }
  const hash = createHash("sha256").update(`${saltVerdi}|${nettFor(ip)}|${agent}`).digest("base64url").slice(0, 22);
  const nøkkel = `${dato}|${hash}`;
  const før = kø.get(nøkkel);
  if (før) før.n++;
  else kø.set(nøkkel, { n: 1, land: landFor(ip), enhet: enhetFor(agent) });
}

export async function skrivBesøk(): Promise<void> {
  if (!kø.size) return;
  const rader = [...kø.entries()];
  kø.clear();
  const sql = `INSERT INTO besok (dato, hash, treff, land, enhet) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(dato, hash) DO UPDATE SET treff = treff + excluded.treff`;
  for (let i = 0; i < rader.length; i += 200) {
    await db().batch(
      rader.slice(i, i + 200).map(([k, v]) => {
        const [dato, hash] = k.split("|");
        return { sql, args: [dato, hash, v.n, v.land, v.enhet] };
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

// Unike besøkende per dag, uten robotene.
export async function besøkPerDag(fra: string): Promise<Map<string, number>> {
  await skrivBesøk().catch(() => {});
  const r = await db().execute({
    sql: "SELECT dato, COUNT(*) AS n FROM besok WHERE dato >= ? AND treff <= ? GROUP BY dato",
    args: [fra, MAKS_TREFF_MENNESKE],
  });
  return new Map((r.rows as any[]).map((x) => [String(x.dato), Number(x.n)]));
}

// Hvem var det en bestemt dag? Land, enhet og hvor mye de hentet — for å
// se om tallet er ekte folk eller noe annet.
export async function besøkDetaljer(dato: string) {
  await skrivBesøk().catch(() => {});
  const q = (sql: string) => db().execute({ sql, args: [dato, MAKS_TREFF_MENNESKE] });
  const [land, enhet, treff, roboter] = await Promise.all([
    q("SELECT COALESCE(land, '?') AS k, COUNT(*) AS n FROM besok WHERE dato = ? AND treff <= ? GROUP BY 1 ORDER BY n DESC"),
    q("SELECT COALESCE(enhet, '?') AS k, COUNT(*) AS n FROM besok WHERE dato = ? AND treff <= ? GROUP BY 1 ORDER BY n DESC"),
    q(`SELECT CASE WHEN treff = 1 THEN '1' WHEN treff <= 5 THEN '2–5' WHEN treff <= 30 THEN '6–30' ELSE '31+' END AS k,
              COUNT(*) AS n FROM besok WHERE dato = ? AND treff <= ? GROUP BY 1`),
    db().execute({ sql: "SELECT COUNT(*) AS n FROM besok WHERE dato = ? AND treff > ?", args: [dato, MAKS_TREFF_MENNESKE] }),
  ]);
  const liste = (r: any) => (r.rows as any[]).map((x) => ({ k: String(x.k), n: Number(x.n) }));
  const rekkefølge = ["1", "2–5", "6–30", "31+"];
  return {
    dato,
    land: liste(land),
    enhet: liste(enhet),
    treff: liste(treff).sort((a, b) => rekkefølge.indexOf(a.k) - rekkefølge.indexOf(b.k)),
    roboter: Number(roboter.rows[0]?.n || 0),
  };
}

// Rader eldre enn to år trengs ikke; tallet per dag er det som betyr noe.
export async function ryddBesøk(): Promise<void> {
  const grense = osloDag(new Date(Date.now() - 730 * 86400000));
  await db().execute({ sql: "DELETE FROM besok WHERE dato < ?", args: [grense] });
}
