import { Ønskeliste } from "./Onske.jsx";
import SettStabel from "./SettStabel.jsx";
import { Overgangstekst } from "./Kunder.jsx";
import { createContext, useContext, useEffect, useMemo, useState, useCallback } from "react";
import { kunde as kapi, kroner } from "../api.js";
import { LandVelger, soneFor, landnavn } from "../land.jsx";
import { t, lokal, hentSpråk, erEngelsk } from "../sprak.js";

// ─────────────────────────────────────────────────────────────────────────────
// HANDEL
// ─────────────────────────────────────────────────────────────────────────────
// Handlekurven, kassen, kvitteringen, innloggingen og «Min side».
//
// Kurven bor i nettleseren og ikke på serveren: en kurv er et ønske, ikke en
// avtale, og den skal overleve at kunden lukker fanen. Serveren ser den først
// når kassen åpnes — og da regnes pris og beholdning på nytt der. Det som
// står her, er bare det kunden valgte, og et bilde av prisen for visning.
//
// Kortene holdes av når kassen åpnes, ikke når de legges i kurven.

const LAGER = "kh_kurv";
const Handel = createContext(null);
export const useHandel = () => useContext(Handel);

const nøkkel = (l) => `${l.card_id}:${l.finish}:${l.condition}`;

function lesKurv() {
  try {
    const v = JSON.parse(localStorage.getItem(LAGER) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function HandelProvider({ children }) {
  const [linjer, setLinjer] = useState(lesKurv);
  const [konto, setKonto] = useState({ kunde: null, kreditt_ore: 0, google: false, lastet: false });

  useEffect(() => {
    try {
      localStorage.setItem(LAGER, JSON.stringify(linjer));
    } catch {
      // Privat vindu eller full lagring: kurven lever da bare til fanen lukkes.
    }
  }, [linjer]);

  const oppdaterKonto = useCallback(async () => {
    try {
      const r = await kapi.meg();
      setKonto({ ...r, lastet: true });
      return r.kunde;
    } catch {
      setKonto((k) => ({ ...k, lastet: true }));
      return null;
    }
  }, []);
  useEffect(() => {
    oppdaterKonto();
  }, []);

  const verdi = useMemo(() => {
    const legg = (vare, antall = 1) =>
      setLinjer((ls) => {
        const k = nøkkel(vare);
        const før = ls.find((l) => nøkkel(l) === k);
        const maks = vare.maks ?? før?.maks ?? 99;
        if (før) return ls.map((l) => (nøkkel(l) === k ? { ...l, ...vare, antall: Math.min(maks, l.antall + antall) } : l));
        return [...ls, { ...vare, antall: Math.min(maks, antall) }];
      });
    return {
      linjer,
      antall: linjer.reduce((n, l) => n + l.antall, 0),
      legg,
      settAntall: (k, antall) =>
        setLinjer((ls) => (antall > 0 ? ls.map((l) => (nøkkel(l) === k ? { ...l, antall } : l)) : ls.filter((l) => nøkkel(l) !== k))),
      fjern: (k) => setLinjer((ls) => ls.filter((l) => nøkkel(l) !== k)),
      tøm: () => setLinjer([]),
      iKurven: (v) => linjer.find((l) => nøkkel(l) === nøkkel(v))?.antall || 0,
      ...konto,
      oppdaterKonto,
    };
  }, [linjer, konto, oppdaterKonto]);

  return <Handel.Provider value={verdi}>{children}</Handel.Provider>;
}

// ── knappen i lista og på kortsiden ─────────────────────────────────────────
export function LeggIKurven({ kort, finish, tilstand, liten, stil }) {
  const h = useHandel();
  const [lagt, setLagt] = useState(false);
  const vare = {
    card_id: kort.id,
    finish,
    condition: tilstand.condition,
    navn: kort.name,
    set_name: kort.set_name,
    collector_number: kort.collector_number,
    image_uri: kort.image_uri,
    enhet_ore: tilstand.ore,
    maks: tilstand.lager,
  };
  const har = h.iKurven(vare);
  const fullt = har >= tilstand.lager;
  if (!tilstand.lager) {
    return liten ? <span className="dempet" style={{ fontSize: 13 }}>{t("Utsolgt")}</span> : (
      <button className={`knapp ${liten ? "liten" : "primar"}`} style={stil} disabled>{t("Utsolgt")}</button>
    );
  }
  return (
    <button
      className={`knapp ${liten ? "liten" : "primar"}`}
      style={stil}
      disabled={fullt}
      title={fullt ? t("Du har alle {0} i kurven", [tilstand.lager]) : undefined}
      onClick={() => {
        h.legg(vare, 1);
        setLagt(true);
        setTimeout(() => setLagt(false), 1400);
      }}
    >
      {lagt ? t("Lagt i kurven ✓") : fullt ? t("{0} i kurven", [har]) : har ? t("Legg i kurven ({0})", [har]) : t("Legg i kurven")}
    </button>
  );
}

// Sealed og komplette sett: én pris, ingen tilstand. card_id er «p:<id>».
export function LeggProduktIKurven({ produkt: p }) {
  const h = useHandel();
  const [lagt, setLagt] = useState(false);
  const vare = {
    card_id: `p:${p.id}`, finish: "nonfoil", condition: "NM", navn: p.navn,
    set_name: p.type === "komplettsett" ? "Komplette sett" : "Sealed",
    image_uri: p.bilde_url, enhet_ore: p.pris_ore, maks: p.antall,
  };
  const har = h.iKurven(vare);
  if (!p.antall) return <button className="knapp liten" disabled>{t("Utsolgt")}</button>;
  const fullt = har >= p.antall;
  return (
    <button
      className="knapp liten primar"
      disabled={fullt}
      onClick={() => { h.legg(vare, 1); setLagt(true); setTimeout(() => setLagt(false), 1400); }}
    >
      {lagt ? t("Lagt i kurven ✓") : fullt ? t("{0} i kurven", [har]) : har ? t("Legg i kurven ({0})", [har]) : t("Legg i kurven")}
    </button>
  );
}

const finishTekst = (f) => (f === "foil" ? " · foil" : "");

// ── kurven ──────────────────────────────────────────────────────────────────
export function KurvSide({ onKasse, onHandleVidere, melding }) {
  const h = useHandel();
  const [priset, setPriset] = useState(null);
  const [feil, setFeil] = useState("");

  // Prisen og beholdningen hentes fra serveren hver gang kurven endres. Det
  // som står lagret i nettleseren kan være dager gammelt.
  useEffect(() => {
    if (!h.linjer.length) return setPriset([]);
    let avbrutt = false;
    kapi
      .kurv(h.linjer.map(({ card_id, finish, condition, antall }) => ({ card_id, finish, condition, antall })))
      .then((r) => !avbrutt && setPriset(r.linjer))
      .catch((e) => !avbrutt && setFeil(t(e.message)));
    return () => {
      avbrutt = true;
    };
  }, [h.linjer]);

  if (!h.linjer.length) {
    return (
      <div className="panel">
        <div className="krop">
          <h2 style={{ marginTop: 0 }}>{t("Handlekurven er tom")}</h2>
          {melding && <p>{melding}</p>}
          <p className="dempet">{t("Søk etter kort øverst, eller bla i settene.")}</p>
          <button className="knapp primar" onClick={onHandleVidere}>{t("Til butikken")}</button>
        </div>
      </div>
    );
  }
  if (!priset) return <p className="dempet">{t("Henter priser…")}</p>;

  const sum = priset.reduce((n, l) => n + l.enhet_ore * Math.min(l.antall, l.tilgjengelig), 0);
  const problemer = priset.filter((l) => l.feil);
  const antall = priset.reduce((n, l) => n + l.antall, 0);

  return (
    <>
      <h1 style={{ marginBottom: 12 }}>{t("Handlekurv")}</h1>
      {melding && <div className="varsel ok" style={{ marginBottom: 12 }}>{melding}</div>}
      {feil && <div className="varsel feil">{feil}</div>}
      {problemer.length > 0 && (
        <div className="panel" style={{ borderColor: "var(--feil)", marginBottom: 14 }}>
          <div className="krop rad-flex">
            <span>
              {problemer.length === 1 ? t("Ett kort") : `${problemer.length} kort`}{t(" i kurven er ikke tilgjengelig i det antallet du har valgt.")}</span>
            <button
              className="knapp liten"
              style={{ marginLeft: "auto" }}
              onClick={() => {
                for (const l of problemer) h.settAntall(nøkkel(l), l.enhet_ore ? l.tilgjengelig : 0);
              }}
            >{t("Juster kurven")}</button>
          </div>
        </div>
      )}
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th className="b-kun-bred" style={{ width: 56 }} />
              <th>{t("Kort")}</th>
              <th>{t("Tilstand")}</th>
              <th className="h b-kun-bred">{t("Pris")}</th>
              <th className="h">{t("Antall")}</th>
              <th className="h">{t("Sum")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {priset.map((l) => {
              const k = nøkkel(l);
              const valg = Math.max(l.antall, l.tilgjengelig, 1);
              return (
                <tr key={k}>
                  <td className="b-kun-bred">
                    {l.image_uri ? (
                      <img src={l.image_uri} alt="" style={{ width: 44, borderRadius: 3, display: "block" }} />
                    ) : l.produkt_type === "komplettsett" && l.set_code ? (
                      <div style={{ width: 44 }}><SettStabel setCode={l.set_code} foil={l.foil} liten /></div>
                    ) : null}
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }} className="lenke">{l.card_name}</div>
                    <div className="dempet" style={{ fontSize: 12.5 }}>
                      {t(l.set_name)}
                      {l.collector_number ? ` #${l.collector_number}` : ""}
                      {l.produkt ? (l.foil ? t(" · foil") : "") : finishTekst(l.finish)}
                    </div>
                    {l.feil && <div style={{ color: "var(--feil)", fontSize: 12.5 }}>{l.feil}</div>}
                  </td>
                  <td>{l.produkt ? <span className="dempet">—</span> : l.condition}</td>
                  <td className="h tall pris b-kun-bred">{kroner(l.enhet_ore)}</td>
                  <td className="h">
                    <select value={l.antall} onChange={(e) => h.settAntall(k, Number(e.target.value))}>
                      {Array.from({ length: Math.min(99, valg) }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n} disabled={n > l.tilgjengelig}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="h tall">{kroner(l.enhet_ore * l.antall)}</td>
                  <td className="h">
                    <button className="knapp liten" onClick={() => h.fjern(k)} title={t("Fjern fra kurven")} aria-label={t("Fjern fra kurven")}>
                      <span className="b-kun-bred">{t("Fjern")}</span><span className="b-kun-smal">✕</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="rad-flex" style={{ justifyContent: "flex-end", gap: 18, marginTop: 6 }}>
        <span className="dempet">{antall} {priset.some((l) => l.produkt) ? (antall === 1 ? "vare" : "varer") : "kort"}{t(" · frakt velges i kassen")}</span>
        <span className="tall pris-stor">{kroner(sum)}</span>
      </div>
      <div className="rad-flex" style={{ justifyContent: "flex-end", marginTop: 12 }}>
        <button className="knapp" onClick={onHandleVidere}>{t("Handle videre")}</button>
        <button className="knapp primar" disabled={problemer.length > 0} onClick={onKasse}>{t("Til kassen")}</button>
      </div>
    </>
  );
}

// ── kassen ──────────────────────────────────────────────────────────────────
// Fornavn og etternavn i hvert sitt felt, begge påkrevd, så pakken ikke går
// ut med bare «Ola» på. Lagres fortsatt som ett navn; et lagret navn deles på
// siste mellomrom («Ola Johan Hansen» → «Ola Johan» + «Hansen»).
export function delNavn(navn) {
  const n = String(navn || "").trim().split(/\s+/).filter(Boolean);
  return n.length < 2 ? [n[0] || "", ""] : [n.slice(0, -1).join(" "), n[n.length - 1]];
}

function NavnFelt({ verdi, onEndre, påkrevd = true }) {
  const [del, setDel] = useState(() => delNavn(verdi));
  const samlet = `${del[0].trim()} ${del[1].trim()}`.trim();
  // Navnet kan komme utenfra etter første tegning (profilen lastes).
  useEffect(() => {
    if ((verdi || "").trim() !== samlet) setDel(delNavn(verdi));
  }, [verdi]);
  const endre = (i) => (e) => {
    const ny = i === 0 ? [e.target.value, del[1]] : [del[0], e.target.value];
    setDel(ny);
    onEndre(`${ny[0].trim()} ${ny[1].trim()}`.trim());
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
      <label>{t("Fornavn")}<input required={påkrevd} autoComplete="given-name" value={del[0]} onChange={endre(0)} /></label>
      <label>{t("Etternavn")}<input required={påkrevd} autoComplete="family-name" value={del[1]} onChange={endre(1)} /></label>
    </div>
  );
}
const tomAdresse = { navn: "", email: "", telefon: "", adresse: "", postnr: "", poststed: "", land: "NO" };

// Vipps sitt knappebibliotek, lastet én gang og bare når Vipps er slått på.
let vippsLastet = false;
function lastVippsKnapp() {
  if (vippsLastet || typeof document === "undefined") return;
  vippsLastet = true;
  const sc = document.createElement("script");
  sc.src = "https://cdn.vippsmobilepay.com/js/button/button.js";
  sc.async = true;
  document.head.appendChild(sc);
}

export function Kasse({ onTilbake, onKvittering, onLoggInn }) {
  const h = useHandel();
  const [oppsett, setOppsett] = useState(null);
  const [priset, setPriset] = useState(null);
  const [a, setA] = useState(tomAdresse);
  const [frakt, setFrakt] = useState(null);
  const [brukKreditt, setBrukKreditt] = useState(true);
  const [betaling, setBetaling] = useState("kort");
  // Vipps-knappen tegnes av Vipps sitt skript. Lastes det ikke (nett, blokkering),
  // brukes vår egen knapp — kunden skal aldri stå uten noe å trykke på.
  const [vippsKlar, setVippsKlar] = useState(() => typeof customElements !== "undefined" && !!customElements.get("vipps-mobilepay-button"));
  useEffect(() => {
    if (vippsKlar || typeof customElements === "undefined") return;
    let av = false;
    customElements.whenDefined("vipps-mobilepay-button").then(() => !av && setVippsKlar(true));
    return () => { av = true; };
  }, []);
  // Rabattkoden: det kunden skriver, og det serveren sa om den.
  const [kodeFelt, setKodeFelt] = useState("");
  const [kode, setKode] = useState(null);
  const [kodeFeil, setKodeFeil] = useState("");
  const [sjekker, setSjekker] = useState(false);
  const [husk, setHusk] = useState(true);
  const [notat, setNotat] = useState("");
  const [vilkår, setVilkår] = useState(false);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState("");

  useEffect(() => {
    kapi.oppsett().then((o) => {
      setOppsett(o);
      setFrakt((f) => f ?? o.frakt[0]?.id ?? null);
    }).catch((e) => setFeil(t(e.message)));
  }, []);

  useEffect(() => {
    if (!h.linjer.length) return;
    kapi
      .kurv(h.linjer.map(({ card_id, finish, condition, antall }) => ({ card_id, finish, condition, antall })))
      .then((r) => setPriset(r.linjer))
      .catch((e) => setFeil(t(e.message)));
  }, [h.linjer]);

  // Innlogget: adressen fra profilen. Kunden kan endre den for denne ordren.
  useEffect(() => {
    const k = h.kunde;
    if (!k) return;
    setA((x) => ({
      navn: x.navn || k.navn || "",
      email: k.email,
      telefon: x.telefon || k.telefon || "",
      adresse: x.adresse || k.adresse || "",
      postnr: x.postnr || k.postnr || "",
      poststed: x.poststed || k.poststed || "",
      land: k.land || "NO",
    }));
  }, [h.kunde]);

  if (!h.linjer.length) {
    return (
      <div className="panel"><div className="krop">
        <p>{t("Handlekurven er tom.")}</p>
        <button className="knapp" onClick={onTilbake}>{t("Tilbake")}</button>
      </div></div>
    );
  }
  if (!oppsett || !priset) return <p className="dempet">{t("Henter kassen…")}</p>;

  // Ingen gjestekjøp etter overgangen: kunden logger inn (eller lager konto)
  // og bekrefter e-postadressen før kassen åpnes. Kurven blir liggende.
  if (oppsett.krev_konto && (!h.kunde || !h.kunde.bekreftet)) {
    return (
      <>
        <button className="knapp liten" style={{ marginBottom: 14 }} onClick={onTilbake}>{t("← Tilbake til kurven")}</button>
        <div className="panel" style={{ maxWidth: 520 }}>
          <div className="krop">
            <h1 style={{ marginTop: 0, fontSize: 22 }}>{h.kunde ? t("Bekreft e-postadressen din") : t("Logg inn for å handle")}</h1>
            {h.kunde ? (
              <>
                <p>{t("Du er logget inn som ")}<b>{h.kunde.email}</b>{t(". Bekreft adressen med lenken vi sendte, så kan du fullføre kjøpet.")}</p>
                <IkkeBekreftet />
              </>
            ) : (
              <>
                <p>{t("Du trenger en konto for å handle. Da finner du ordrene dine under Min side, og kan bruke kreditten for kort du har solgt til oss. Kurven din blir liggende mens du logger inn.")}</p>
                <button className="knapp primar" onClick={onLoggInn}>{t("Logg inn eller lag konto")}</button>
              </>
            )}
          </div>
        </div>
      </>
    );
  }
  // Vipps bare med norsk adresse; utenlandske kunder betaler med kort.
  const sone = soneFor(a.land);
  const vippsHer = !!oppsett.vipps && sone === "NO";
  const medVipps = vippsHer && betaling === "vipps";
  if (vippsHer) lastVippsKnapp();

  const varer = priset.reduce((n, l) => n + l.enhet_ore * l.antall, 0);
  // Bare fraktmåtene som gjelder landet. Var den valgte en annen sone,
  // velges den første som passer.
  // Et alternativ med maksbeløp (f.eks. brev) vises ikke når kortene er verdt mer.
  const fraktValg = oppsett.frakt.filter((f) =>
    (f.soner || ["NO"]).includes(sone) && (f.maks_ore == null || varer <= f.maks_ore));
  const fraktId = fraktValg.some((f) => f.id === frakt) ? frakt : fraktValg[0]?.id ?? null;
  const valgtFrakt = fraktValg.find((f) => f.id === fraktId);
  // Henter kunden selv, er adressen valgfri.
  const henter = /\bhent/i.test(valgtFrakt?.navn || "");
  // Kort, sealed og komplette sett hver for seg. Sealed er nye varer med
  // 25 % mva, som skal vises; kort og komplette sett følger avansemetoden.
  const grupper = [
    { navn: "Kort", linjer: priset.filter((l) => !l.produkt) },
    { navn: "Sealed", linjer: priset.filter((l) => l.produkt && l.produkt_type === "sealed"), mva: true },
    { navn: "Komplette sett", linjer: priset.filter((l) => l.produkt && l.produkt_type !== "sealed") },
  ]
    .map((g) => ({ ...g, antall: g.linjer.reduce((n, l) => n + l.antall, 0), sum: g.linjer.reduce((n, l) => n + l.enhet_ore * l.antall, 0) }))
    .filter((g) => g.antall > 0);
  const totalt = varer + (valgtFrakt?.pris_ore || 0);
  const harKreditt = !!(h.kunde?.bekreftet && h.kreditt_ore > 0);
  // Samme rekkefølge som serveren: prosent av kortene, så gavekort, så
  // kreditt, og resten med kort. Stripe tar ikke beløp under 3 kr, så da
  // brukes litt mindre kreditt (og om nødvendig gavekort).
  const rabatt = kode?.type === "prosent" ? Math.round((varer * kode.prosent) / 100) : 0;
  const sum = totalt - rabatt;
  let gavekort = kode?.type === "saldo" ? Math.min(kode.tilgjengelig_ore, sum) : 0;
  let kreditt = harKreditt && brukKreditt ? Math.min(h.kreditt_ore, sum - gavekort) : 0;
  let rest = sum - gavekort - kreditt;
  if (rest > 0 && rest < 300 && kreditt + gavekort > 0) {
    let mangler = 300 - rest;
    const k1 = Math.min(kreditt, mangler); kreditt -= k1; mangler -= k1;
    gavekort -= Math.min(gavekort, mangler);
    rest = sum - gavekort - kreditt;
  }
  const åBetale = rest;

  async function brukKode(e) {
    e?.preventDefault?.();
    if (!kodeFelt.trim()) return;
    setSjekker(true);
    setKodeFeil("");
    try {
      setKode(await kapi.rabattkode(kodeFelt.trim()));
    } catch (err) {
      setKode(null);
      setKodeFeil(err.message);
    }
    setSjekker(false);
  }
  const problemer = priset.some((l) => l.feil);
  const felt = (navn) => ({ value: a[navn], onChange: (e) => setA({ ...a, [navn]: e.target.value }) });

  async function betal(e) {
    e.preventDefault();
    setFeil("");
    setSender(true);
    try {
      if (h.kunde && husk) {
        const { email, ...profil } = a;
        await kapi.profil(profil).catch(() => {});
      }
      const r = await kapi.kasse({
        ...a,
        linjer: h.linjer.map(({ card_id, finish, condition, antall }) => ({ card_id, finish, condition, antall })),
        frakt_id: fraktId,
        bruk_kreditt: harKreditt && brukKreditt,
        rabattkode: kode?.kode || "",
        notat,
        vilkar: vilkår,
        betaling: medVipps ? "vipps" : "kort",
        sprak: hentSpråk(),
      });
      if (r.url) {
        window.location.assign(r.url);
        return;
      }
      onKvittering(r.ordrenr, r.merke);
    } catch (e) {
      setFeil(t(e.message));
      if (e.data?.linjer) setPriset(e.data.linjer);
      setSender(false);
    }
  }

  return (
    <form onSubmit={betal}>
      <button type="button" className="knapp liten" style={{ marginBottom: 12 }} onClick={onTilbake}>{t("← Tilbake til kurven")}</button>
      <h1 style={{ marginBottom: 12 }}>{t("Kasse")}</h1>
      {feil && <div className="varsel feil">{feil}</div>}

      <div className="b-kassegrid">
        <div>
          <div className="panel">
            <header><h3>{t("Levering")}</h3></header>
            <div className="krop skjema">
              <NavnFelt verdi={a.navn} onEndre={(v) => setA((x) => ({ ...x, navn: v }))} />
              <label>{t("E-post")}<input required type="email" autoComplete="email" {...felt("email")} disabled={!!h.kunde} />
              </label>
              <label>{t("Telefon")}<input type="tel" autoComplete="tel" {...felt("telefon")} /></label>
              <label>{t("Adresse")}<input required={!henter} autoComplete="street-address" {...felt("adresse")} /></label>
              <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 10 }}>
                <label>{t("Postnr.")}<input required={!henter} autoComplete="postal-code" {...felt("postnr")} /></label>
                <label>{t("Poststed")}<input required={!henter} autoComplete="address-level2" {...felt("poststed")} /></label>
              </div>
              <label>{t("Land")}<LandVelger verdi={a.land} onEndre={(v) => setA({ ...a, land: v })} autoComplete="country" /></label>
              {h.kunde && (
                <label className="rad-flex" style={{ gap: 8 }}>
                  <input type="checkbox" checked={husk} onChange={(e) => setHusk(e.target.checked)} />{t("Lagre adressen på kontoen min")}</label>
              )}
            </div>
          </div>

          <div className="panel">
            <header><h3>{t("Frakt")}</h3></header>
            <div className="krop">
              {!fraktValg.length && (
                <p style={{ margin: 0 }}>{t("Vi sender dessverre ikke til ")}{landnavn(a.land)}{t(" ennå. Ta kontakt, så finner vi en løsning.")}</p>
              )}
              {fraktValg.map((f) => (
                <label key={f.id} className="rad-flex" style={{ gap: 10, padding: "6px 0", alignItems: "flex-start" }}>
                  <input type="radio" name="frakt" checked={fraktId === f.id} onChange={() => setFrakt(f.id)} />
                  <span style={{ flex: 1 }}>
                    <b>{f.navn}</b> — {kroner(f.pris_ore)}
                    <div className="dempet" style={{ fontSize: 12.5 }}>
                      {/\bhent/i.test(f.navn)
                        ? t("Du henter selv — vi sender e-post når ordren er klar")
                        : f.forsikret_ore === null ? t("Uten sporing og forsikring") : t("Sporing, forsikret inntil {0}", [kroner(f.forsikret_ore)])}
                      {f.beskrivelse ? ` · ${f.beskrivelse}` : ""}
                    </div>
                  </span>
                </label>
              ))}
              {sone !== "NO" && fraktValg.length > 0 && (
                <p className="dempet" style={{ fontSize: 12.5, margin: "6px 0 0" }}>{t("Pakken sendes fra Norge, som er utenfor EU. Du kan måtte betale moms, toll og et gebyr til posten i ditt land når den kommer. Prisene er uten norsk mva.")}</p>
              )}
              {/* Henting har ingen forsendelse å forsikre, så advarselen gjelder ikke. */}
              {valgtFrakt && !henter && valgtFrakt.forsikret_ore !== null && varer > valgtFrakt.forsikret_ore && (
                <p style={{ fontSize: 13, color: "var(--advarsel)", margin: "6px 0 0" }}>{t("Ordren er verdt mer enn ")}{valgtFrakt.navn.toLowerCase()}{t(" er forsikret for.")}</p>
              )}
            </div>
          </div>

          <div className="panel">
            <header><h3>{t("Kommentar")}</h3></header>
            <div className="krop">
              <textarea rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} placeholder={t("Valgfritt")} />
            </div>
          </div>
        </div>

        <div className="panel" style={{ position: "sticky", top: 12 }}>
          <header><h3>{t("Oppsummering")}</h3></header>
          <div className="krop">
            {harKreditt && (
              <label className={`kreditt-boks${brukKreditt ? " valgt" : ""}`}>
                <input type="checkbox" checked={brukKreditt} onChange={(e) => setBrukKreditt(e.target.checked)} />
                <span>
                  <b>{t("Bruk kreditt")}</b>
                  <span className="kreditt-saldo">{kroner(h.kreditt_ore)}{t(" tilgjengelig")}</span>
                  {brukKreditt && kreditt > 0 && (
                    <span className="kreditt-info">
                      {kroner(kreditt)}{t(" trekkes fra denne ordren")}{h.kreditt_ore - kreditt > 0 ? t(" · {0} igjen etterpå", [kroner(h.kreditt_ore - kreditt)]) : ""}
                    </span>
                  )}
                </span>
              </label>
            )}
            {h.kunde && !h.kunde.bekreftet && (
              <div className="kreditt-boks">
                <span>
                  <b>{t("Har du kreditt?")}</b>
                  <span className="kreditt-info">{t("Bekreft e-postadressen din med lenken vi sendte, så kan du bruke den her.")}</span>
                </span>
              </div>
            )}
            {!h.kunde && (
              <div className="kreditt-boks">
                <span>
                  <b>{t("Har du kreditt?")}</b>
                  <span className="kreditt-info">{t("Logg inn for å bruke den. Ordren havner også under «Min side».")}</span>
                  <button type="button" className="knapp liten" style={{ marginTop: 8 }} onClick={onLoggInn}>{t("Logg inn")}</button>
                </span>
              </div>
            )}
            <table>
              <tbody>
                {grupper.map((g) => (
                  <tr key={g.navn}>
                    <td>
                      {t(g.navn)} ({g.antall})
                      {g.mva && (
                        <div className="dempet" style={{ fontSize: 12 }}>{t("herav mva ")}{kroner(Math.round((g.sum * (varer ? 1 - rabatt / varer : 1)) / 5))}
                        </div>
                      )}
                    </td>
                    <td className="h tall">{kroner(g.sum)}</td>
                  </tr>
                ))}
                {rabatt > 0 && (
                  <tr><td>{t("Rabatt ")}{kode.prosent} % <span className="dempet">({kode.kode})</span></td><td className="h tall">−{kroner(rabatt)}</td></tr>
                )}
                <tr>
                  <td>{t("Frakt")}{valgtFrakt && valgtFrakt.pris_ore > 0 && (
                      <div className="dempet" style={{ fontSize: 12 }}>{t("herav mva ")}{kroner(Math.round(valgtFrakt.pris_ore / 5))}</div>
                    )}
                  </td>
                  <td className="h tall">{valgtFrakt ? kroner(valgtFrakt.pris_ore) : "—"}</td>
                </tr>
                {gavekort > 0 && (
                  <tr><td>{t("Gavekort ")}<span className="dempet">({kode.kode})</span></td><td className="h tall">−{kroner(gavekort)}</td></tr>
                )}
                {kreditt > 0 && (
                  <tr><td>{t("Kreditt")}</td><td className="h tall">−{kroner(kreditt)}</td></tr>
                )}
                <tr>
                  <td><b>{t("Å betale")}</b></td>
                  <td className="h tall pris-stor" style={{ fontSize: 20 }}>{kroner(åBetale)}</td>
                </tr>
              </tbody>
            </table>
            <div className="rabattkode">
              {kode ? (
                <div className="rad-flex" style={{ gap: 8 }}>
                  <span className="merkelapp m-ok">{kode.kode}</span>
                  <span style={{ fontSize: 13 }}>
                    {kode.type === "prosent"
                      ? t("{0} % rabatt på kortene", [kode.prosent])
                      : t("Gavekort, {0} tilgjengelig", [kroner(kode.tilgjengelig_ore)])}
                  </span>
                  <button type="button" className="lenke" style={{ marginLeft: "auto", fontSize: 13 }} onClick={() => { setKode(null); setKodeFelt(""); }}>{t("Fjern")}</button>
                </div>
              ) : (
                <>
                  <div className="rad-flex" style={{ gap: 6 }}>
                    <input
                      value={kodeFelt}
                      onChange={(e) => setKodeFelt(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") brukKode(e); }}
                      placeholder={t("Rabattkode eller gavekort")}
                      aria-label={t("Rabattkode")}
                      style={{ flex: 1, minWidth: 0, textTransform: "uppercase" }}
                    />
                    <button type="button" className="knapp" disabled={sjekker || !kodeFelt.trim()} onClick={brukKode}>
                      {sjekker ? "…" : t("Bruk")}
                    </button>
                  </div>
                  {kodeFeil && <div style={{ color: "var(--feil)", fontSize: 12.5, marginTop: 4 }}>{kodeFeil}</div>}
                </>
              )}
            </div>
            {erEngelsk() && åBetale > 0 && oppsett.eur_nok > 0 && (
              <p className="dempet" style={{ fontSize: 12.5, margin: "0 0 10px" }}>
                All prices are in Norwegian kroner (NOK). {kroner(åBetale)} is about <b>€{(åBetale / 100 / oppsett.eur_nok).toFixed(2)}</b>.
                You are charged in NOK; your bank converts it at its own rate.
              </p>
            )}
            {åBetale > 0 && vippsHer && (
              <div className="betalingsvalg" role="radiogroup" aria-label={t("Betalingsmåte")}>
                <label className={betaling === "kort" ? "valgt" : ""}>
                  <input type="radio" name="betaling" checked={betaling === "kort"} onChange={() => setBetaling("kort")} />
                  {/* Et nøytralt betalingskort, tegnet her — ikke Visa- eller
                      Mastercard-merket. Kort, Apple Pay og Google Pay ligger
                      alle bak dette valget hos Stripe. */}
                  <svg className="betalingsikon" viewBox="0 0 32 22" aria-hidden="true">
                    <rect x="1" y="1" width="30" height="20" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <rect x="1" y="5.5" width="30" height="3.5" fill="currentColor" />
                    <rect x="5" y="14" width="8" height="2.4" rx="1" fill="currentColor" opacity=".55" />
                  </svg>{t("Kort")}</label>
                <label className={`vipps${betaling === "vipps" ? " valgt" : ""}`}>
                  <input type="radio" name="betaling" checked={betaling === "vipps"} onChange={() => setBetaling("vipps")} />{t("Vipps")}</label>
              </div>
            )}
            <label className="rad-flex" style={{ gap: 8, margin: "12px 0", fontSize: 13.5, alignItems: "flex-start", flexWrap: "nowrap" }}>
              <input type="checkbox" checked={vilkår} onChange={(e) => setVilkår(e.target.checked)} style={{ flex: "none", marginTop: 3 }} />
              <span style={{ flex: 1, minWidth: 0 }}>{t("Jeg godtar ")}<a href="?side=vilkar" target="_blank" rel="noopener">{t("kjøpsvilkårene")}</a>{t(" og har lest om")}{" "}
                <a href="?side=retur" target="_blank" rel="noopener">{t("angrerett")}</a>.
              </span>
            </label>
            {/* Vipps sin egen, godkjente knapp når Vipps er valgt og alt er
                klart. Vipps krever at knappen brukes uendret; den tegnes av
                deres skript. Ellers vår egen knapp. */}
            {medVipps && vippsKlar && åBetale > 0 && !sender && !problemer && fraktId && vilkår ? (
              <div
                className="vipps-offisiell"
                role="button"
                tabIndex={0}
                aria-label={t("Betal med Vipps — {0}", [kroner(åBetale)])}
                onClick={(e) => e.currentTarget.closest("form")?.requestSubmit()}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.closest("form")?.requestSubmit(); } }}
              >
                <vipps-mobilepay-button brand="vipps" language="no" variant="primary" rounded="true" verb="pay" stretched="true" />
              </div>
            ) : (
            <button
              type="submit"
              className={`knapp primar${medVipps ? " vipps-knapp" : ""}`}
              style={{ width: "100%" }}
              disabled={sender || problemer || !fraktId || !vilkår || (åBetale > 0 && !(medVipps || oppsett.betaling))}
            >
              {sender ? t("Et øyeblikk…") : åBetale > 0 ? `${medVipps ? t("Betal med Vipps") : t("Til betaling")} — ${kroner(åBetale)}` : gavekort > 0 && !kreditt ? t("Fullfør med gavekort") : t("Fullfør med kreditt")}
            </button>
            )}
            {åBetale > 0 && !medVipps && !oppsett.betaling && (
              <p className="dempet" style={{ fontSize: 12.5 }}>{t("Kortbetaling er ikke slått på ennå.")}</p>
            )}
            <p className="dempet" style={{ fontSize: 12, margin: "10px 0 0" }}>{t("Kortene holdes av i ")}{oppsett.reservasjon_min}{t(" minutter mens du betaler.")}{" "}
              {medVipps ? t("Du sendes til Vipps og godkjenner i appen.") : t("Du betaler på Stripes sikre betalingsside.")}
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}

// ── kvitteringen ────────────────────────────────────────────────────────────
const STATUS = {
  apen: "Venter på betaling",
  betalt: "Betalt — pakkes",
  pakket: "Pakket",
  sendt: "Sendt",
  kansellert: "Kansellert",
  utlopt: "Ikke fullført",
};

export function Kvittering({ nr, merke, onFerdig }) {
  const h = useHandel();
  const [o, setO] = useState(null);
  const [feil, setFeil] = useState("");
  const [forsøk, setForsøk] = useState(0);

  // Stripe sender kunden tilbake før webhooken nødvendigvis har kommet. Da
  // står ordren som åpen et par sekunder; vi spør igjen til den er betalt.
  useEffect(() => {
    let ty;
    kapi
      .kvittering(nr, merke)
      .then((r) => {
        setO(r.ordre);
        if (r.ordre.status === "apen" && forsøk < 20) ty = setTimeout(() => setForsøk((n) => n + 1), 2000);
        if (["betalt", "pakket", "sendt"].includes(r.ordre.status)) {
          h.tøm();
          h.oppdaterKonto();
        }
      })
      .catch((e) => setFeil(t(e.message)));
    return () => clearTimeout(ty);
  }, [nr, merke, forsøk]);

  if (feil) return <div className="varsel feil">{feil}</div>;
  if (!o) return <p className="dempet">{t("Henter ordren…")}</p>;

  const betalt = ["betalt", "pakket", "sendt"].includes(o.status);
  return (
    <div className="panel">
      <div className="krop">
        <h1 style={{ marginTop: 0 }}>{betalt ? t("Takk for bestillingen!") : t(STATUS[o.status])}</h1>
        {betalt ? (
          <p>{t("Ordre ")}<b>{o.ordrenr}</b>{t(" er betalt. Bekreftelsen er sendt til ")}<b>{o.email}</b>{t(", og du får en ny e-post når pakken er sendt.")}</p>
        ) : o.status === "apen" ? (
          <p className="dempet">{t("Venter på bekreftelse fra betalingen…")}</p>
        ) : (
          <p>{t("Betalingen ble ikke fullført, og ingenting er trukket. Kortene ligger fortsatt i handlekurven din.")}</p>
        )}
        <OrdreLinjer o={o} />
        <button className="knapp primar" onClick={onFerdig}>{t("Til butikken")}</button>
      </div>
    </div>
  );
}

function OrdreLinjer({ o }) {
  return (
    <>
      <table style={{ margin: "12px 0" }}>
        <thead>
          <tr><th>{t("Kort")}</th><th>{t("Tilstand")}</th><th className="h">{t("Antall")}</th><th className="h">{t("Sum")}</th></tr>
        </thead>
        <tbody>
          {o.linjer.map((l) => (
            <tr key={l.id}>
              <td>
                {l.card_name}
                <span className="dempet" style={{ fontSize: 12.5 }}>
                  {" — "}{t(l.set_name)}{l.collector_number ? ` #${l.collector_number}` : ""}{l.utgave ? ` · ${l.utgave}` : ""}{finishTekst(l.finish)}
                </span>
              </td>
              <td>{l.produkt ? "—" : l.condition}</td>
              <td className="h">{l.antall}</td>
              <td className="h tall">{kroner(l.enhet_ore * l.antall)}</td>
            </tr>
          ))}
          {Number(o.rabatt_ore) > 0 && (
            <tr><td colSpan={3}>{t("Rabatt (")}{o.rabattkode})</td><td className="h tall">−{kroner(o.rabatt_ore)}</td></tr>
          )}
          <tr><td colSpan={3}>{t("Frakt: ")}{o.frakt_navn}</td><td className="h tall">{kroner(o.frakt_ore)}</td></tr>
          {Number(o.gavekort_ore) > 0 && (
            <tr><td colSpan={3}>{t("Betalt med gavekort (")}{o.rabattkode})</td><td className="h tall">{kroner(o.gavekort_ore)}</td></tr>
          )}
          {Number(o.kreditt_ore) > 0 && (
            <tr><td colSpan={3}>{t("Betalt med kreditt")}</td><td className="h tall">{kroner(o.kreditt_ore)}</td></tr>
          )}
          {Number(o.stripe_ore) > 0 && (
            <tr><td colSpan={3}>{t("Betalt med kort/Vipps")}</td><td className="h tall">{kroner(o.stripe_ore)}</td></tr>
          )}
          <tr>
            <td colSpan={3}><b>{t("Totalt")}</b></td>
            <td className="h tall"><b>{kroner(Number(o.varer_ore) - (Number(o.rabatt_ore) || 0) + Number(o.frakt_ore))}</b></td>
          </tr>
        </tbody>
      </table>
      <div className="dempet" style={{ fontSize: 13, marginBottom: 14, whiteSpace: "pre-line" }}>{t("Sendes til: ")}{[o.kunde_navn, o.adresse, `${o.postnr || ""} ${o.poststed || ""}`].filter(Boolean).join(", ")}
      </div>
    </>
  );
}

// ── innlogging ──────────────────────────────────────────────────────────────
export function LoggInn({ onInne, startmodus = "inn" }) {
  const h = useHandel();
  const [modus, setModus] = useState(startmodus);
  const [email, setEmail] = useState("");
  const [passord, setPassord] = useState("");
  const [navn, setNavn] = useState("");
  // Nyhetsbrev krever at kunden selv krysser av: står tom fra start.
  const [nyhetsbrev, setNyhetsbrev] = useState(false);
  const [feil, setFeil] = useState("");
  const [melding, setMelding] = useState("");
  const [sender, setSender] = useState(false);
  const [overgang, setOvergang] = useState("");

  useEffect(() => {
    kapi.oppsett().then((o) => setOvergang(o.overgang_dato || "")).catch(() => {});
  }, []);

  async function send(e) {
    e.preventDefault();
    setFeil("");
    setMelding("");
    setSender(true);
    try {
      if (modus === "inn") await kapi.loggInn(email, passord);
      else if (modus === "ny") await kapi.registrer({ email, passord, navn, nyhetsbrev });
      else {
        await kapi.glemt(email);
        setMelding(t("Finnes det en konto eller ordre på adressen, har vi sendt en lenke for å lage nytt passord. Sjekk innboksen (og søppelposten)."));
        setSender(false);
        return;
      }
      await h.oppdaterKonto();
      onInne?.();
    } catch (e) {
      setFeil(t(e.message));
    }
    setSender(false);
  }

  return (
    <div className="panel" style={{ maxWidth: 420, margin: "10px auto" }}>
      <header><h3>{modus === "inn" ? t("Logg inn") : modus === "ny" ? t("Ny konto") : t("Velg nytt passord")}</h3></header>
      <form className="krop skjema" onSubmit={send}>
        {overgang && modus !== "glemt" && (
          <div className="varsel info" style={{ fontSize: 13.5 }}>
            <Overgangstekst dato={overgang} />
          </div>
        )}
        {modus === "glemt" && (
          <p className="dempet" style={{ margin: 0, fontSize: 13.5 }}>{t("Skriv e-postadressen din, så sender vi en lenke der du velger passord. Det gjelder også første gang du logger inn i den nye butikken.")}</p>
        )}
        {feil && <div className="varsel feil">{feil}</div>}
        {melding && <div className="varsel ok">{melding}</div>}
        {modus === "ny" && <NavnFelt verdi={navn} onEndre={setNavn} />}
        <label>{t("E-post")}<input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {modus !== "glemt" && (
          <label>{t("Passord")}<input
              required
              type="password"
              minLength={modus === "ny" ? 8 : undefined}
              autoComplete={modus === "ny" ? "new-password" : "current-password"}
              value={passord}
              onChange={(e) => setPassord(e.target.value)}
            />
            {modus === "ny" && <span className="dempet" style={{ fontSize: 12 }}>{t("Minst 8 tegn.")}</span>}
          </label>
        )}
        {modus === "ny" && (
          <label className="rad-flex" style={{ gap: 8, fontSize: 13.5, alignItems: "flex-start", flexWrap: "nowrap" }}>
            <input type="checkbox" checked={nyhetsbrev} onChange={(e) => setNyhetsbrev(e.target.checked)} style={{ flex: "none", marginTop: 3 }} />
            <span style={{ flex: 1, minWidth: 0 }}>{t("Ja, send meg nyhetsbrev om nye kort, sett og tilbud. Du kan melde deg av når som helst.")}</span>
          </label>
        )}
        <button className="knapp primar" disabled={sender} style={{ width: "100%" }}>
          {modus === "inn" ? t("Logg inn") : modus === "ny" ? t("Lag konto") : t("Send lenke")}
        </button>

        {h.google && modus !== "glemt" && (
          <a className="knapp" href={kapi.googleUrl()} style={{ display: "block", textAlign: "center", marginTop: 10, textDecoration: "none" }}>{t("Fortsett med Google")}</a>
        )}

        <div className="rad-flex" style={{ justifyContent: "space-between", marginTop: 14, fontSize: 13.5 }}>
          {modus !== "inn" && <button type="button" className="lenke" onClick={() => setModus("inn")}>{t("Har konto? Logg inn")}</button>}
          {modus !== "ny" && <button type="button" className="lenke" onClick={() => setModus("ny")}>{t("Lag ny konto")}</button>}
          {modus !== "glemt" && (
            <button type="button" className="lenke" onClick={() => setModus("glemt")}>
              {overgang ? t("Første gang her? / Glemt passord") : t("Glemt passord?")}
            </button>
          )}
        </div>
        {modus === "ny" && (
          <p className="dempet" style={{ fontSize: 12.5, marginBottom: 0 }}>{t("Har du solgt kort til Korthaien før? Bruk «Glemt passord» med samme e-postadresse, så følger kreditten og historikken din med.")}</p>
        )}
      </form>
    </div>
  );
}

// Lenken fra bekreftelses-e-posten.
export function Bekreft({ token, onFerdig }) {
  const h = useHandel();
  const [svar, setSvar] = useState(null);
  useEffect(() => {
    kapi
      .bekreft(token)
      .then(() => { setSvar({ ok: true }); h.oppdaterKonto(); })
      .catch((e) => setSvar({ ok: false, feil: e.message }));
  }, [token]);
  if (!svar) return <p className="dempet">{t("Bekrefter…")}</p>;
  return (
    <div className="panel" style={{ maxWidth: 460, margin: "10px auto" }}>
      <div className="krop">
        <h2 style={{ marginTop: 0 }}>{svar.ok ? t("E-postadressen er bekreftet") : t("Lenken virket ikke")}</h2>
        <p>{svar.ok ? t("Kreditten og ordrene på adressen følger nå kontoen din.") : svar.feil}</p>
        <button className="knapp primar" onClick={onFerdig}>{t("Til kontoen")}</button>
      </div>
    </div>
  );
}

function IkkeBekreftet() {
  const [sendt, setSendt] = useState(false);
  return (
    <div className="varsel" style={{ borderColor: "var(--advarsel)", color: "var(--blekk)" }}>{t("Bekreft e-postadressen din med lenken vi sendte. Til den er bekreftet, vises ikke kreditten og tidligere ordrer på adressen her.")}{" "}
      {sendt ? (
        <b>{t("Ny lenke er sendt.")}</b>
      ) : (
        <button className="lenke" onClick={() => kapi.sendBekreftelse().then(() => setSendt(true)).catch(() => {})}>{t("Send lenken på nytt")}</button>
      )}
    </div>
  );
}

export function NyttPassord({ token, onFerdig }) {
  const h = useHandel();
  const [passord, setPassord] = useState("");
  const [feil, setFeil] = useState("");
  return (
    <div className="panel" style={{ maxWidth: 420, margin: "10px auto" }}>
      <header><h3>{t("Velg nytt passord")}</h3></header>
      <form
        className="krop skjema"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await kapi.nyttPassord(token, passord);
            await h.oppdaterKonto();
            onFerdig();
          } catch (e) {
            setFeil(t(e.message));
          }
        }}
      >
        {feil && <div className="varsel feil">{feil}</div>}
        <label>{t("Nytt passord")}<input required type="password" minLength={8} autoComplete="new-password" value={passord} onChange={(e) => setPassord(e.target.value)} />
        </label>
        <button className="knapp primar" style={{ width: "100%" }}>{t("Lagre og logg inn")}</button>
      </form>
    </div>
  );
}

