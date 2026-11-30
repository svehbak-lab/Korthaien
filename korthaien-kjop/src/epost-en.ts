// Engelske utgaver av e-postene til kunder som handlet på engelsk
// (salgsordrer.sprak = 'en'). De norske i epost.ts er urørt; denne fila brukes
// bare når en ordre er lagt inn på engelsk.
import { send, MIN_ADRESSE, trygg, beskjedRen, type Rettelse, type Utfall } from "./epost.js";

const kr = (øre: number) => {
  const n = Math.round(Number(øre) || 0);
  const tall = new Intl.NumberFormat("en-GB", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(n / 100);
  return `NOK ${tall}`;
};
const FINISH = (f: string) => (f === "foil" ? " (foil)" : "");

const RAMME = (innhold: string, undertittel: string) => `<!doctype html>
<html lang="en"><body style="margin:0;background:#f6f5f2;padding:24px 12px;
  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#22201d">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:10px;padding:28px">
    <div style="font-weight:700;font-size:17px;margin-bottom:2px">Korthaien</div>
    <div style="color:#7a746c;font-size:13px;margin-bottom:20px">${undertittel}</div>
    ${innhold}
    <hr style="border:none;border-top:1px solid #eae7e1;margin:26px 0 14px">
    <div style="color:#7a746c;font-size:12px;line-height:1.6">
      Reply to this email if you have any questions — it comes straight to me.<br>
      Korthaien · korthaien.no
    </div>
  </div>
</body></html>`;

function linjer(ls: any[]): string {
  const rader = ls.map((l, i) => `<tr style="border-bottom:1px solid #f1eee8">
      <td style="padding:6px 8px;color:#7a746c;font-size:13px">${i + 1}</td>
      <td style="padding:6px 8px">${trygg(l.card_name)}${FINISH(l.finish)}${l.utgave ? `<br><span style="font-size:12px;color:#7a746c">${trygg(l.utgave)}</span>` : ""}</td>
      <td style="padding:6px 8px;color:#7a746c;font-size:13px">${trygg(l.set_name)}${l.collector_number ? ` #${trygg(l.collector_number)}` : ""}${l.rarity ? `<br><span style="font-size:11px">${trygg(l.rarity)}</span>` : ""}</td>
      <td style="padding:6px 8px">${l.produkt_id != null ? "—" : trygg(l.condition)}</td>
      <td style="padding:6px 8px;text-align:right">${l.antall}</td>
      <td style="padding:6px 8px;text-align:right;white-space:nowrap">${kr(Number(l.enhet_ore) * Number(l.antall))}</td>
    </tr>`).join("");
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;margin:14px 0">
    <thead><tr style="text-align:left;border-bottom:1px solid #eae7e1;color:#7a746c;font-size:12px">
      <th style="padding:6px 8px">#</th><th style="padding:6px 8px">Card</th>
      <th style="padding:6px 8px">Edition</th><th style="padding:6px 8px">Condition</th>
      <th style="padding:6px 8px;text-align:right">Qty</th>
      <th style="padding:6px 8px;text-align:right">Total</th>
    </tr></thead><tbody>${rader}</tbody></table>`;
}

function summer(o: any) {
  const rabatt = Number(o.rabatt_ore) || 0;
  const rader: [string, string][] = [[`Cards (${o.antall_kort})`, kr(o.varer_ore)]];
  if (rabatt > 0) rader.push([`Discount (${o.rabattkode})`, `−${kr(rabatt)}`]);
  rader.push([`Shipping: ${o.frakt_navn}`, kr(o.frakt_ore)]);
  const totalRad = rader.length;
  rader.push(["Total", kr(Number(o.varer_ore) - rabatt + Number(o.frakt_ore))]);
  if (Number(o.gavekort_ore) > 0) rader.push([`Paid with gift card (${o.rabattkode})`, kr(o.gavekort_ore)]);
  if (Number(o.kreditt_ore) > 0) rader.push(["Paid with store credit", kr(o.kreditt_ore)]);
  if (Number(o.stripe_ore) > 0) rader.push([`Paid with ${o.betalingsmate === "vipps" ? "Vipps" : "card"}`, kr(o.stripe_ore)]);
  return {
    html: `<table style="width:100%;font-size:14px;margin:4px 0 16px">${rader.map(([a, b], i) =>
      `<tr><td style="padding:3px 8px;${i === totalRad ? "font-weight:700" : ""}">${trygg(a)}</td>
        <td style="padding:3px 8px;text-align:right;${i === totalRad ? "font-weight:700" : ""}">${b}</td></tr>`).join("")}</table>`,
    tekst: rader.map(([a, b]) => `${a}: ${b}`).join("\n"),
  };
}

const LANDNAVN = new Intl.DisplayNames(["en"], { type: "region" });
const adresse = (o: any) =>
  [o.kunde_navn, o.adresse, `${o.postnr || ""} ${o.poststed || ""}`.trim(),
    o.land && o.land !== "NO" ? (() => { try { return LANDNAVN.of(o.land); } catch { return o.land; } })() : "Norway"]
    .filter(Boolean).join("\n");

// EU standard model withdrawal form (Directive 2011/83/EU, Annex I(B)).
function angreskjema(o: any): string {
  const dato = o.betalt_at ? new Date(o.betalt_at).toLocaleDateString("en-GB", { timeZone: "Europe/Oslo" }) : "";
  const linje = '<span style="display:inline-block;min-width:220px;border-bottom:1px solid #b9b2a7">&nbsp;</span>';
  return `<div style="margin-top:22px;padding:14px 16px;border:1px solid #e3ded5;border-radius:8px;font-size:13px">
    <div style="font-weight:700;font-size:14px;margin-bottom:2px">Model withdrawal form</div>
    <div style="color:#7a746c;margin-bottom:10px">Complete and return this form only if you wish to withdraw from the contract. You can just as well reply to this email and say that you withdraw.</div>
    <div>To: Korthaien Svein-Harald Bakke, korthaien@gmail.com</div>
    <div style="margin-top:6px">I hereby give notice that I withdraw from my contract of sale of the following goods: order <b>${trygg(o.ordrenr)}</b> ${linje}</div>
    <div style="margin-top:6px">Ordered on: ${trygg(dato)} &nbsp; Received on: ${linje}</div>
    <div style="margin-top:6px">Name of consumer: ${trygg(o.kunde_navn || "")}</div>
    <div style="margin-top:6px">Address of consumer: ${trygg([o.adresse, `${o.postnr || ""} ${o.poststed || ""}`.trim()].filter(Boolean).join(", "))}</div>
    <div style="margin-top:6px">Date: ${linje}</div>
    <div style="margin-top:6px">Signature of consumer (only if this form is sent on paper): ${linje}</div>
  </div>`;
}

export async function bekreftelseEn(o: any): Promise<Utfall> {
  const s = summer(o);
  const adr = adresse(o);
  const utland = o.land && o.land !== "NO";
  const html = RAMME(
    `<h2 style="font-size:20px;margin:0 0 6px">Thank you for your order!</h2>
     <p style="margin:0 0 14px">Order number <b>${trygg(o.ordrenr)}</b>. Payment has been received, and I'll pack
     your cards as soon as I can. You'll get another email when the parcel is on its way.</p>
     ${linjer(o.linjer)}
     ${s.html}
     <div style="font-size:13px;color:#7a746c;margin-bottom:4px">Ships to</div>
     <div style="white-space:pre-line;margin-bottom:14px">${trygg(adr)}</div>
     ${o.kunde_notat ? `<div style="font-size:13px;color:#7a746c;margin-bottom:4px">Your comment</div>
       <div style="white-space:pre-line;margin-bottom:14px">${trygg(o.kunde_notat)}</div>` : ""}
     <p style="font-size:13px;color:#7a746c;margin:14px 0 0">${utland
       ? "The order is shipped from Norway, which is outside the EU, and is sold without Norwegian VAT. You may have to pay import VAT, duty and a handling fee in your country on delivery."
       : `The cards are sold under the margin scheme for second-hand goods, so VAT is not shown for them.${Number(o.mva_varer_ore) > 0 ? ` Sealed products include 25% VAT (${kr(Math.round(Number(o.mva_varer_ore) / 5))}).` : ""} Shipping includes 25% VAT${Number(o.frakt_ore) > 0 ? ` (${kr(Math.round(Number(o.frakt_ore) / 5))})` : ""}.`}
     Right of withdrawal: 14 days from when you receive the goods. Korthaien Svein-Harald Bakke, org. no. 914 503 493, Norway.</p>
     ${angreskjema(o)}`,
    "Order confirmation"
  );
  const tekst = [
    `Thank you for your order! Order number ${o.ordrenr}.`, "",
    ...o.linjer.map((l: any, i: number) =>
      `${i + 1}. ${l.card_name}${FINISH(l.finish)}${l.utgave ? ` (${l.utgave})` : ""} — ${l.set_name}${l.collector_number ? ` #${l.collector_number}` : ""}${l.rarity ? ` [${l.rarity}]` : ""}, ${l.condition}, ${l.antall} pcs, ${kr(Number(l.enhet_ore) * Number(l.antall))}`),
    "", s.tekst, "", "Ships to:", adr,
  ].join("\n");
  return send({ til: String(o.email), bcc: MIN_ADRESSE(), emne: `Order confirmation ${o.ordrenr} — Korthaien`, html, tekst });
}

function penger(r: { til_kort_ore: number; til_kreditt_ore: number; til_gavekort_ore: number; betalt_med: string }, sum: number) {
  const hvor = [
    r.til_kort_ore ? `${kr(r.til_kort_ore)} back to ${r.betalt_med === "Vipps" ? "Vipps" : "the card you paid with"}` : "",
    r.til_kreditt_ore ? `${kr(r.til_kreditt_ore)} as store credit on your account` : "",
    r.til_gavekort_ore ? `${kr(r.til_gavekort_ore)} back on the gift card` : "",
  ].filter(Boolean);
  const tid = r.til_kort_ore ? " It may take a few days before the amount shows at your bank." : "";
  return sum > 0 ? `You'll get ${kr(sum)} back: ${hvor.join(", ")}.${tid}` : "";
}

function rettelse(rettelser: Rettelse[] = [], betaltMed: string) {
  if (!rettelser.length) return null;
  const sum = (k: keyof Rettelse) => rettelser.reduce((n, r) => n + (Number(r[k]) || 0), 0);
  const alle = rettelser.flatMap((r) => r.linjer);
  return {
    intro: intro(alle),
    linjer: alle.map((l) => (l.frakt ? `Shipping adjusted` : l.tekst ?? `${l.card_name}: ${l.fra} → ${l.til} pcs`)),
    penger: penger({ til_kort_ore: sum("til_kort_ore"), til_kreditt_ore: sum("til_kreditt_ore"), til_gavekort_ore: sum("til_gavekort_ore"), betalt_med: betaltMed }, sum("refusjon_ore")),
  };
}
function intro(ls: { frakt?: boolean }[]) {
  const kort = ls.some((l) => !l.frakt), frakt = ls.some((l) => l.frakt);
  if (kort && frakt) return "I've corrected your order: some of what you ordered was missing, and the shipping has been adjusted:";
  if (frakt) return "I've adjusted the shipping on your order:";
  return "Sorry! When I packed your order, I was missing some of what you ordered:";
}
function boks(beskjed: unknown, rettelser: Rettelse[] | undefined, betaltMed: string) {
  const b = beskjedRen(beskjed);
  const r = rettelse(rettelser, betaltMed);
  if (!b && !r) return { html: "", tekst: "" };
  return {
    html: `<div style="background:#fff6dc;border-left:4px solid #e0a800;border-radius:6px;padding:12px 14px;margin:0 0 18px;line-height:1.55">
      <div style="font-size:12px;color:#7a5b00;font-weight:600;margin-bottom:4px">${r ? "Change to your order" : "Message from Korthaien"}</div>
      ${b ? `<div style="white-space:pre-line;margin-bottom:${r ? 8 : 0}px">${trygg(b)}</div>` : ""}
      ${r ? `<div>${trygg(r.intro)}</div><ul style="margin:4px 0 8px;padding-left:18px">${r.linjer.map((x) => `<li>${trygg(x)}</li>`).join("")}</ul><div>${trygg(r.penger)}</div>` : ""}
    </div>`,
    tekst: [r ? "CHANGE TO YOUR ORDER" : "MESSAGE FROM KORTHAIEN", b, r ? [r.intro, ...r.linjer.map((x) => `- ${x}`), r.penger].join("\n") : ""].filter(Boolean).join("\n") + "\n\n",
  };
}

export async function kanselleringEn(o: any, r: { til_kort_ore: number; til_kreditt_ore: number; til_gavekort_ore: number; betalt_med: string; beskjed?: string; rettelser?: Rettelse[] }): Promise<Utfall> {
  const p = penger(r, r.til_kort_ore + r.til_kreditt_ore + r.til_gavekort_ore);
  const bx = boks(r.beskjed, r.rettelser, r.betalt_med);
  return send({
    til: String(o.email), bcc: MIN_ADRESSE(), emne: `Order ${o.ordrenr} has been cancelled — Korthaien`,
    html: RAMME(`${bx.html}<h2 style="font-size:20px;margin:0 0 6px">Your order has been cancelled</h2>
       <p>Order <b>${trygg(o.ordrenr)}</b> has been cancelled.</p>${p ? `<p>${trygg(p)}</p>` : ""}
       <p style="font-size:13px;color:#7a746c">Questions? Reply to this email.</p>`, "Cancelled"),
    tekst: bx.tekst + [`Order ${o.ordrenr} has been cancelled.`, p, "Questions? Reply to this email."].filter(Boolean).join("\n\n"),
  });
}

export async function justeringEn(o: any, j: { linjer: { card_name: string; fra: number; til: number }[]; frakt?: { fra: number; til: number } | null; refusjon_ore: number; til_kort_ore: number; til_kreditt_ore: number; til_gavekort_ore: number; betalt_med: string; beskjed?: string }): Promise<Utfall> {
  const ls = [...j.linjer.map((l) => `${l.card_name}: ${l.fra} → ${l.til} pcs`), ...(j.frakt ? [`Shipping: ${kr(j.frakt.fra)} → ${kr(j.frakt.til)}`] : [])];
  const inn = intro([...j.linjer.map(() => ({})), ...(j.frakt ? [{ frakt: true }] : [])]);
  const p = penger(j, j.refusjon_ore);
  const bx = boks(j.beskjed, [], j.betalt_med);
  return send({
    til: String(o.email), bcc: MIN_ADRESSE(), emne: `Change to order ${o.ordrenr} — Korthaien`,
    html: RAMME(`${bx.html}<h2 style="font-size:20px;margin:0 0 6px">A change to your order</h2>
       <p>Order <b>${trygg(o.ordrenr)}</b>. ${trygg(inn)}</p>
       <ul style="margin:0 0 14px;padding-left:18px">${ls.map((x) => `<li>${trygg(x)}</li>`).join("")}</ul>
       <p>${trygg(p)}</p>${o.status === "sendt" ? "" : "<p>The rest of the order will be shipped as usual.</p>"}`, "Change to your order"),
    tekst: bx.tekst + [`Order ${o.ordrenr}. ${inn}`, ...ls.map((x) => `- ${x}`), "", p, o.status === "sendt" ? "" : "The rest of the order will be shipped as usual."].join("\n"),
  });
}

export async function sendtEn(o: any, beskjed?: string, rettelser: Rettelse[] = []): Promise<Utfall> {
  const henting = /\bhent/i.test(String(o.frakt_navn || ""));
  const bm = o?.betalingsmate === "vipps" ? "Vipps" : "kort";
  const bx = boks(beskjed, rettelser, bm);
  const utland = o.land && o.land !== "NO";
  const spor = o.sporingsnr
    ? `<p>Tracking number: <b>${trygg(o.sporingsnr)}</b>. You can follow the parcel at
       <a href="https://sporing.posten.no/sporing/${encodeURIComponent(o.sporingsnr)}">posten.no</a>${utland ? " and with the postal service in your country" : ""}.</p>`
    : "";
  return send({
    til: String(o.email),
    emne: henting ? `Order ${o.ordrenr} is ready for pickup — Korthaien` : `Order ${o.ordrenr} has shipped — Korthaien`,
    html: RAMME(bx.html + (henting
      ? `<h2 style="font-size:20px;margin:0 0 6px">Ready for pickup</h2><p>Order <b>${trygg(o.ordrenr)}</b> is packed and ready. Reply to this email to arrange a time.</p>`
      : `<h2 style="font-size:20px;margin:0 0 6px">Your parcel is on its way</h2><p>Order <b>${trygg(o.ordrenr)}</b> has been handed to the post office.</p>${spor}`),
      henting ? "Ready for pickup" : "Order shipped"),
    tekst: bx.tekst + (henting
      ? `Order ${o.ordrenr} is ready for pickup. Reply to this email to arrange a time.`
      : `Order ${o.ordrenr} has shipped.${o.sporingsnr ? ` Tracking number: ${o.sporingsnr}.` : ""}`),
  });
}
