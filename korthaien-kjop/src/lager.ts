import { db, CONDITIONS, type Condition } from "./db.js";
import { HttpFeil } from "./orders.js";

// ─────────────────────────────────────────────────────────────────────────────
// VARELAGER
// ─────────────────────────────────────────────────────────────────────────────
// Lageret er en rekke bevegelser, ikke et tall. Beholdningen er summen av dem.
//
// Det koster ingenting ekstra å føre det slik, og det gir to ting et enkelt
// tall ikke kan: du ser alltid hvor et kort kom fra, og en feil rettes ved å
// legge til en motpost i stedet for å gjette hva tallet var før. Det er også
// det som gjør varetelling mulig — teller du tre der systemet sier fire, blir
// differansen en egen linje med sin egen grunn, ikke et tall som stilltiende
// overskrives.
//
// Kostnad føres ikke her. Innkjøpsprisen finnes i kjøpsordrene for kortene som
// kom den veien, og finnes ikke i det hele tatt for et parti displaybokser.
// Et snitt av de to ville sett presist ut og vært oppdiktet.

export type Grunn = "ordre" | "mystore" | "manuell" | "telling" | "reversert" | "salg";

export type Bevegelse = {
  card_id: string;
  finish: string;
  condition: Condition;
  // Fortegn: positivt inn på lager, negativt ut.
  antall: number;
  grunn: Grunn;
  order_id?: number | null;
  notat?: string | null;
};

const nøkkel = (card_id: string, finish: string, condition: string) =>
  `${card_id}:${finish}:${condition}`;

