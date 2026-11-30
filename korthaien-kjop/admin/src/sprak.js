// ─────────────────────────────────────────────────────────────────────────────
// SPRÅK
// ─────────────────────────────────────────────────────────────────────────────
// Butikken er skrevet på norsk, og den norske teksten er selve nøkkelen:
// t("Legg i kurven") gir nøyaktig den teksten tilbake så lenge språket er
// norsk. Engelsk slås opp i sprak-en.js; mangler en oversettelse, vises norsk.
// Så lenge engelsk ikke er slått på, er t() bare en gjennomgang.
//
// Plassholdere: t("{0} i kurven", [3]) → «3 i kurven».
import EN from "./sprak-en.js";

let språk = "no";
export const hentSpråk = () => språk;
export const erEngelsk = () => språk === "en";

export function settSpråk(s) {
  språk = s === "en" ? "en" : "no";
  try { document.documentElement.lang = språk === "en" ? "en" : "no"; } catch {}
}

const fyll = (tekst, verdier) =>
  verdier
    ? tekst.replace(/\{\{|\}\}|\{(\w+)\}/g, (m, k) => (m === "{{" ? "{" : m === "}}" ? "}" : k in verdier ? String(verdier[k]) : m))
    : tekst.replace(/\{\{/g, "{").replace(/\}\}/g, "}");

export function t(tekst, verdier) {
  if (tekst == null) return tekst;
  let ut = String(tekst);
  if (språk === "en") {
    // Mellomrom foran og bak er en del av teksten der den står, ikke av ordet.
    const [, før, kjerne, etter] = ut.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (EN[kjerne] !== undefined) ut = før + EN[kjerne] + etter;
  }
  return fyll(ut, verdier);
}

// Datoer og klokkeslett i riktig språk.
export const lokal = () => (språk === "en" ? "en-GB" : "nb-NO");

// Språkvalget i toppen vises bare når engelsk er slått på (eller du som
// admin forhåndsviser). Ellers ser kundene butikken nøyaktig som før.
let valg = false;
export const settValgSynlig = (v) => { valg = !!v; };
export const valgSynlig = () => valg;
export function byttSpråk(s) {
  try { localStorage.setItem("kh_sprak", s); } catch {}
  const u = new URL(window.location.href);
  u.searchParams.delete("lang");
  window.location.href = u.toString();
}
