// Fraktetiketter fra Bring (Mybring Booking API).
//
// Fra en salgsordre lager vi en sending hos Bring med adressen, kontakt-
// opplysningene og — til utlandet — tolldeklarasjonen fra ordren. Bring
// svarer med sendingsnummer og en PDF-etikett som skrives ut og festes på
// pakken. Frakten faktureres kundenummeret.
//
// Nøkkelen ligger i miljøvariablene på Render (MYBRING_UID, MYBRING_API_KEY,
// MYBRING_KUNDENR), aldri i databasen. Så lenge «testmodus» er på i
// innstillingene, merkes bestillingene som test: ingen ekte sending og
// ingen faktura.
import { db, hentSettings } from "./db.js";

const BASE = "https://api.bring.com";

export function bringKonfig() {
  const uid = process.env.MYBRING_UID?.trim();
  const key = process.env.MYBRING_API_KEY?.trim();
  const kundenr = process.env.MYBRING_KUNDENR?.trim();
  return uid && key && kundenr ? { uid, key, kundenr } : null;
}

// Navn på produktene vi kjenner. Bring oppgir bare koden; ukjente vises med koden.
export const PRODUKTNAVN: Record<string, string> = {
  "3584": "Pakke i postkassen",
  "3570": "Pakke i postkassen (RFID)",
  "5800": "Pakke til hentested",
  "5600": "Pakke levert hjem",
  "5000": "Pakke til bedrift",
  "3639": "Brevpakke Utland",
  "3636": "Rekommandert Sending, lite brev",
  "3637": "Rekommandert Sending, stort brev",
  "0340": "PickUp Parcel (hentested, ikke Tyskland)",
  "0330": "Business Parcel (til bedrifter)",
  "3625": "Bud Premium (innenlands)",
  "3627": "Bud Standard (innenlands)",
  "3629": "Bud Økonomi (innenlands)",
  "0344": "Pakkeboks",
  PICKUP_PARCEL: "PickUp Parcel",
  BUSINESS_PARCEL: "Business Parcel",
};

// Til utlandet kan disse brukes på listepris, uten egen avtale, selv om
// kundeoppslaget ikke viser dem (det viser bare produktene i avtalen — for
// Korthaien er det budtjenester). Numrene er fra Brings API-oversikt.
// Rekommandert Sending (3636/3637) er bare for dokumenter til utlandet, ikke
// varer — derfor ikke med.
const ALLTID = ["3639", "0340", "0330"];
// Rekommandert Sending er brev med tilleggstjenesten «Rekommandert» (2000).
const TILLEGG: Record<string, string[]> = { "3636": ["2000"], "3637": ["2000"] };

// Vekt og mål når «Print lapp» fyller inn selv: kortene veier rundt 2 g hver,
// emballasjen rundt 30 g. Mål etter fraktmåten: brev er flate, pakker litt tykkere.
export function autoValg(o: any, produkt: string): Pakkevalg {
  const kort = Math.max(1, Number(o.antall_kort) || 1);
  const brev = ["3639", "3636", "3637"].includes(produkt);
  return { produkt, vekt_g: 30 + kort * 2, lengde: brev ? 23 : 25, bredde: brev ? 16 : 18, hoyde: brev ? 2 : 3 };
}

type Svar = { ok: boolean; status: number; data: any };
let hent: (url: string, init: any) => Promise<Svar> = async (url, init) => {
  const r = await fetch(url, init);
  const tekst = await r.text();
  let data: any = null;
  try { data = tekst ? JSON.parse(tekst) : null; } catch { data = { tekst }; }
  return { ok: r.ok, status: r.status, data };
};
export function _brukHent(f: typeof hent) { hent = f; }

function hoder(k: NonNullable<ReturnType<typeof bringKonfig>>, test = false) {
  return {
    "X-Mybring-API-Uid": k.uid,
    "X-Mybring-API-Key": k.key,
    "X-Bring-Client-URL": process.env.SHOP_URL || "https://korthaien.no",
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(test ? { "X-Bring-Test-Indicator": "true" } : {}),
  };
}

let produktCache: { tid: number; liste: string[] } | null = null;
let navnCache: Record<string, string> = {};