export async function førBevegelser(rader: Bevegelse[]): Promise<number> {
  const gyldige = rader.filter(
    (r) => r.card_id && r.antall && CONDITIONS.includes(r.condition)
  );
  if (!gyldige.length) return 0;

  const nå = new Date().toISOString();
  await db().batch(
    gyldige.map((r) => ({
      sql: `INSERT INTO lager_bevegelser
              (card_id, finish, condition, antall, grunn, order_id, notat, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        r.card_id,
        r.finish === "foil" ? "foil" : "nonfoil",
        r.condition,
        Math.trunc(r.antall),
        r.grunn,
        r.order_id ?? null,
        r.notat ?? null,
        nå,
      ],
    })),
    "write"
  );
  return gyldige.length;
}

// ── butikkens lager ──────────────────────────────────────────────────────────
// Hvor butikken leser beholdningen fra. Fram til overgangen er det
// Mystore-speilet, som synken holder oppdatert hver natt: lagerboken fikk
// Mystore-beholdningen én gang i september og har ikke fulgt med siden, så
// den viste solgte kort og manglet nye sett. Ved overgangen settes
// LAGERKILDE=bok, og da leser butikken lagerboken.
//
// I Mystore-modus trekkes salg fra den nye butikken fra (og kansellerte
// legges tilbake), så et testkjøp synes i beholdningen. Mystore fører ikke
// tilstand, så alt står som NM til overgangen.
//
// Gjelder butikken: lista, kortsiden, forsiden, settinformasjonen og kassen.
// Admin sine egne sider om lagerboken leser fortsatt boken direkte.
//
// Overgangsknappen i admin setter innstillingen «lagerkilde» til «bok». Den
// leses ved oppstart og holdes her, så butikken bytter med en gang — uten å
// endre miljøvariabelen og deploye. LAGERKILDE=bok i miljøet virker fortsatt.
let bokFraInnstilling = false;
export const settBokSomLagerkilde = (på: boolean) => { bokFraInnstilling = på; };
export const lagerkilde = (): "bok" | "mystore" =>
  process.env.LAGERKILDE === "bok" || (bokFraInnstilling && process.env.LAGERKILDE !== "mystore-tvunget") ? "bok" : "mystore";

// Én rad per bevegelse: card_id, finish, condition, antall, created_at.
// created_at er når kortet kom inn — det «Nylig inn» sorterer på.
export function butikklagerSql(): string {
  // Saldoen, ikke bevegelsene: samme summer, men én rad per kort i stedet for
  // én per bevegelse (se lagersaldo.ts). created_at er siste gang noe kom inn.
  if (lagerkilde() === "bok") {
    return `SELECT card_id, finish, condition, antall, sist_inn AS created_at FROM lager_saldo`;
  }
  return `SELECT card_id, finish, 'NM' AS condition, qty AS antall, inn_at AS created_at
            FROM mystore_stock WHERE qty > 0
          UNION ALL
          SELECT card_id, finish, condition, antall, created_at
            FROM lager_bevegelser WHERE grunn IN ('salg', 'reversert')`;
}

// ── beholdning ───────────────────────────────────────────────────────────────
export async function beholdning(cardIds: string[]): Promise<Map<string, number>> {
  const kart = new Map<string, number>();
  const ider = [...new Set(cardIds)].filter(Boolean);
  if (!ider.length) return kart;
  for (let i = 0; i < ider.length; i += 400) {
    const del = ider.slice(i, i + 400);
    const r = await db().execute({
      sql: `SELECT card_id, finish, condition, SUM(antall) AS n
              FROM (${butikklagerSql()})
             WHERE card_id IN (${del.map(() => "?").join(",")})
             GROUP BY card_id, finish, condition
            HAVING n <> 0`,
      args: del,
    });
    for (const x of r.rows as any[]) {
      kart.set(nøkkel(String(x.card_id), String(x.finish), String(x.condition)), Number(x.n));
    }
  }
  return kart;
}

export async function beholdningFor(
  cardId: string,
  finish: string,
  condition: Condition
): Promise<number> {
  const r = await db().execute({
    sql: `SELECT COALESCE(SUM(antall), 0) AS n FROM lager_bevegelser
           WHERE card_id = ? AND finish = ? AND condition = ?`,
    args: [cardId, finish, condition],
  });
  return Number(r.rows[0]?.n || 0);
}

// Historikken bak ett kort. Det er denne som svarer på «hvor kom disse fra».
export async function historikk(cardId: string, finish?: string) {
  const r = await db().execute({
    sql: `SELECT b.*, o.order_no FROM lager_bevegelser b
            LEFT JOIN orders o ON o.id = b.order_id
           WHERE b.card_id = ? ${finish ? "AND b.finish = ?" : ""}
           ORDER BY b.id DESC LIMIT 200`,
    args: finish ? [cardId, finish] : [cardId],
  });
  return r.rows;
}

// Hvor mange av hver tilstand en ordrelinje legges på lager med. Uten egen
// fordeling går hele mottatt antall inn i lagertilstanden (eller betalt tilstand).
export function lagerFordeling(x: any): Record<string, number> {
  if (x.lager_fordeling) {
    try {
      const f = JSON.parse(String(x.lager_fordeling));
      const ut: Record<string, number> = {};
      for (const c of CONDITIONS) if (Number(f[c]) > 0) ut[c] = Math.trunc(Number(f[c]));
      return ut;
    } catch { /* faller tilbake under */ }
  }
  const c = String(x.lager_condition || x.condition);
  return { [c]: Number(x.qty_received ?? x.qty) };
}

// ── fra kjøpsordre ───────────────────────────────────────────────────────────
// Kortene går inn når du gjør opp ordren. Fjernede linjer teller ikke, og
// mottatt antall går foran oppgitt — det er det som faktisk lå i konvolutten.
export async function bokførOrdre(orderId: number): Promise<{ ført: number; grunn?: string }> {
  // To klikk på «gjør opp» skal ikke gi kortene to ganger. Det som avgjør,
  // er hva ordren har på lager nå – ikke om den noen gang har vært bokført.
  // En ordre som er åpnet på nytt, er motpostert til null, og da skal den
  // kunne legges inn igjen. Før talte vi bare linjene med grunn «ordre», og
  // en gjenåpnet ordre kom aldri inn på lager igjen.
  const fins = await db().execute({
    sql: `SELECT COALESCE(SUM(antall), 0) AS n FROM lager_bevegelser
           WHERE order_id = ? AND grunn IN ('ordre', 'reversert')`,
    args: [orderId],
  });
  if (Number(fins.rows[0]?.n || 0) > 0) return { ført: 0, grunn: "allerede bokført" };

  const l = await db().execute({
    sql: `SELECT card_id, card_name, finish, COALESCE(lager_condition, condition) AS condition, qty, qty_received, lager_fordeling
            FROM order_lines
             WHERE order_id = ? AND fjernet_at IS NULL AND kilde <> 'annet'`,
    args: [orderId],
  });

  // Fordelingen må stemme med mottatt antall på hver linje. Ellers ville
  // kort forsvunnet fra eller dukket opp i lageret.
  const feil = (l.rows as any[]).filter((x) => {
    const ford = lagerFordeling(x);
    return Object.values(ford).reduce((a, b) => a + b, 0) !== Number(x.qty_received ?? x.qty);
  });
  if (feil.length) {
    throw new HttpFeil(400, `Fordelingen på tilstander stemmer ikke med mottatt antall for: ${feil.map((x: any) => x.card_name).join(", ")}`);
  }

  const rader: Bevegelse[] = [];
  for (const x of l.rows as any[]) {
    for (const [c, antall] of Object.entries(lagerFordeling(x))) {
      if (antall > 0) {
        rader.push({
          card_id: String(x.card_id),
          finish: String(x.finish),
          condition: c as Condition,
          antall,
          grunn: "ordre",
          order_id: orderId,
        });
      }
    }
  }
  return { ført: await førBevegelser(rader) };
}

// Motposter i stedet for sletting. Da ser du at det skjedde, og hvorfor.
export async function reverserOrdre(orderId: number): Promise<{ ført: number; grunn?: string }> {
  const r = await db().execute({
    sql: `SELECT card_id, finish, condition, SUM(antall) AS n
            FROM lager_bevegelser WHERE order_id = ?
           GROUP BY card_id, finish, condition HAVING n <> 0`,
    args: [orderId],
  });
  if (!r.rows.length) return { ført: 0, grunn: "ingenting å reversere" };

  const rader: Bevegelse[] = (r.rows as any[]).map((x) => ({
    card_id: String(x.card_id),
    finish: String(x.finish),
    condition: String(x.condition) as Condition,
    antall: -Number(x.n),
    grunn: "reversert",
    order_id: orderId,
    notat: "Oppgjøret ble åpnet på nytt",
  }));
  return { ført: await førBevegelser(rader) };
}

// ── manuell justering ────────────────────────────────────────────────────────
// Ved nye utgivelser åpner du bokser og fører inn det du faktisk har. Du
// oppgir beholdningen, ikke differansen — bevegelsen regnes ut herfra, så du
// slipper å regne i hodet.
export async function settBeholdning(
  cardId: string,
  finish: string,
  condition: Condition,
  antall: number,
  grunn: Grunn = "manuell"
): Promise<{ før: number; etter: number; endring: number }> {
  const før = await beholdningFor(cardId, finish, condition);
  const mål = Math.max(0, Math.trunc(antall));
  const endring = mål - før;
  if (endring !== 0) {
    await førBevegelser([{ card_id: cardId, finish, condition, antall: endring, grunn }]);
  }
  return { før, etter: mål, endring };
}

// ── åpningsbeholdning ────────────────────────────────────────────────────────
// Det du allerede har i Mystore, ført inn som én bevegelse per kort med grunn
// «mystore». Da er det tydelig hva som er arvet og hva du har ført selv.
export async function åpningsbeholdningFraMystore(
  logg: (s: string) => void = console.log
): Promise<{ kort: number; stykker: number }> {
  const fins = await db().execute(
    "SELECT COUNT(*) AS n FROM lager_bevegelser WHERE grunn = 'mystore'"
  );
  if (Number(fins.rows[0]?.n || 0) > 0) {
    logg("Åpningsbeholdningen er allerede lagt inn. Kjør ikke denne to ganger.");
    return { kort: 0, stykker: 0 };
  }

  const r = await db().execute(
    "SELECT card_id, finish, qty FROM mystore_stock WHERE qty > 0"
  );
  // Alt som Near Mint. Mystore fører ikke tilstand, og NM er det du har i
  // praksis — avvik retter du ved telling.
  const rader: Bevegelse[] = (r.rows as any[]).map((x) => ({
    card_id: String(x.card_id),
    finish: String(x.finish),
    condition: "NM" as Condition,
    antall: Number(x.qty),
    grunn: "mystore" as Grunn,
    notat: "Åpningsbeholdning fra Mystore",
  }));

  let ført = 0;
  for (let i = 0; i < rader.length; i += 500) {
    ført += await førBevegelser(rader.slice(i, i + 500));
    if (i && i % 5000 === 0) logg(`  ${i} av ${rader.length}…`);
  }
  const stykker = rader.reduce((n, r) => n + r.antall, 0);
  logg(`Lagt inn ${ført} kort, ${stykker} eksemplarer til sammen.`);
  return { kort: ført, stykker };
}

// ── sammenligning ────────────────────────────────────────────────────────────
// Så lenge Mystore er fasit, er avviket det som forteller om modellen holder.
export async function avvikMotMystore(maks = 100) {
  // Var en FULL OUTER JOIN mellom mystore_stock og en gruppering av hele
  // lager_bevegelser. SQLite har ingen indeks å bruke på den, så den endte
  // som et kryssprodukt: 1,27 milliarder leste rader per kjøring, og ruta
  // kalles hver gang lagersammendraget åpnes. To besøk spiste månedskvoten.
  //
  // Nå hentes de to sidene hver for seg — to indekserte skanninger på noen
  // titusen rader — og sammenligningen gjøres her.
  const [m, b] = await Promise.all([
    db().execute("SELECT card_id, finish, qty FROM mystore_stock WHERE qty <> 0"),
    db().execute(`SELECT card_id, finish, SUM(antall) AS n
                    FROM lager_bevegelser GROUP BY card_id, finish HAVING n <> 0`),
  ]);

  const nøkkel = (c: string, f: string) => `${c}:${f}`;
  const kart = new Map<string, { card_id: string; finish: string; mystore: number; eget: number }>();

  for (const x of m.rows as any[]) {
    kart.set(nøkkel(String(x.card_id), String(x.finish)), {
      card_id: String(x.card_id),
      finish: String(x.finish),
      mystore: Number(x.qty || 0),
      eget: 0,
    });
  }
  for (const x of b.rows as any[]) {
    const k = nøkkel(String(x.card_id), String(x.finish));
    const rad = kart.get(k);
    if (rad) rad.eget = Number(x.n || 0);
    else kart.set(k, { card_id: String(x.card_id), finish: String(x.finish), mystore: 0, eget: Number(x.n || 0) });
  }

  const avvik = [...kart.values()]
    .filter((r) => r.mystore !== r.eget)
    .sort((a, b2) => Math.abs(b2.mystore - b2.eget) - Math.abs(a.mystore - a.eget))
    .slice(0, maks);
  if (!avvik.length) return [];

  // Navn hentes bare for de få radene som faktisk vises.
  const ider = [...new Set(avvik.map((a) => a.card_id))];
  const n = await db().execute({
    sql: `SELECT id, name, set_code FROM cards WHERE id IN (${ider.map(() => "?").join(",")})`,
    args: ider,
  });
  const navn = new Map((n.rows as any[]).map((x) => [String(x.id), x]));

  return avvik.map((a) => ({
    ...a,
    name: navn.get(a.card_id)?.name ?? null,
    set_code: navn.get(a.card_id)?.set_code ?? null,
  }));
}