// ── min side ────────────────────────────────────────────────────────────────
const SIDEFANER = [
  { id: "ordrer", navn: "Mine kjøp" },
  { id: "salg", navn: "Mine salg" },
  { id: "onskeliste", navn: "Ønskeliste" },
  { id: "kreditt", navn: "Kreditt" },
  { id: "profil", navn: "Profil" },
];

export function MinSide({ onUt, startfane = "ordrer" }) {
  const h = useHandel();
  const [fane, setFane] = useState(startfane);
  useEffect(() => setFane(startfane), [startfane]);
  const [åpen, setÅpen] = useState(null);

  return (
    <>
      <div className="rad-flex" style={{ marginBottom: 6 }}>
        <h1 style={{ margin: 0 }}>{t("Min side")}</h1>
        <span className="dempet">{h.kunde.navn || h.kunde.email}</span>
        <button
          className="knapp liten"
          style={{ marginLeft: "auto" }}
          onClick={async () => {
            await kapi.loggUt().catch(() => {});
            await h.oppdaterKonto();
            onUt();
          }}
        >{t("Logg ut")}</button>
      </div>
      {!h.kunde.bekreftet && <IkkeBekreftet />}
      <div className="faner" role="tablist" style={{ margin: "10px 0 16px" }}>
        {SIDEFANER.map((f) => (
          <button key={f.id} role="tab" aria-selected={fane === f.id} onClick={() => { setFane(f.id); setÅpen(null); }}>
            {t(f.navn)}
          </button>
        ))}
      </div>
      {fane === "ordrer" && (åpen ? <KundeOrdre nr={åpen} onLukk={() => setÅpen(null)} /> : <KundeOrdrer onÅpne={setÅpen} />)}
      {fane === "onskeliste" && <Ønskeliste />}
      {fane === "salg" && <MineSalg />}
      {fane === "kreditt" && <KundeKreditt />}
      {fane === "profil" && <Profil onUt={onUt} />}
    </>
  );
}