// Kundeoppslaget gir bare produktnumre. Fraktguiden (Shipping Guide API)
// oppgir visningsnavn; vi spør om en sending til Sverige og en innenlands, og
// tar navnene vi får. Feiler det, vises numrene som før.
function finnNavn(o: any, ut: Record<string, string>) {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) return o.forEach((x) => finnNavn(x, ut));
  const id = o.id ?? o.productId ?? o.product?.id;
  const navn = o.guiInformation?.displayName ?? o.guiInformation?.productName ?? o.productInformation?.displayName ?? o.displayName ?? o.productName;
  if (id != null && typeof navn === "string" && navn.trim()) ut[String(id)] = navn.trim();
  for (const v of Object.values(o)) if (v && typeof v === "object") finnNavn(v, ut);
}
async function produktnavn(k: NonNullable<ReturnType<typeof bringKonfig>>, ider: string[]) {
  const ut: Record<string, string> = {};
  if (!ider.length) return ut;
  for (const [land, postnr] of [["SE", "11122"], ["DE", "10115"], ["NO", "0150"]]) {
    const q = new URLSearchParams({ fromcountry: "NO", frompostalcode: "0150", tocountry: land, topostalcode: postnr, weight: "100", customerNumber: k.kundenr, language: "no" });
    ider.forEach((id) => q.append("product", id));
    const r = await hent(`${BASE}/shippingguide/api/v2/products?${q}`, { headers: hoder(k) });
    if (r.ok) finnNavn(r.data, ut);
    if (ider.every((id) => ut[id])) break;
  }
  return ut;
}

// Hva er satt opp, og hvilke produkter har kundenummeret avtale på?
export async function bringStatus() {
  const k = bringKonfig();
  const s: any = await hentSettings();
  const test = s.bring_test !== false;
  if (!k) return { konfigurert: false, test };
  try {
    if (!produktCache || Date.now() - produktCache.tid > 3600_000) {
      const r = await hent(`${BASE}/customer-info/customers`, { headers: hoder(k) });
      if (!r.ok) throw new Error(feiltekst(r));
      const kunde = (r.data?.customers || []).find((c: any) => String(c.customerNumber) === k.kundenr);
      if (!kunde) throw new Error(`Mybring-brukeren har ikke tilgang til kundenummer ${k.kundenr}.`);
      produktCache = { tid: Date.now(), liste: (kunde.products || []).map(String) };
      navnCache = await produktnavn(k, produktCache.liste).catch(() => ({}));
    }
    return {
      konfigurert: true, test, kundenr: k.kundenr,
      produkter: [...ALLTID, ...produktCache.liste.filter((id) => !ALLTID.includes(id))]
        .map((id) => ({ id, navn: navnCache[id] ? `${navnCache[id]} (${id})` : PRODUKTNAVN[id] || id })),
    };
  } catch (e: any) {
    return { konfigurert: true, test, kundenr: k.kundenr, produkter: [], feil: e?.message || "Fikk ikke kontakt med Bring." };
  }
}

function feiltekst(r: Svar): string {
  const feil = r.data?.consignments?.[0]?.errors?.[0] || r.data?.errors?.[0];
  const m = feil?.messages?.find((x: any) => x.lang === "no") || feil?.messages?.[0];
  if (m) return `${m.message}${m.details ? ` (${m.details})` : ""}`;
  if (r.status === 401 || r.status === 403) return "Bring godtok ikke API-nøkkelen. Sjekk MYBRING_UID og MYBRING_API_KEY på Render.";
  return `Bring svarte ${r.status}.`;
}

export type Pakkevalg = { produkt: string; vekt_g: number; lengde: number; bredde: number; hoyde: number };

const telefon = (t: string | null | undefined, land: string) => {
  const ren = String(t || "").replace(/[^\d+]/g, "");
  if (!ren) return undefined;
  if (ren.startsWith("+")) return ren;
  if (ren.startsWith("00")) return "+" + ren.slice(2);
  return land === "NO" && ren.length === 8 ? "+47" + ren : ren;
};

// Bygger forespørselen. Egen funksjon, så testene kan se hva som sendes.
export function bookingForespørsel(o: any, valg: Pakkevalg, avsender: any, kundenr: string, nå = new Date()) {
  const land = String(o.land || "NO").toUpperCase();
  const kg = Math.max(0.01, Math.round(valg.vekt_g) / 1000);
  const consignment: any = {
    shippingDateTime: nå.toISOString(),
    product: {
      id: valg.produkt, customerNumber: kundenr,
      ...(TILLEGG[valg.produkt] ? { additionalServices: TILLEGG[valg.produkt].map((id) => ({ id })) } : {}),
    },
    parties: {
      sender: {
        name: avsender.navn, addressLine: avsender.adresse, postalCode: avsender.postnr,
        city: avsender.poststed, countryCode: "NO", reference: o.ordrenr,
        contact: { name: avsender.navn, email: avsender.epost || undefined, phoneNumber: telefon(avsender.telefon, "NO") },
      },
      recipient: {
        name: o.kunde_navn, addressLine: o.adresse, postalCode: o.postnr, city: o.poststed, countryCode: land,
        reference: o.ordrenr,
        contact: { name: o.kunde_navn, email: o.email || undefined, phoneNumber: telefon(o.telefon, land) },
      },
    },
    packages: [{
      weightInKg: kg,
      dimensions: { lengthInCm: valg.lengde, widthInCm: valg.bredde, heightInCm: valg.hoyde },
      goodsDescription: "Trading cards",
      correlationId: o.ordrenr,
    }],
  };
  // Ut av Norge: tolldeklarasjon med innholdet og verdien av kortene.
  if (land !== "NO") {
    consignment.customsInformation = {
      consent: true,
      natureOfCargo: { type: "SALE_OF_GOODS" },
      customsDeclarations: [{
        amount: Math.round(Number(o.varer_ore || 0)) / 100,
        currency: "NOK",
        countryCodeOrigin: "NO",
        customsArticleNumber: "950440",
        goodsDescription: "Trading cards",
        grossWeight: kg,
        netWeight: kg,
        numberOfPieces: Math.max(1, Number(o.antall_kort) || 1),
        // EU krever selgerens varenummer (M-PID) på B2C-pakker. Alle kortene
        // føres som én linje — én varelinje gir ett gebyr, ikke ett per kort.
        productIdentifiers: { merchant: "KH-MTG-CARDS" },
        salesOrder: { orderNumber: String(o.ordrenr) },
      }],
    };
  }
  return { consignments: [consignment] };
}

export function sjekkAvsender(a: any): string | null {
  const mangler = [["adresse", "adresse"], ["postnr", "postnummer"], ["poststed", "poststed"], ["telefon", "telefon"]]
    .filter(([k]) => !String(a?.[k] || "").trim()).map(([, n]) => n);
  return mangler.length ? `Avsenderen mangler ${mangler.join(", ")}. Fyll det inn under Frakt → Bring.` : null;
}

export async function hentAvsender() {
  const s: any = await hentSettings();
  return {
    navn: s.avsender_navn || s.firmanavn || "Korthaien",
    adresse: s.avsender_adresse || "", postnr: s.avsender_postnr || "", poststed: s.avsender_poststed || "",
    telefon: s.avsender_telefon || "", epost: s.avsender_epost || "",
  };
}

// Lager sendingen. Lagrer etikettlenken på ordren, og sendingsnummeret som
// sporingsnummer når det ikke er en test.
export async function lagEtikett(o: any, valg: Pakkevalg) {
  const k = bringKonfig();
  if (!k) throw new Error("Bring er ikke satt opp. Legg inn MYBRING_UID, MYBRING_API_KEY og MYBRING_KUNDENR på Render.");
  const s: any = await hentSettings();
  const test = s.bring_test !== false;
  const avsender = await hentAvsender();
  const mangler = sjekkAvsender(avsender);
  if (mangler) throw new Error(mangler);
  for (const [f, n] of [["adresse", "adresse"], ["postnr", "postnummer"], ["poststed", "poststed"]] as const) {
    if (!String(o[f] || "").trim()) throw new Error(`Ordren mangler ${n}.`);
  }
  if (!valg.produkt) throw new Error("Velg fraktprodukt.");
  if (!(valg.vekt_g > 0) || !(valg.lengde > 0) || !(valg.bredde > 0) || !(valg.hoyde > 0)) {
    throw new Error("Fyll inn vekt og mål.");
  }

  const r = await hent(`${BASE}/booking/api/create`, {
    method: "POST", headers: hoder(k, test),
    body: JSON.stringify(bookingForespørsel(o, valg, avsender, k.kundenr)),
  });
  const c = r.data?.consignments?.[0];
  if (!r.ok || c?.errors?.length || !c?.confirmation) throw new Error(feiltekst(r));
  const sendingsnr = String(c.confirmation.consignmentNumber || "");
  const etikett = c.confirmation.links?.labels || c.confirmation.labels?.link || null;
  await db().execute({
    sql: `UPDATE salgsordrer SET bring_etikett_url = ?, bring_sendingsnr = ?, bring_test = ?,
                 sporingsnr = CASE WHEN ? = 0 THEN ? ELSE sporingsnr END
           WHERE id = ?`,
    args: [etikett, sendingsnr, test ? 1 : 0, test ? 1 : 0, sendingsnr, o.id],
  });
  // Husk valgene for fraktmåten, så neste ordre med samme frakt er forhåndsutfylt.
  if (o.frakt_id) {
    await db().execute({
      sql: "UPDATE frakt_alternativer SET bring_oppsett = ? WHERE id = ?",
      args: [JSON.stringify(valg), o.frakt_id],
    }).catch(() => {});
  }
  return { sendingsnr, etikett_url: etikett, test, sporing: c.confirmation.links?.tracking || null };
}