function KundeOrdrer({ onÅpne }) {
  const [ordrer, setOrdrer] = useState(null);
  useEffect(() => {
    kapi.ordrer().then((r) => setOrdrer(r.ordrer)).catch(() => setOrdrer([]));
  }, []);
  if (!ordrer) return <p className="dempet">{t("Henter…")}</p>;
  if (!ordrer.length) return <p className="dempet">{t("Ingen ordrer ennå.")}</p>;
  return (
    <div className="panel">
      <table>
        <thead>
          <tr><th>{t("Ordre")}</th><th>{t("Dato")}</th><th>{t("Status")}</th><th className="h">{t("Kort")}</th><th className="h">{t("Totalt")}</th></tr>
        </thead>
        <tbody>
          {ordrer.map((o) => (
            <tr key={o.ordrenr} style={{ cursor: "pointer" }} onClick={() => onÅpne(o.ordrenr)}>
              <td><button className="lenke">{o.ordrenr}</button></td>
              <td>{new Date(o.created_at).toLocaleDateString(lokal())}</td>
              <td>{t(STATUS[o.status] || o.status)}{o.sporingsnr ? ` · ${o.sporingsnr}` : ""}</td>
              <td className="h">{o.antall_kort}</td>
              <td className="h tall">{kroner(Number(o.varer_ore) + Number(o.frakt_ore))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function KundeOrdre({ nr, onLukk }) {
  const [o, setO] = useState(null);
  useEffect(() => {
    kapi.ordre(nr).then((r) => setO(r.ordre)).catch(() => onLukk());
  }, [nr]);
  if (!o) return <p className="dempet">{t("Henter…")}</p>;
  return (
    <div className="panel">
      <div className="krop">
        <button className="knapp liten" onClick={onLukk}>{t("← Alle ordrer")}</button>
        <h2 style={{ marginBottom: 2 }}>{t("Ordre ")}{o.ordrenr}</h2>
        <div className="dempet">
          {new Date(o.created_at).toLocaleString(lokal())} · {t(STATUS[o.status] || o.status)}
          {o.sendt_at ? ` ${new Date(o.sendt_at).toLocaleDateString(lokal())}` : ""}
        </div>
        {o.sporingsnr && (
          <p>{t("Sporingsnummer:")}{" "}
            <a href={`https://sporing.posten.no/sporing/${encodeURIComponent(o.sporingsnr)}`} target="_blank" rel="noreferrer">
              {o.sporingsnr}
            </a>
          </p>
        )}
        <OrdreLinjer o={o} />
      </div>
    </div>
  );
}

const GRUNNER = {
  kjopsordre: "Oppgjør for kort du solgte",
  manuell: "Lagt inn av butikken",
  kjop: "Brukt i butikken",
  refusjon: "Refundert til kreditt",
  retting: "Retting",
};

// Kort kunden har solgt til oss — innkjøpsordrene fra kortsalg-siden.
const SALGSSTATUS = {
  pending: "Venter på kortene",
  received: "Mottatt",
  stocked: "Mottatt",
  cancelled: "Kansellert",
};
function MineSalg() {
  const [d, setD] = useState(null);
  const [åpen, setÅpen] = useState(null);
  useEffect(() => {
    kapi.salg().then(setD).catch(() => setD({ ordrer: [] }));
  }, []);
  if (!d) return <p className="dempet">{t("Henter…")}</p>;
  if (d.bekreftet === false) return <p className="dempet">{t("Salgene dine vises når e-postadressen er bekreftet.")}</p>;
  if (!d.ordrer.length) {
    return (
      <div className="panel">
        <div className="tom">
          <b>{t("Ingen salg ennå")}</b>{t("Har du kort å selge? ")}<a href="https://kortsalg.korthaien.no">{t("Se hva vi betaler")}</a>{t(" — oppgjøret blir kreditt du kan handle for her.")}</div>
      </div>
    );
  }
  return (
    <div className="panel">
      <table>
        <thead>
          <tr><th>{t("Ordre")}</th><th>{t("Sendt inn")}</th><th>{t("Status")}</th><th className="h">{t("Kort")}</th><th className="h">{t("Oppgjør")}</th></tr>
        </thead>
        <tbody>
          {d.ordrer.map((o) => {
            const antall = o.linjer.reduce((n, l) => n + l.antall, 0);
            const vis = åpen === o.ordrenr;
            return [
              <tr key={o.ordrenr} onClick={() => setÅpen(vis ? null : o.ordrenr)} style={{ cursor: "pointer" }}>
                <td><span className="kode">{o.ordrenr}</span></td>
                <td>{new Date(o.created_at).toLocaleDateString(lokal())}</td>
                <td>
                  {o.oppgjort_at ? t("Oppgjort") : t(SALGSSTATUS[o.status] || o.status)}
                  {o.oppgjort_at && <div className="dempet" style={{ fontSize: 12 }}>{new Date(o.oppgjort_at).toLocaleDateString(lokal())}</div>}
                </td>
                <td className="h tall">{antall}</td>
                <td className="h tall">{kroner(o.sum_ore)}</td>
              </tr>,
              vis && (
                <tr key={o.ordrenr + "-l"}>
                  <td colSpan={5} style={{ background: "var(--papir)" }}>
                    <table>
                      <tbody>
                        {o.linjer.map((l, i) => (
                          <tr key={i}>
                            <td>{l.card_name}{l.finish === "foil" ? t(" · foil") : ""}<div className="dempet" style={{ fontSize: 12 }}>{l.set_name}</div></td>
                            <td>{l.condition}</td>
                            <td className="h tall">{l.antall}</td>
                            <td className="h tall">{kroner(l.enhet_ore * l.antall)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

function KundeKreditt() {
  const [k, setK] = useState(null);
  useEffect(() => {
    kapi.kreditt().then(setK).catch(() => setK({ tilgjengelig_ore: 0, bevegelser: [] }));
  }, []);
  if (!k) return <p className="dempet">{t("Henter…")}</p>;
  if (k.bekreftet === false) {
    return <p className="dempet">{t("Kreditten vises når e-postadressen er bekreftet.")}</p>;
  }
  return (
    <div className="panel">
      <div className="krop">
        <div className="dempet" style={{ fontSize: 13 }}>{t("Tilgjengelig kreditt")}</div>
        <div className="tall pris-stor">{kroner(k.tilgjengelig_ore)}</div>
        <p className="dempet" style={{ fontSize: 13 }}>{t("Kreditt utløper ikke, og kan brukes på hele ordren, også frakten. Saldoen er summen av linjene under.")}</p>
      </div>
      {k.bevegelser.length > 0 && (
        <table>
          <thead><tr><th>{t("Dato")}</th><th>{t("Hva")}</th><th className="h">{t("Beløp")}</th></tr></thead>
          <tbody>
            {k.bevegelser.map((b) => (
              <tr key={b.id}>
                <td>{new Date(b.created_at).toLocaleDateString(lokal())}</td>
                <td>{t(GRUNNER[b.grunn] || b.grunn)}{b.order_no ? ` · ${b.order_no}` : ""}</td>
                <td className="h tall" style={{ color: Number(b.ore) < 0 ? undefined : "var(--ok)" }}>
                  {Number(b.ore) > 0 ? "+" : ""}{kroner(b.ore)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Profil({ onUt }) {
  const h = useHandel();
  const k = h.kunde;
  const [p, setP] = useState({
    navn: k.navn || "", telefon: k.telefon || "", adresse: k.adresse || "", postnr: k.postnr || "", poststed: k.poststed || "",
    land: k.land || "NO",
  });
  const [gammelt, setGammelt] = useState("");
  const [nytt, setNytt] = useState("");
  const [melding, setMelding] = useState("");
  const [feil, setFeil] = useState("");
  const felt = (n) => ({ value: p[n], onChange: (e) => setP({ ...p, [n]: e.target.value }) });

  return (
    <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          setFeil(""); setMelding("");
          try {
            await kapi.profil(p);
            await h.oppdaterKonto();
            setMelding(t("Lagret."));
          } catch (e) {
            setFeil(t(e.message));
          }
        }}
      >
        <header><h3>{t("Adresse")}</h3></header>
        <div className="krop skjema">
          {melding && <div className="varsel ok">{melding}</div>}
          {feil && <div className="varsel feil">{feil}</div>}
          <label>{t("E-post")}<input value={k.email} disabled /></label>
          <NavnFelt verdi={p.navn} onEndre={(v) => setP((x) => ({ ...x, navn: v }))} />
          <label>{t("Telefon")}<input type="tel" autoComplete="tel" {...felt("telefon")} /></label>
          <label>{t("Adresse")}<input autoComplete="street-address" {...felt("adresse")} /></label>
          <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 10 }}>
            <label>{t("Postnr.")}<input autoComplete="postal-code" {...felt("postnr")} /></label>
            <label>{t("Poststed")}<input autoComplete="address-level2" {...felt("poststed")} /></label>
          </div>
          <label>{t("Land")}<LandVelger verdi={p.land} onEndre={(v) => setP({ ...p, land: v })} autoComplete="country" /></label>
          <button className="knapp primar">{t("Lagre")}</button>
        </div>
      </form>

      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          setFeil(""); setMelding("");
          try {
            await kapi.passord(gammelt, nytt);
            setGammelt(""); setNytt("");
            setMelding(t("Passordet er endret."));
            await h.oppdaterKonto();
          } catch (e) {
            setFeil(t(e.message));
          }
        }}
      >
        <header><h3>{k.har_passord ? t("Bytt passord") : t("Lag passord")}</h3></header>
        <div className="krop skjema">
          {!k.har_passord && (
            <p className="dempet" style={{ marginTop: 0, fontSize: 13 }}>{t("Du logger inn med Google. Med et passord kan du også logge inn uten.")}</p>
          )}
          {k.har_passord && (
            <label>{t("Nåværende passord")}<input type="password" autoComplete="current-password" value={gammelt} onChange={(e) => setGammelt(e.target.value)} />
            </label>
          )}
          <label>{t("Nytt passord")}<input type="password" minLength={8} autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} />
          </label>
          <button className="knapp">{t("Lagre passord")}</button>
        </div>
      </form>

      <Nyhetsbrev />

      <SlettKonto onUt={onUt} />
    </div>
  );
}

// Kunden sletter kontoen selv. Ordrene står igjen (bokføringsloven), og
// kreditten følger e-postadressen — det står her før noe skjer.
function SlettKonto({ onUt }) {
  const h = useHandel();
  const k = h.kunde;
  const [åpen, setÅpen] = useState(false);
  const [passord, setPassord] = useState("");
  const [bekreft, setBekreft] = useState("");
  const [feil, setFeil] = useState("");
  const [jobber, setJobber] = useState(false);
  const [ferdig, setFerdig] = useState(false);

  if (ferdig) {
    return (
      <div className="panel">
        <header><h3>{t("Kontoen er slettet")}</h3></header>
        <div className="krop">{t("Du er logget ut, og får en bekreftelse på e-post.")}</div>
      </div>
    );
  }
  return (
    <div className="panel" style={åpen ? { borderColor: "var(--feil)" } : undefined}>
      <header><h3>{t("Slett kontoen")}</h3></header>
      <div className="krop skjema">
        {!åpen ? (
          <>
            <p className="dempet" style={{ margin: 0, fontSize: 13 }}>{t("Sletter innloggingen, adressen, telefonnummeret og ønskelista di.")}</p>
            <button type="button" className="knapp fare" onClick={() => setÅpen(true)}>{t("Slett kontoen…")}</button>
          </>
        ) : (
          <form
            className="skjema"
            onSubmit={async (e) => {
              e.preventDefault();
              setFeil("");
              setJobber(true);
              try {
                await kapi.slettKonto(k.har_passord ? { passord } : { bekreft });
                setFerdig(true);
                await h.oppdaterKonto();
                onUt?.();
              } catch (e2) {
                setFeil(e2.message);
              }
              setJobber(false);
            }}
          >
            {feil && <div className="varsel feil" style={{ margin: 0 }}>{feil}</div>}
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.55 }}>
              <li>{t("Innloggingen, adressen, telefonnummeret og ønskelista slettes. Du logges ut overalt.")}</li>
              <li>{t("Ordrene dine oppbevares i fem år, fordi bokføringsloven krever det.")}</li>
              {h.kreditt_ore > 0 && (
                <li>{t("Du har ")}<b>{kroner(h.kreditt_ore)}</b>{t(" i kreditt. Den står igjen på e-postadressen, og er der hvis du lager konto igjen med samme adresse. Vil du heller bruke den først, gjør det før du sletter.")}</li>
              )}
            </ul>
            {k.har_passord ? (
              <label>{t("Passordet ditt, for å bekrefte")}<input type="password" autoComplete="current-password" required value={passord} onChange={(e) => setPassord(e.target.value)} />
              </label>
            ) : (
              <label>{t("Skriv SLETT for å bekrefte")}<input value={bekreft} required onChange={(e) => setBekreft(e.target.value)} />
              </label>
            )}
            <div className="rad-flex">
              <button type="button" className="knapp" disabled={jobber} onClick={() => { setÅpen(false); setFeil(""); }}>{t("Avbryt")}</button>
              <button className="knapp fare" disabled={jobber}>{jobber ? t("Sletter…") : t("Slett kontoen for godt")}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

// Påmelding til nyhetsbrev på Min side. Lagres med en gang du krysser av.
function Nyhetsbrev() {
  const h = useHandel();
  const [på, setPå] = useState(!!h.kunde.nyhetsbrev);
  const [melding, setMelding] = useState("");
  const [feil, setFeil] = useState("");
  async function endre(v) {
    setPå(v); setMelding(""); setFeil("");
    try {
      await kapi.profil({ nyhetsbrev: v });
      await h.oppdaterKonto();
      setMelding(v ? t("Du er meldt på nyhetsbrevet.") : t("Du er meldt av nyhetsbrevet."));
    } catch (e) {
      setPå(!v);
      setFeil(t(e.message));
    }
  }
  return (
    <div className="panel">
      <header><h3>{t("Nyhetsbrev")}</h3></header>
      <div className="krop skjema">
        {melding && <div className="varsel ok">{melding}</div>}
        {feil && <div className="varsel feil">{feil}</div>}
        <label className="rad-flex" style={{ gap: 8, fontSize: 13.5, alignItems: "flex-start", flexWrap: "nowrap" }}>
          <input type="checkbox" checked={på} onChange={(e) => endre(e.target.checked)} style={{ flex: "none", marginTop: 3 }} />
          <span style={{ flex: 1, minWidth: 0 }}>{t("Send meg nyhetsbrev om nye kort, sett og tilbud.")}</span>
        </label>
      </div>
    </div>
  );
}
