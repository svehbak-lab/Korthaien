import { Ønske } from "./Onske.jsx";
import SettStabel from "./SettStabel.jsx";
import Bulksok from "./Bulksok.jsx";
import Tilstandsguide from "./Tilstandsguide.jsx";
import { useState, useEffect, useMemo, useRef } from "react";
import { api, kroner, CONDITIONS } from "../api.js";
import { t, lokal, valgSynlig, byttSpråk, hentSpråk } from "../sprak.js";
import Bunn, { Kontakt, Frakt as Fraktside, Kreditt as Kredittside, OmOss, Retur, Tix, Vilkar, Personvern } from "./Bunn.jsx";
import { LeggProduktIKurven, HandelProvider, useHandel, LeggIKurven, KurvSide, Kasse, Kvittering, LoggInn, NyttPassord, MinSide, Bekreft } from "./Handel.jsx";
import { kunde as kapi, bildeUrl } from "../api.js";

// ─────────────────────────────────────────────────────────────────────────────
// BUTIKKVISNING
// ─────────────────────────────────────────────────────────────────────────────
// Forhåndsvisning av hvordan kundene vil se kortene. Ligger i admin inntil
// salgssiden bygges, og flyttes ut da.
//
// Hensikten er ikke pynt. Det er den eneste måten å oppdage at et intervall
// traff feil: prisene må stå ved siden av kortet, ikke i en tabell over regler.
//
// Sorteringen skjer på serveren, over hele settet. Sorterer man bare de kortene
// man allerede har hentet, får man den dyreste av de 25 første.

const FARGER = [
  { kode: "W", navn: "Hvit" },
  { kode: "U", navn: "Blå" },
  { kode: "B", navn: "Svart" },
  { kode: "R", navn: "Rød" },
  { kode: "G", navn: "Grønn" },
  { kode: "C", navn: "Fargeløs" },
];

const TYPER = ["Creature", "Instant", "Sorcery", "Artifact", "Enchantment", "Planeswalker", "Land"];

const SORTERING = [
  { id: "navn", navn: "Navn, A til Å" },
  { id: "navn_ned", navn: "Navn, Å til A" },
  { id: "pris_ned", navn: "Pris, høy til lav" },
  { id: "pris_opp", navn: "Pris, lav til høy" },
];

const RARITETER = ["mythic", "rare", "uncommon", "common", "special"];

// Rariteten er små bokstaver i dataene, men skal leses som en etikett ved
// siden av Hvit, Blå og Creature.
const stor = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const TOMT = {
  q: "", rarity: [], farge: [], type: [],
  // «Bare disse fargene». Av som standard: «minst én av dem» er det folk
  // mener når de huker av hvit og blå.
  fargeEksakt: false,
  // Forsiden viser det du faktisk har. Et tomt skjermbilde forteller ingenting.
  baresalg: true, prisFra: "", prisTil: "",
};

// Filtrene, sorteringen og visningen står i adressen, så en oppdatering (F5)
// lander i nøyaktig samme liste. Bare det som avviker fra standard skrives,
// så vanlige lenker forblir korte.
const SORTERINGER_STD = "navn";
function filtreTilAdresse(p, f, { sortering, perSide, visning }) {
  if (!f.baresalg) p.set("lager", "0");
  if (f.rarity.length) p.set("r", f.rarity.join(","));
  if (f.farge.length) p.set("c", f.farge.join(","));
  if (f.fargeEksakt) p.set("ce", "1");
  if (f.type.length) p.set("t", f.type.join(","));
  if (f.prisFra !== "" && f.prisFra != null) p.set("pf", String(f.prisFra));
  if (f.prisTil !== "" && f.prisTil != null) p.set("pt", String(f.prisTil));
  if (sortering && sortering !== SORTERINGER_STD) p.set("sort", sortering);
  if (perSide && perSide !== 25) p.set("vis", String(perSide));
  if (visning && visning !== "detalj") p.set("visning", visning);
}
function filtreFraAdresse(p) {
  const liste = (k) => (p.get(k) ? p.get(k).split(",").filter(Boolean) : []);
  return {
    ...TOMT,
    q: p.get("q") || "",
    baresalg: p.get("lager") !== "0",
    rarity: liste("r"),
    farge: liste("c"),
    fargeEksakt: p.get("ce") === "1",
    type: liste("t"),
    prisFra: p.get("pf") || "",
    prisTil: p.get("pt") || "",
  };
}
const adresse = () => new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");

// Kurven og kundekontoen deles av alle skjermene i butikken, så de ligger i
// en kontekst rundt hele siden.
export default function Butikk(props) {
  return (
    <HandelProvider>
      <ButikkSider {...props} />
    </HandelProvider>
  );
}

// Bare tilbake til våre egne sider — ellers kunne en lenke brukt innloggingen
// til å sende folk videre hvor som helst.
const TILBAKE = "korthaien-tilbake";
function trygtTilbake(url) {
  try {
    const u = new URL(url);
    if (u.hostname === "localhost") return true;
    return u.protocol === "https:" && (u.hostname === "korthaien.no" || u.hostname.endsWith(".korthaien.no"));
  } catch {
    return false;
  }
}
function hentTilbake() {
  try {
    const x = JSON.parse(localStorage.getItem(TILBAKE) || "null");
    if (x && Date.now() - x.t < 3 * 3600_000 && trygtTilbake(x.url)) return x.url;
  } catch {}
  return null;
}

// Lenkene tilbake fra Stripe, Google og «glemt passord»-e-posten lander på
// butikkens adresse med et spørsmål i URL-en. Det leses én gang og fjernes,
// så en oppdatering av siden ikke gjør det samme på nytt.
// Skjermene som kan stå i adressen og hentes fram igjen ved oppdatering.
// Kassen, kvitteringen og passordskjermene er engangssteg og hører ikke med.
const BEVAR_SKJERM = ["sett", "sealed", "komplettsett", "tix", "kurv", "konto", "kontakt", "omoss", "kreditt",
  "bulksok", "vilkar", "personvern", "retur", "frakt", "tilstand"];
const BUTIKK_ALENE = () => typeof window !== "undefined" && !!window.__butikkAlene;

function lesLenke() {
  const p = new URLSearchParams(window.location.search);
  const ut = {
    kasse: p.get("kasse"),
    ordre: p.get("ordre"),
    m: p.get("m"),
    nyttpassord: p.get("nyttpassord"),
    innlogging: p.get("innlogging"),
    bekreft: p.get("bekreft"),
    kort: p.get("kort"),
    side: p.get("side"),
    q: p.get("q"),
    sett: p.get("sett"),
    fane: p.get("fane"),
    p: p.get("p"),
    tilbake: p.get("tilbake"),
  };
  // Salgssiden sender kunden hit for å logge inn, og vil ha henne tilbake
  // etterpå. Huskes i nettleseren, så det overlever Google-innloggingen og
  // lenken i bekreftelseseposten.
  if (ut.tilbake && trygtTilbake(ut.tilbake)) {
    try { localStorage.setItem(TILBAKE, JSON.stringify({ url: ut.tilbake, t: Date.now() })); } catch {}
    ut.innlogging = ut.innlogging || "1";
  }
  // Engangslenkene (betaling, passord, innlogging) fjernes, så en oppdatering
  // ikke gjør det samme på nytt. Hvor kunden står (side, kort, sett, søk)
  // blir stående — det er det som gjør at en oppdatering lander samme sted.
  const engang = ["kasse", "ordre", "m", "nyttpassord", "innlogging", "bekreft", "tilbake"];
  if (engang.some((k) => p.has(k))) {
    for (const k of engang) p.delete(k);
    const rest = p.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
  }
  return ut;
}

function ButikkSider({ onFeil }) {
  const h = useHandel();
  const [lenke] = useState(lesLenke);
  const [sett, setSett] = useState(() => lenke.sett || null);
  const [alle, setAlle] = useState([]);
  const [data, setData] = useState(null);
  // Tallene (fanene, antall sider) hentes for seg. De tar et par sekunder å
  // telle, og skal ikke holde kortene igjen.
  const [tall, setTall] = useState(null);
  const [laster, setLaster] = useState(false);
  // Søket ga opp (tok over 20 sekunder). Da vises «Prøv igjen», ikke et
  // evig «Henter…».
  const [tregt, setTregt] = useState(false);
  const [forsøk, setForsøk] = useState(0);
  const [visning, setVisning] = useState(() => adresse().get("visning") || "detalj");
  const [visFiltre, setVisFiltre] = useState(false);
  // Fanene er én tilstand, ikke to. «Sealed» og «Om settet» er faner paa
  // linje med de andre for den som ser paa, men de er ikke finish — derfor
  // utledes finish herfra, og spoerringen kan aldri faa «sealed» som finish.
  const [fane, setFane] = useState(() => lenke.fane || "alle");
  const finish = KORTFANER.some((x) => x.id === fane) ? fane : "alle";
  const [settinfo, setSettinfo] = useState(null);
  const [sortering, setSortering] = useState(() => adresse().get("sort") || SORTERINGER_STD);
  const [perSide, setPerSide] = useState(() => parseInt(adresse().get("vis") || "25", 10) || 25);
  const [side, setSide] = useState(() => Math.max(1, parseInt(lenke.p || "1", 10) || 1));
  // Trykker man på et settnavn, vil man se settet — ikke søket man kom fra.
  // Filtrene nullstilles (bare kort på lager, som ellers), og fanen går
  // tilbake til «Alle treff».
  const velgSett = (kode) => {
    setF(TOMT);
    setFane("alle");
    setSett(kode);
    setÅpentKort(null);
    setSkjerm("liste");
    window.scrollTo(0, 0);
  };
  // ?q= fra toppen på salgssiden: rett i lista med søket.
  const [f, setF] = useState(() => filtreFraAdresse(adresse()));
  // ?kort=<id> fra e-posten om ønskelista åpner kortet direkte.
  const [åpentKort, setÅpentKort] = useState(() => lenke.kort || null);
  // Utførelsen raden man trykket på, så en foil-rad åpner kortet i foil.
  const [åpenFinish, setÅpenFinish] = useState(null);
  const [minSideFane, setMinSideFane] = useState(() =>
    lenke.side === "onskeliste" ? "onskeliste" : lenke.side === "minesalg" ? "salg" : "ordrer"
  );
  // Forsiden først. Lista er fortsatt det arbeidsredskapet den alltid har
  // vært — den er ett klikk unna, og søket herfra lander rett i den.
  const [skjerm, setSkjerm] = useState(() =>
    lenke.kasse === "ok" ? "kvittering"
      : lenke.kasse === "avbrutt" ? "kurv"
      : lenke.nyttpassord ? "nyttpassord"
      : lenke.bekreft ? "bekreft"
      : lenke.innlogging ? "konto"
      : lenke.q || lenke.sett || lenke.side === "liste" ? "liste"
      : ["onskeliste", "minekjop", "minesalg"].includes(lenke.side) ? "konto"
      // Lenkene fra salgssiden (toppen og bunnen der) peker hit.
      : ["vilkar", "personvern", "retur", "frakt", "tilstand", "sett", "sealed", "komplettsett", "tix", "kurv",
         "konto", "kontakt", "omoss", "kreditt", "bulksok"].includes(lenke.side) ? lenke.side
      : "forside"
  );
  const [kvittering, setKvittering] = useState(
    lenke.kasse === "ok" ? { nr: lenke.ordre, m: lenke.m } : null
  );
  const [kurvmelding, setKurvmelding] = useState("");
  // Etter innlogging fra kassen skal kunden tilbake til kassen, ikke til
  // «Min side».
  const [etterInnlogging, setEtterInnlogging] = useState(null);

  // Innlogget med bekreftet e-post og kom fra salgssiden: tilbake dit.
  useEffect(() => {
    if (!h.kunde?.bekreftet) return;
    const url = hentTilbake();
    if (!url) return;
    try { localStorage.removeItem(TILBAKE); } catch {}
    window.location.assign(url);
  }, [h.kunde?.bekreftet]);

  // Trykket kunden «tilbake» på Stripe-siden, frigis kortene med en gang.
  useEffect(() => {
    if (lenke.kasse === "avbrutt" && lenke.ordre) {
      kapi.avbryt(lenke.ordre, lenke.m).catch(() => {});
      setKurvmelding(t("Betalingen ble avbrutt. Kortene ligger fortsatt i kurven."));
    }
  }, []);
  // Temaet kommer fra innstillingene, ikke fra nettleseren: det er butikkens
  // utseende og ikke den enkeltes. Null som startverdi, ikke "dagens" — da
  // rekker ikke siden aa blinke i feil tema foer svaret er inne.
  const [tema, setTema] = useState(null);
  // Hvor mange sealed og komplette sett som finnes paa lager. Styrer om
  // menypunktet og forsideseksjonen vises i det hele tatt.
  const [produktantall, setProduktantall] = useState(null);
  // Sealed kan slås av under Produkter i admin. Da teller vi dem som null,
  // så menyen, forsiden og sidene for dem forsvinner av seg selv.
  const [visSealed, setVisSealed] = useState(true);
  const produktantallVist = visSealed ? produktantall : {};

  useEffect(() => {
    kapi.foretak().then((s) => { setTema(s.tema || "dagens"); setVisSealed(s.vis_sealed !== false); }).catch(() => setTema("dagens"));
  }, []);

  useEffect(() => {
    kapi.produkter({ bareLager: 1 }).then((r) => setProduktantall(r.antall || {})).catch(() => {});
  }, []);

  useEffect(() => {
    kapi.settliste().then((r) => setAlle(r.sett.filter((s) => Number(s.enabled)))).catch(onFeil);
  }, []);

  // Fakta om settet du staar i. Samme svar bestemmer om Sealed-fanen vises
  // og fyller «Om settet», saa de to aldri kan bli uenige.
  useEffect(() => {
    if (!sett) {
      setSettinfo(null);
      return;
    }
    let avbrutt = false;
    setSettinfo(null);
    kapi.settinfo(sett).then((r) => !avbrutt && setSettinfo(r.info)).catch(() => {});
    return () => {
      avbrutt = true;
    };
  }, [sett]);

  // Fanene som bare finnes inne i et sett kan forsvinne under foettene paa
  // deg: du bytter sett, og det nye har ingen sealed. Da skal du lande paa
  // «Alle treff» og ikke paa en tom fane.
  useEffect(() => {
    if (fane === "om" && !sett) setFane("alle");
    if (fane === "sealed" && (!sett || (settinfo && settprodukter(settinfo) === 0))) setFane("alle");
  }, [sett, settinfo, fane]);

  // Endrer du et filter, må du tilbake til første side. Ellers står du på side
  // sju i et resultat med to sider og ser ingenting.
  // Ny avgrensning, ny side 1 — men ikke ved oppstart, der siden kan komme
  // fra adressen.
  const førsteGang = useRef(true);
  // Tilbake/frem i nettleseren setter filtre og side på én gang; da skal ikke
  // filterbyttet nullstille siden som nettopp ble hentet fra adressen.
  const fraHistorikk = useRef(false);
  useEffect(() => {
    if (førsteGang.current) { førsteGang.current = false; return; }
    if (fraHistorikk.current) { fraHistorikk.current = false; return; }
    setSide(1);
  }, [sett, finish, sortering, perSide, f]);

  // Adressen følger det kunden ser, så en oppdatering lander samme sted og
  // tilbakeknappen i nettleseren går til forrige side i butikken. Bare når
  // butikken står alene på korthaien.no, ikke inne i admin.
  const fraAdresse = useRef(false);
  useEffect(() => {
    if (!BUTIKK_ALENE()) return;
    if (fraAdresse.current) { fraAdresse.current = false; return; }
    const p = new URLSearchParams();
    if (åpentKort) p.set("kort", åpentKort);
    else if (skjerm === "liste") {
      if (sett) p.set("sett", sett);
      if (f.q) p.set("q", f.q);
      if (!sett && !f.q) p.set("side", "liste");
      if (fane !== "alle") p.set("fane", fane);
      filtreTilAdresse(p, f, { sortering, perSide, visning });
      if (side > 1) p.set("p", String(side));
    } else if (BEVAR_SKJERM.includes(skjerm)) p.set("side", skjerm);
    else if (skjerm === "kasse") p.set("side", "kurv");
    const ny = window.location.pathname + (p.toString() ? `?${p}` : "");
    const nå = window.location.pathname + window.location.search;
    if (ny === nå) return;
    // Ny skjerm, nytt kort eller nytt sett: et steg i historikken. Søk,
    // fane og side byttes på stedet.
    const gammel = new URLSearchParams(window.location.search);
    const nyttSted = gammel.get("kort") !== p.get("kort") || gammel.get("side") !== p.get("side") || gammel.get("sett") !== p.get("sett");
    (nyttSted ? window.history.pushState : window.history.replaceState).call(window.history, null, "", ny);
  }, [skjerm, åpentKort, sett, f, fane, side, sortering, perSide, visning]);

  // Tilbake og frem i nettleseren.
  useEffect(() => {
    if (!BUTIKK_ALENE()) return;
    const vedPop = () => {
      const p = new URLSearchParams(window.location.search);
      fraAdresse.current = true;
      fraHistorikk.current = true;
      setTimeout(() => { fraHistorikk.current = false; }, 0);
      const kort = p.get("kort");
      const sideNavn = p.get("side");
      setÅpentKort(kort || null);
      if (p.get("sett") || p.get("q") || sideNavn === "liste") {
        setSett(p.get("sett") || null);
        setF(filtreFraAdresse(p));
        setFane(p.get("fane") || "alle");
        setSortering(p.get("sort") || SORTERINGER_STD);
        setPerSide(parseInt(p.get("vis") || "25", 10) || 25);
        setVisning(p.get("visning") || "detalj");
        setSide(Math.max(1, parseInt(p.get("p") || "1", 10) || 1));
        setSkjerm("liste");
      } else if (!kort) {
        setSkjerm(BEVAR_SKJERM.includes(sideNavn) ? sideNavn : "forside");
      }
    };
    window.addEventListener("popstate", vedPop);
    return () => window.removeEventListener("popstate", vedPop);
  }, []);

  // Nytt sett: tøm lista med en gang. Ellers står forrige visning — med
  // tallene for hele lageret — og ser ut som svaret mens settet hentes.
  useEffect(() => { setData(null); setTall(null); }, [sett]);

  // Hvert søk får et løpenummer. Svarene kan komme i feil rekkefølge — et
  // tregt søk på hele katalogen kan komme etter det raske søket på «egg» —
  // og da skal bare svaret på det siste søket vises.
  const søkNr = useRef(0);
  useEffect(() => {
    setLaster(true);
    setTregt(false);
    const nr = ++søkNr.current;
    const avbryt = new AbortController();
    const ty = setTimeout(() => {
      kapi.katalog({
        sett: sett || "", finish, sortering, side, perSide, ...f,
        rarity: f.rarity.join(","), farge: f.farge.join(","), type: f.type.join(","),
        telling: "uten",
      }, avbryt.signal)
        .then((d) => {
          if (nr !== søkNr.current) return;
          setData(d);
        })
        .catch((e) => {
          if (nr !== søkNr.current || e.avbrutt) return;
          if (e.tidsavbrudd) setTregt(true);
          else onFeil(e);
        })
        .finally(() => { if (nr === søkNr.current) setLaster(false); });
    }, 250);
    // Et nytt søk avbryter det forrige, så et tregt svar ikke holder igjen.
    return () => { clearTimeout(ty); avbryt.abort(); };
  }, [sett, finish, sortering, side, perSide, f, forsøk]);

  // Tallene: samme søk, men bare tellingen. Sortering og side endrer ikke
  // tallene, så å bla henter dem ikke på nytt.
  const tallNr = useRef(0);
  useEffect(() => {
    setTall(null);
    const nr = ++tallNr.current;
    const avbryt = new AbortController();
    const ty = setTimeout(() => {
      kapi.katalog({
        sett: sett || "", finish, perSide, ...f,
        rarity: f.rarity.join(","), farge: f.farge.join(","), type: f.type.join(","),
        telling: "bare",
      }, avbryt.signal)
        .then((d) => { if (nr === tallNr.current) setTall(d); })
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(ty); avbryt.abort(); };
  }, [sett, finish, perSide, f, forsøk]);

  // Siden var forbi slutten (en gammel lenke, et strammere filter): gå til
  // siste side når tallene viser hvor den er.
  useEffect(() => {
    if (tall?.sider && side > tall.sider) setSide(tall.sider);
  }, [tall, side]);

  const synlige = useMemo(() => {
    if (!data) return [];
    return data.kort
      .map((k) => ({
        ...k,
        // I «Vanlig» og «Foil» er det den utførelsen og ingen annen — står
        // du i foil-fanen, skal du ikke få et kort uten foilmerke.
        //
        // I «Alle treff» er hver rad én utførelse (vis_finish): et kort du
        // har både vanlig og i foil, står to ganger. Fanen er da summen av
        // Vanlig og Foil.
        valgt:
          finish === "alle"
            ? k.varianter.find((v) => v.finish === k.vis_finish) || k.varianter[0] || null
            : k.varianter.find((v) => v.finish === finish) || null,
      }))
      .filter((k) => k.valgt?.tilstander.length);
  }, [data, finish]);

  const endre = (felt, verdi) => setF((x) => ({ ...x, [felt]: verdi }));
  // Haker legger til og fjerner fra en liste. Ett valg er sjelden nok — man
  // leter gjerne etter rare og mythic samtidig.
  const veksle = (felt, verdi) =>
    setF((x) => ({
      ...x,
      [felt]: x[felt].includes(verdi) ? x[felt].filter((v) => v !== verdi) : [...x[felt], verdi],
    }));

  // De to linjene i toppen står på hver eneste skjerm; alt som skifter,
  // skifter under dem. Derfor pakkes alle visningene i det samme skallet i
  // stedet for å ha hver sin ytterdiv — da kan de ikke komme i utakt.
  //
  // Topp holder sin egen søketekst. Den overlever skjermbyttene fordi
  // elementet står på samme plass i treet uansett hvilken gren som
  // returneres, og React beholder tilstanden til en komponent som ikke
  // flytter på seg.
  const skall = (innhold) => (
    <div className="butikk" data-tema={tema || "dagens"}>
      <Topp
        onKonto={() => { setÅpentKort(null); setSkjerm("konto"); }}
        onKurv={() => { setÅpentKort(null); setKurvmelding(""); setSkjerm("kurv"); }}
        produkter={produktantallVist}
        onProdukt={(ty) => { setÅpentKort(null); setSkjerm(ty); }}
        onHjem={() => { setÅpentKort(null); setSkjerm("forside"); }}
        onSøk={(ty) => {
          // Søket i toppen er det samme filteret som feltet i søyla. Ett sted
          // å lete fra, ett sted det havner. Men det leter i hele butikken:
          // den som søker der oppe, vil finne kortet uansett sett, ikke bare i
          // settet de tilfeldigvis sto i.
          endre("q", ty);
          setSett(null);
          setÅpentKort(null);
          setSkjerm("liste");
        }}
        onAlleSett={() => { setÅpentKort(null); setSkjerm("sett"); }}
        onTix={() => { setÅpentKort(null); setSkjerm("tix"); }}
      />
      <div className="b-innhold">{innhold}</div>
      {/* Bunnen staar paa hver skjerm, som toppen. */}
      <Bunn
        onSkjerm={(id) => {
          setÅpentKort(null);
          // Snarveier fra bunnen rett til en fane på «Min side».
          if (id === "onskeliste" || id === "minekjop" || id === "minesalg") {
            setMinSideFane(id === "onskeliste" ? "onskeliste" : id === "minesalg" ? "salg" : "ordrer");
            setSkjerm("konto");
          } else {
            if (id === "konto") setMinSideFane("ordrer");
            setSkjerm(id);
          }
        }}
      />
    </div>
  );

  if (åpentKort) {
    return skall(
      <Kortside
        id={åpentKort}
        startFinish={åpenFinish}
        onLukk={() => { setÅpentKort(null); setSkjerm("liste"); }}
        onÅpne={setÅpentKort}
        onSett={velgSett}
        onFeil={onFeil}
        onLoggInn={() => { setEtterInnlogging(null); setÅpentKort(null); setSkjerm("konto"); }}
      />
    );
  }

  if (skjerm === "forside") {
    return skall(
      <Forside
        produktantall={produktantallVist}
        onProdukt={(ty) => setSkjerm(ty)}
        onButikk={() => setSkjerm("liste")}
        onÅpne={setÅpentKort}
        onSett={velgSett}
        onFeil={onFeil}
      />
    );
  }

  if (skjerm === "kurv") {
    return skall(
      <KurvSide
        melding={kurvmelding}
        onKasse={() => setSkjerm("kasse")}
        onHandleVidere={() => setSkjerm(data ? "liste" : "forside")}
      />
    );
  }
  if (skjerm === "kasse") {
    return skall(
      <Kasse
        onTilbake={() => setSkjerm("kurv")}
        onLoggInn={() => { setEtterInnlogging("kasse"); setSkjerm("konto"); }}
        onKvittering={(nr, m) => { setKvittering({ nr, m }); setSkjerm("kvittering"); }}
      />
    );
  }
  if (skjerm === "kvittering" && kvittering) {
    return skall(<Kvittering nr={kvittering.nr} merke={kvittering.m} onFerdig={() => setSkjerm("forside")} />);
  }
  if (skjerm === "bekreft") {
    return skall(<Bekreft token={lenke.bekreft} onFerdig={() => setSkjerm("konto")} />);
  }
  if (skjerm === "nyttpassord") {
    return skall(<NyttPassord token={lenke.nyttpassord} onFerdig={() => setSkjerm("konto")} />);
  }
  if (skjerm === "konto") {
    if (!h.lastet) return skall(<p className="dempet">{t("Henter…")}</p>);
    if (!h.kunde) {
      return skall(
        <>
          {lenke.innlogging === "feil" && (
            <div className="varsel feil">{t("Innloggingen med Google gikk ikke. Prøv igjen.")}</div>
          )}
          <LoggInn
            onInne={() => {
              const til = etterInnlogging;
              setEtterInnlogging(null);
              setSkjerm(til || "konto");
            }}
          />
        </>
      );
    }
    return skall(<MinSide startfane={minSideFane} onUt={() => setSkjerm("forside")} />);
  }


  if (skjerm === "kontakt") return skall(<Kontakt onFeil={onFeil} />);
  if (skjerm === "frakt") return skall(<Fraktside onFeil={onFeil} />);
  if (skjerm === "kreditt") return skall(<Kredittside />);
  if (skjerm === "omoss") return skall(<OmOss />);
  if (skjerm === "retur") return skall(<Retur />);
  if (skjerm === "vilkar") return skall(<Vilkar onSkjerm={(id) => setSkjerm(id)} />);
  if (skjerm === "personvern") return skall(<Personvern />);
  if (skjerm === "tilstand") return skall(<Tilstandsguide />);
  if (skjerm === "bulksok") return skall(<Bulksok onKurv={() => { setKurvmelding(""); setSkjerm("kurv"); }} />);
  if (skjerm === "tix") return skall(<Tix onFeil={onFeil} onKonto={() => setSkjerm("konto")} />);
  if (visSealed && PRODUKTTYPER.some((ty) => ty.id === skjerm)) {
    return skall(<Produktliste type={skjerm} onFeil={onFeil} />);
  }

  if (skjerm === "sett") {
    return skall(
      <AlleSett sett={alle} onVelg={velgSett} />
    );
  }

  // Visningsknappene står til høyre i fanerekka på bred skjerm. På mobil
  // flyttes de ned til sorteringen: i fanerekka trengte de mer plass enn det
  // var, og Safari på iPhone lot overflyten gjøre hele siden bredere enn
  // skjermen (Chrome holdt den inne i raden).
  const visningsvalg = (klasse) => (
    <div className={`b-visningsvalg ${klasse}`}>
      {/* Rekkefølgen er tetthet: tettest til venstre, mest plass per kort
          til høyre. */}
      <VisningsIkon aktiv={visning === "tekst"} tittel="Tekstvisning" onClick={() => setVisning("tekst")} form="strek" />
      <VisningsIkon aktiv={visning === "detalj"} tittel="Detaljvisning" onClick={() => setVisning("detalj")} form="detalj" />
      <VisningsIkon aktiv={visning === "galleri"} tittel="Galleri" onClick={() => setVisning("galleri")} form="rutenett" />
    </div>
  );

  return skall(
    <>
      {/* På mobil står filtrene over treffene, sammenfoldet bak en knapp —
          ellers får treffene en stripe på siden og skyves ut av skjermen. */}
      <button type="button" className="knapp b-filterknapp" onClick={() => setVisFiltre((v) => !v)} aria-expanded={visFiltre}>
        {visFiltre ? t("Skjul filtre") : t("Filtre")}
        {(() => {
          const n = (f.rarity?.length || 0) + (f.farge?.length || 0) + (f.prisFra ? 1 : 0) + (f.prisTil ? 1 : 0) + (sett ? 1 : 0);
          return n ? ` (${n})` : "";
        })()}
      </button>
      <div className="b-sokeoppsett">
        <div className={`panel b-filtre${visFiltre ? " vis" : ""}`}>
          <div className="krop">
            <Fast navn="Kortnavn">
              <input type="text" value={f.q} onChange={(e) => endre("q", e.target.value)} style={{ width: "100%" }} />
            </Fast>

            {/* Rett under søket: det er det første valget folk vil ta. */}
            <label className="b-baresalg">
              <input type="checkbox" checked={f.baresalg} onChange={(e) => endre("baresalg", e.target.checked)} />{t("Vis kun kort på lager")}</label>

            <Fast navn="Sett">
              <select value={sett || ""} onChange={(e) => setSett(e.target.value || null)} style={{ width: "100%" }}>
                <option value="">{t("Alle sett")}</option>
                {/* Lista har bare settene som er slått på. Står du i et annet
                    (du kom dit via et kort, som Stardates), må det likevel ha
                    et valg — ellers viser nettleseren «Alle sett» mens
                    filteret fortsatt står på settet. */}
                {sett && !alle.some((s) => s.code === sett) && (
                  <option value={sett}>{settinfo?.navn || sett.toUpperCase()}</option>
                )}
                {alle.map((s) => (
                  <option key={s.code} value={s.code}>{s.name}</option>
                ))}
              </select>
            </Fast>

            <Gruppe navn="Raritet">
              {RARITETER.map((r) => (
                <Hake
                  key={r}
                  navn={stor(r)}
                  av={f.rarity.includes(r)}
                  onVeksle={() => veksle("rarity", r)}
                />
              ))}
            </Gruppe>

            <Gruppe navn="Farge">
              {FARGER.map((x) => (
                <Hake
                  key={x.kode}
                  navn={t(x.navn)}
                  av={f.farge.includes(x.kode)}
                  onVeksle={() => veksle("farge", x.kode)}
                />
              ))}
              {/* Står under fargene, ikke som egen gruppe: den endrer
                  betydningen av avhukingene over, og hører til dem.
                  Grå ut når ingen farge er valgt — da gjør den ingenting,
                  og en bryter som ikke gjør noe er verre enn ingen. */}
              <label
                style={{
                  display: "flex", alignItems: "center", gap: 7, cursor: f.farge.length ? "pointer" : "default",
                  fontSize: 13, marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--strek)",
                  color: f.farge.length ? "var(--blekk)" : "var(--dempet)",
                }}
              >
                <input
                  type="checkbox"
                  checked={f.fargeEksakt}
                  disabled={!f.farge.length}
                  onChange={(e) => endre("fargeEksakt", e.target.checked)}
                />{t("Bare disse fargene")}</label>
              <p className="dempet" style={{ fontSize: 11.5, margin: "4px 0 0", lineHeight: 1.4 }}>
                {f.fargeEksakt
                  ? f.farge.filter((x) => x !== "C").length === 1
                    ? t("Bare monofargede kort i den fargen.")
                    : t("Kort som er nøyaktig disse fargene, ikke flere.")
                  : t("Uten denne: kort som har minst én av fargene.")}
              </p>
            </Gruppe>

            <Gruppe navn="Type" lukket>
              {TYPER.map((ty) => (
                <Hake key={ty} navn={ty} av={f.type.includes(ty)} onVeksle={() => veksle("type", ty)} />
              ))}
            </Gruppe>

            <Gruppe navn="Pris">
              <div className="rad-flex" style={{ gap: 4 }}>
                <input
                  type="text" inputMode="numeric" value={f.prisFra} placeholder="fra"
                  onChange={(e) => endre("prisFra", e.target.value.replace(/\D/g, ""))}
                  style={{ width: 62 }}
                />
                <input
                  type="text" inputMode="numeric" value={f.prisTil} placeholder="til"
                  onChange={(e) => endre("prisTil", e.target.value.replace(/\D/g, ""))}
                  style={{ width: 62 }}
                />
              </div>
            </Gruppe>

            <button className="knapp liten" style={{ marginTop: 12 }} onClick={() => { setF(TOMT); setSett(null); setFane("alle"); }}>{t("Nullstill filtre")}</button>
          </div>
        </div>

        <div>
          <>
              <div className="panel" style={{ paddingBottom: 0 }}>
                <div className="krop" style={{ paddingBottom: 0 }}>
                  {/* Fanene er sidenavigasjon, ikke knapper. Antallet i
                      parentes er det som gjør dem verdt å ha.

                      «Alle treff» står først og er standard. De to andre er
                      avgrensninger av den, ikke to halvdeler av katalogen —
                      derfor kan ingen kort bli borte fordi man står i feil
                      fane. Det var dét som gjorde at Kaladesh Inventions
                      ikke dukket opp når man søkte «Sol Ring». */}
                  <div className="faner" role="tablist">
                    {KORTFANER.map((x) => (
                      <button
                        key={x.id}
                        role="tab"
                        aria-selected={fane === x.id}
                        onClick={() => setFane(x.id)}
                      >
                        {t(x.navn)}
                        {tall && <span className="dempet"> ({tall.antall?.[x.id] ?? 0})</span>}
                      </button>
                    ))}

                    {/* Sealed staar bare naar du staar i et sett og det
                        faktisk finnes sealed i det. En fane som aapner en
                        tom liste er en fane som lyver om hva du har. */}
                    {sett && settprodukter(settinfo) > 0 && (
                      <button role="tab" aria-selected={fane === "sealed"} onClick={() => setFane("sealed")}>{t("Sealed")}<span className="dempet"> ({settprodukter(settinfo)})</span>
                      </button>
                    )}

                    {/* «Om settet» staar saa lenge du staar i et sett. Det
                        finnes alltid noe aa si naar settet finnes. */}
                    {sett && (
                      <button role="tab" aria-selected={fane === "om"} onClick={() => setFane("om")}>{t("Om settet")}</button>
                    )}

                    {KORTFANER.some((x) => x.id === fane) && visningsvalg("b-vis-bred")}
                  </div>

                  {KORTFANER.some((x) => x.id === fane) && (
                  <div className="rad-flex" style={{ padding: "10px 0", justifyContent: "space-between" }}>
                    <span className="dempet">
                      {tall
                        ? tall.totalt === 0
                          ? t("Ingen treff")
                          : t("{0}–{1} av {2}", [(side - 1) * tall.perSide + 1, Math.min(side * tall.perSide, tall.totalt), tall.totalt])
                        : data && data.kort.length > 0
                          ? `${(data.side - 1) * data.perSide + 1}–${(data.side - 1) * data.perSide + data.kort.length}`
                          : ""}
                    </span>
                    <div className="rad-flex">
                      <label className="dempet">{t("Sorter")}{" "}
                        <select value={sortering} onChange={(e) => setSortering(e.target.value)}>
                          {SORTERING.map((x) => <option key={x.id} value={x.id}>{t(x.navn)}</option>)}
                        </select>
                      </label>
                      <label className="dempet">{t("Vis")}{" "}
                        <select value={perSide} onChange={(e) => setPerSide(Number(e.target.value))}>
                          {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </label>
                      {visningsvalg("b-vis-smal")}
                    </div>
                  </div>
                  )}
                </div>
              </div>

              {fane === "sealed" && (
                <Produktliste setKode={sett} skjulTittel onFeil={onFeil} />
              )}
              {fane === "om" && <OmSettet info={settinfo} onSett={velgSett} />}

              {KORTFANER.some((x) => x.id === fane) && laster && <p className="dempet">{t("Henter…")}</p>}
              {KORTFANER.some((x) => x.id === fane) && !laster && tregt && (
                <div className="varsel" style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <span>{t("Søket tok uvanlig lang tid.")}</span>
                  <button className="knapp liten" onClick={() => setForsøk((n) => n + 1)}>{t("Prøv igjen")}</button>
                </div>
              )}

              {KORTFANER.some((x) => x.id === fane) && !laster && !tregt && data && (
                <>
                  {/* Kort uten pris vises ikke. Listen over dem ligger under
                      Lagerrapport, ikke her der kundene ser det. */}

                  {/* Samme kort, tre tettheter. Galleriet er ett rutenett og
                      ikke en rekke paneler, så det må stå for seg. */}
                  {visning === "galleri" ? (
                    <div className="b-galleri">
                      {synlige.map((k) => (
                        <Galleriflis
                          key={`${k.id}:${k.valgt.finish}`}
                          kort={k}
                          onÅpne={() => { setÅpenFinish(k.valgt.finish); setÅpentKort(k.id); }}
                          onSett={() => velgSett(k.set_code)}
                        />
                      ))}
                    </div>
                  ) : visning === "tekst" ? (
                    synlige.map((k) => (
                      <Tekstrad
                        key={`${k.id}:${k.valgt.finish}`}
                        kort={k}
                        onÅpne={() => { setÅpenFinish(k.valgt.finish); setÅpentKort(k.id); }}
                        onSett={() => velgSett(k.set_code)}
                      />
                    ))
                  ) : (
                    synlige.map((k) => (
                      <Detaljrad
                        key={`${k.id}:${k.valgt.finish}`}
                        kort={k}
                        onÅpne={() => { setÅpenFinish(k.valgt.finish); setÅpentKort(k.id); }}
                        onSett={() => velgSett(k.set_code)}
                      />
                    ))
                  )}

                  {!synlige.length && <div className="tom">{t("Ingen kort passer filteret.")}</div>}

                  {/* Før tallene er klare, avgjør «flere» (serveren hentet ett
                      kort ekstra) om det finnes en neste side. */}
                  {(tall ? tall.sider > 1 : data.flere || data.side > 1) && (
                    <div className="rad-flex" style={{ justifyContent: "center", marginTop: 16 }}>
                      <button className="knapp" disabled={data.side <= 1} onClick={() => setSide(data.side - 1)}>{t("Forrige")}</button>
                      <span className="dempet">
                        {t("Side ")}{data.side}{tall ? <>{t(" av ")}{tall.sider}</> : null}
                      </span>
                      <button
                        className="knapp"
                        disabled={tall ? data.side >= tall.sider : !data.flere}
                        onClick={() => setSide(data.side + 1)}
                      >{t("Neste")}</button>
                    </div>
                  )}
                </>
              )}
          </>
        </div>
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TOPPEN
// ─────────────────────────────────────────────────────────────────────────────
// To linjer som står på hver eneste side, slik Card Kingdom har det.
//
//   Linje 1, mørk grønn:   logo — søkefelt — Logg inn — kurvene
//   Linje 2, lysere grønn: Alle sett — … — Selg dine kort i oransje
//
// Innlogging og kurvene finnes ikke ennå. De står her likevel, deaktivert,
// fordi det er plasseringen som skal vurderes nå — og fordi en topp som
// mangler halve innholdet ikke sier noe om hvordan den blir.
// Produkttypene staar ett sted. Menyen i toppen, skjermene og seksjonene paa
// forsiden leser alle herfra, saa en ny type blir én linje og ikke tre.
// Kortfanene. De tre er avgrensninger av hverandre, ikke tre halvdeler av
// katalogen — derfor kan ingen kort bli borte fordi man staar i feil fane.
// Alt du har fra utgivelsen, uansett slag. En forseglet boks og et ferdig
// samlet sett hoerer til det samme settet, og den som staar paa settsida
// leter etter begge deler — ikke etter en av dem.
const settprodukter = (info) => (info?.sealed || 0) + (info?.komplettsett || 0);

const KORTFANER = [
  { id: "alle", navn: "Alle treff" },
  { id: "nonfoil", navn: "Vanlig" },
  { id: "foil", navn: "Foil" },
];

const PRODUKTTYPER = [
  { id: "sealed", navn: "Sealed", ingress: "Forseglede bokser, bundles og displayer." },
  { id: "komplettsett", navn: "Komplette sett", ingress: "Hele sett, ferdig samlet." },
];

function Topp({ onHjem, onSøk, onAlleSett, produkter, onProdukt, onKonto, onKurv, onTix }) {
  const [q, setQ] = useState("");
  const h = useHandel();

  return (
    <div className="b-skall-topp">
      <div className="b-linje1">
        <div className="b-midt">
          <button className="b-logo" onClick={onHjem} title={t("Til forsiden")}>
            {/* Ryggfinnen fra kundesiden. Navnet er Korthaien, så finnen er
                et merke og ikke en illustrasjon. Bytt denne mot logofilen
                din når du har en — det er det eneste stedet den står. */}
            <svg viewBox="88 22 128 136" fill="currentColor" aria-hidden="true">
              <path d="M95 150C125 132 172 88 208 30 186 76 182 118 196 150Z" />
            </svg>
            <span>{t("Korthaien")}</span>
          </button>

          <form
            className="b-toppsok"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              onSøk(q.trim());
              // Søket flyttes over i feltet i søyla; toppfeltet tømmes, så
              // et nytt søk ikke starter med det gamle.
              setQ("");
              e.currentTarget.querySelector("input")?.blur();
            }}
          >
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("Søk etter kort")}
              aria-label={t("Søk etter kort")}
            />
            <button type="submit" aria-label={t("Søk")}>
              <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="7" cy="7" r="5" />
                <path d="M11 11l4 4" strokeLinecap="round" />
              </svg>
            </button>
          </form>

          <div className="b-hoyre">
            {valgSynlig() && (
              <span className="b-sprak">
                <button className={hentSpråk() === "no" ? "aktiv" : ""} onClick={() => hentSpråk() !== "no" && byttSpråk("no")}
                  title="Norsk" aria-label="Norsk" aria-pressed={hentSpråk() === "no"}>
                  <svg viewBox="0 0 22 16" width="22" height="16" aria-hidden="true">
                    <rect width="22" height="16" fill="#ba0c2f" />
                    <path d="M6 0h4v16H6zM0 6h22v4H0z" fill="#fff" />
                    <path d="M7 0h2v16H7zM0 7h22v2H0z" fill="#00205b" />
                  </svg>
                </button>
                <button className={hentSpråk() === "en" ? "aktiv" : ""} onClick={() => hentSpråk() !== "en" && byttSpråk("en")}
                  title="English" aria-label="English" aria-pressed={hentSpråk() === "en"}>
                  <svg viewBox="0 0 60 30" width="22" height="16" preserveAspectRatio="none" aria-hidden="true">
                    <clipPath id="uk-t"><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z" /></clipPath>
                    <rect width="60" height="30" fill="#012169" />
                    <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6" />
                    <path d="M0,0 L60,30 M60,0 L0,30" clipPath="url(#uk-t)" stroke="#C8102E" strokeWidth="4" />
                    <path d="M30,0 v30 M0,15 h60" stroke="#fff" strokeWidth="10" />
                    <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" strokeWidth="6" />
                  </svg>
                </button>
              </span>
            )}
            <button className="b-toppknapp" onClick={onKonto}>
              {h.kunde ? t("Min side") : t("Logg inn")}
            </button>

            {/* To kurver, ikke én. Å kjøpe og å selge er to bunker som lever
                side om side: den ene sendes til deg, den andre fra deg. Én
                kurv for begge ville blandet dem.
                Samme symbol på begge — det er ordet under som skiller dem,
                og to ulike symboler ville latt som om de var to ulike ting. */}
            <Kurv navn="Kjøp" antall={h.antall} tittel="Handlekurven" onClick={onKurv} />
            <Kurv navn="Selg" antall={0} tittel="Kortene du selger til meg — kommer" />
          </div>
        </div>
      </div>

      <div className="b-linje2">
        <div className="b-midt">
          <button className="b-navvalg" onClick={onAlleSett}>{t("Alle sett")}</button>
          {/* Sealed og komplette sett staar her og ikke bare paa forsiden:
              toppen vises alltid, og det er der folk leter naar de staar et
              annet sted enn forsiden.

              Punktet vises bare naar det finnes noe aa vise. En meny som
              lenker til en tom side er et loefte den ikke holder. */}
          {PRODUKTTYPER.map((ty) =>
            (produkter?.[ty.id] || 0) > 0 ? (
              <button key={ty.id} className="b-navvalg" onClick={() => onProdukt(ty.id)}>
                {t(ty.navn)}
              </button>
            ) : null
          )}
          {/* Tix ved siden av, med omriss i stedet for fylt farge: lett å
              finne, men «Selg dine kort» er fortsatt det som roper høyest. */}
          {/* De to salgsknappene holdes sammen og til høyre. Blir linja for
              smal, går de ned på en egen rad — fortsatt til høyre. */}
          <span className="b-selgknapper">
            <button className="b-selg-tix" onClick={onTix}>{t("Selg MTGO-tix")}</button>
            <a className="b-selg" href="https://kortsalg.korthaien.no">{t("Selg dine kort")}</a>
          </span>
        </div>
      </div>
    </div>
  );
}

// Kurven i toppen. Tallet ligger oppå symbolet, ordet under — slik blir
// symbolet det samme for begge, og ordet det eneste som skiller dem.
function Kurv({ navn, antall, tittel, onClick }) {
  return (
    <button className="b-kurv" disabled={!onClick} title={t(tittel)} onClick={onClick}>
      <span className="b-kurvikon">
        <svg width="21" height="21" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M2 3h2.2l2 9.5h9l2-7H6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="16.5" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="15" cy="16.5" r="1.3" fill="currentColor" stroke="none" />
        </svg>
        <span className="b-antall">{antall}</span>
      </span>
      <span className="b-kurvnavn">{t(navn)}</span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ALLE SETT
// ─────────────────────────────────────────────────────────────────────────────
// Settene alfabetisk, gruppert på forbokstav. Den som leter etter et bestemt
// sett vet navnet, ikke hvor i rekka det står — derfor bokstavene som anker.
//
// Lista er settene du kjøper fra. Den som skal vise hva du har til salgs i
// hvert sett trenger et antall per sett, og det finnes ingen rute for ennå.
function AlleSett({ sett, onVelg }) {
  if (!sett.length) return <p className="dempet">{t("Henter sett…")}</p>;

  const navnet = (s) => String(s.name || s.code);
  const sortert = [...sett].sort((a, b) => navnet(a).localeCompare(navnet(b), "nb"));

  // Sett som begynner på et tall samles under «#». Ett sett som heter «10th
  // Edition» skal ikke få sin egen bokstav mellom A og B.
  const grupper = [];
  for (const s of sortert) {
    const første = navnet(s).charAt(0).toUpperCase();
    const bokstav = /[A-ZÆØÅ]/.test(første) ? første : "#";
    const siste = grupper[grupper.length - 1];
    if (siste && siste.bokstav === bokstav) siste.sett.push(s);
    else grupper.push({ bokstav, sett: [s], id: "sett-" + (bokstav === "#" ? "tall" : bokstav) });
  }

  // Hoppelenkene. Med hundrevis av sett er lista flere skjermhøyder lang, og
  // den som leter etter Zendikar skal slippe å rulle forbi alt annet.
  //
  // Bare bokstavene som finnes er klikkbare. En rad med hele alfabetet der
  // halvparten ikke gjør noe, lover mer enn den holder.
  function hoppTil(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <>
      <h1 style={{ fontSize: 24, margin: "4px 0 2px" }}>{t("Alle sett")}</h1>
      <p className="dempet" style={{ marginTop: 0 }}>
        {sortert.length}{t(" sett. Velg ett for å se kortene vi har i det.")}</p>

      <nav className="b-bokstaver" aria-label={t("Hopp til bokstav")}>
        {grupper.map((g) => (
          <button key={g.id} onClick={() => hoppTil(g.id)}>{g.bokstav}</button>
        ))}
      </nav>

      {grupper.map((g) => (
        <section key={g.id} id={g.id} className="b-settgruppe">
          <h2>{g.bokstav}</h2>
          <div className="b-settliste">
            {g.sett.map((s) => (
              <button key={s.code} className="lenke" onClick={() => onVelg(s.code)}>
                {navnet(s)}
                <span className="dempet"> {String(s.code).toUpperCase()}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

// Gult merke, som hos Card Kingdom. Foil og vanlig er samme kort med samme
// bilde, og uten et tydelig merke er det lett å bestille feil.
//
// Foil-etched er en annen vare enn vanlig foil og koster noe annet, så den
// skal ikke stå med samme ord. Den kjenner vi igjen på variant = 'etched'.
//
// De andre — surge foil, galaxy foil, textured — ligger i Scryfalls
// promo_types, som ikke lagres hos oss. Skal de merkes, må kolonnen inn
// først; importen leser feltet allerede.
// I galleriet står merket på samme linje som samlernummeret, ikke på egen
// linje: en ekstra linje ville skjøvet tilstandene og prisen på foilkortene
// ned, så de ikke lenger står på linje med kortene ved siden av.
function FoilMerke({ variant, påLinja }) {
  const etched = variant === "etched";
  return (
    <span
      style={{
        display: "inline-block",
        ...(påLinja ? { marginLeft: 6, verticalAlign: "1px", lineHeight: 1.45 } : { marginTop: 5 }),
        background: etched ? "#d9c08a" : "#f5d020",
        color: "#3b2f05",
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.04em",
        padding: "1px 7px",
        borderRadius: 3,
      }}
    >
      {etched ? t("FOIL-ETCHED") : "FOIL"}
    </span>
  );
}

// To ikoner i stedet for ordene «Tekst» og «Detalj». Symbolene er kjente fra
// enhver nettbutikk, og de tar mindre plass enn teksten de erstatter.
function VisningsIkon({ aktiv, tittel, onClick, form }) {
  const tegning = {
    strek: (
      <>
        <rect x="1" y="2" width="14" height="2" rx="1" />
        <rect x="1" y="7" width="14" height="2" rx="1" />
        <rect x="1" y="12" width="14" height="2" rx="1" />
      </>
    ),
    detalj: (
      <>
        <rect x="1" y="2" width="5" height="12" rx="1" />
        <rect x="8" y="3" width="7" height="2" rx="1" />
        <rect x="8" y="7" width="7" height="2" rx="1" />
        <rect x="8" y="11" width="5" height="2" rx="1" />
      </>
    ),
    // Fire ruter. Ikonet skal ligne det det gir deg.
    rutenett: (
      <>
        <rect x="1" y="1" width="6" height="6" rx="1" />
        <rect x="9" y="1" width="6" height="6" rx="1" />
        <rect x="1" y="9" width="6" height="6" rx="1" />
        <rect x="9" y="9" width="6" height="6" rx="1" />
      </>
    ),
  }[form];

  return (
    <button
      title={t(tittel)}
      aria-label={t(tittel)}
      aria-pressed={aktiv}
      onClick={onClick}
      style={{
        border: "1px solid var(--strek)",
        background: aktiv ? "var(--aksent-svak)" : "var(--flate)",
        color: aktiv ? "var(--aksent)" : "var(--dempet)",
        borderRadius: 6,
        padding: "5px 8px",
        lineHeight: 0,
      }}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        {tegning}
      </svg>
    </button>
  );
}

// Felter som alltid er i bruk. De trenger ingen sammenslåing — en pil å
// klikke på gir bare et klikk uten gevinst.
function Fast({ navn, children }) {
  return (
    <div style={{ marginBottom: 10, borderBottom: "1px solid var(--strek)", paddingBottom: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{t(navn)}</div>
      {children}
    </div>
  );
}

// Grupper som kan slås sammen. Med haker i stedet for nedtrekk blir menyen
// lang, og da må den kunne ryddes bort.
// ─────────────────────────────────────────────────────────────────────────────
// MANASYMBOLER
// ─────────────────────────────────────────────────────────────────────────────
// Scryfall serverer symbolene som SVG på faste adresser. «{3}» blir 3.svg,
// «{W/U}» blir WU.svg. Symbolene er Wizards' eiendom, men de stilles til
// rådighet gjennom Scryfall og brukes av alle kortbutikker.
//
// Teksten splittes på klammene og settes sammen igjen med bilder der det var
// symboler. Ukjente koder får stå som de er — bedre en synlig «{Q}» enn et
// ødelagt bilde.
// Delingen må være global, men prøvingen må ikke: et globalt regexp husker
// posisjon mellom kall til test(), og da slår annenhver sjekk feil.
const SYMBOL_DEL = /(\{[^}]{1,10}\})/g;
const ER_SYMBOL = /^\{[^}]{1,10}\}$/;

function symbolFil(kode) {
  return kode
    .slice(1, -1)
    .replace(/\//g, "")
    .toUpperCase();
}

export function MedSymboler({ tekst, størrelse = 14 }) {
  if (!tekst) return null;
  const deler = String(tekst).split(SYMBOL_DEL);
  return (
    <>
      {deler.map((d, i) => {
        if (!ER_SYMBOL.test(d)) return d;
        const fil = symbolFil(d);
        if (!/^[A-Z0-9∞]{1,4}$/.test(fil)) return d;
        return (
          <img
            key={i}
            src={`https://svgs.scryfall.io/card-symbols/${fil}.svg`}
            alt={d}
            title={d}
            loading="lazy"
            style={{
              width: størrelse,
              height: størrelse,
              verticalAlign: "-2px",
              margin: "0 1px",
            }}
            // Finnes ikke symbolet, vis koden i stedet for et brutt bilde.
            onError={(e) => {
              e.currentTarget.replaceWith(document.createTextNode(d));
            }}
          />
        );
      })}
    </>
  );
}

function Gruppe({ navn, children, lukket }) {
  const [åpen, setÅpen] = useState(!lukket);
  return (
    <div style={{ marginBottom: 10, borderBottom: "1px solid var(--strek)", paddingBottom: 8 }}>
      <button
        onClick={() => setÅpen(!åpen)}
        aria-expanded={åpen}
        style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          width: "100%", border: "none", background: "none", padding: "2px 0",
          fontSize: 13, fontWeight: 600, color: "var(--blekk)", cursor: "pointer",
        }}
      >
        {t(navn)}
        <span className="dempet" style={{ fontSize: 11 }}>{åpen ? "\u25b2" : "\u25bc"}</span>
      </button>
      {åpen && <div style={{ marginTop: 6 }}>{children}</div>}
    </div>
  );
}

function Hake({ navn, av, onVeksle }) {
  return (
    <label
      style={{
        display: "flex", alignItems: "center", gap: 7,
        fontSize: 13.5, padding: "2px 0", cursor: "pointer",
        color: av ? "var(--blekk)" : "var(--dempet)",
      }}
    >
      <input type="checkbox" checked={av} onChange={onVeksle} />
      {navn}
    </label>
  );
}

// Tilstandene nedover, med lager og pris på samme linje. Tettere og lettere å
// skumme enn et rutenett, som er hele poenget med tekstvisning.
function Tekstrad({ kort, onÅpne, onSett }) {
  return (
    <div className="panel" style={{ marginBottom: 8 }}>
      <div className="krop" style={{ display: "flex", gap: 20, alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            <button className="lenke" onClick={onÅpne}>{kort.name}</button>
            {kort.variant && kort.variant !== "vanlig" && (
              <span className="merkelapp m-vent" style={{ marginLeft: 6 }}>{kort.variant}</span>
            )}
          </div>
          <div className="dempet" style={{ fontSize: 13 }}>
            <button className="lenke" onClick={onSett}>{kort.set_name}</button>
            {" · "}
            {kort.type_line || kort.rarity}
          </div>
          <div className="dempet" style={{ fontSize: 12 }}>
            #{kort.collector_number}
            {kort.mana_cost ? <> · <MedSymboler tekst={kort.mana_cost} størrelse={12} /></> : null}
          </div>
          {kort.valgt.finish === "foil" && <FoilMerke variant={kort.variant} />}
        </div>

        {/* Tilstand, pris, antall, og til slutt handlingen. Rekkefølgen er
            den man leser i: hva slags stand, hva koster det, har du noen,
            og kan jeg få det. */}
        <table style={{ width: 330, flex: "none" }}>
          <tbody>
            {kort.valgt.tilstander.map((ty) => (
              <tr key={ty.condition}>
                <td style={{ width: 38, padding: "3px 6px", fontWeight: 500 }}>{ty.condition}</td>
                <td
                  className={`h tall ${ty.lager > 0 ? "pris" : "utsolgt"}`}
                  style={{ width: 80, padding: "3px 6px" }}
                >
                  {kroner(ty.ore)}
                </td>
                <td className="h dempet" style={{ width: 62, padding: "3px 6px", fontSize: 13 }}>
                  {ty.lager > 0 ? `${ty.lager} stk.` : ""}
                </td>
                <td className="h" style={{ padding: "3px 6px" }}>
                  <LeggIKurven kort={kort} finish={kort.valgt.finish} tilstand={ty} liten stil={{ padding: "2px 10px" }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Bilde til venstre, kortopplysninger i midten, og en prisboks til høyre med
// tilstandene som faner — slik Card Kingdom gjør det. Trykker du på en fane,
// bytter både prisen og antallet over og under.
function Detaljrad({ kort, onÅpne, onSett }) {
  const første = kort.valgt.tilstander.find((ty) => ty.lager > 0) || kort.valgt.tilstander[0];
  const [valgt, setValgt] = useState(første.condition);
  const ty = kort.valgt.tilstander.find((x) => x.condition === valgt) || første;

  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <div className="krop" style={{ display: "flex", gap: 18, alignItems: "flex-start" }}>
        {kort.image_uri ? (
          <img
            src={kort.image_uri}
            alt={kort.name}
            loading="lazy"
            onClick={onÅpne}
            style={{ width: 130, borderRadius: 7, alignSelf: "flex-start", cursor: "pointer" }}
          />
        ) : (
          <div style={{ width: 130, aspectRatio: "5 / 7", background: "var(--papir)", borderRadius: 7 }} />
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 16 }}>
            <button className="lenke" onClick={onÅpne}>{kort.name}</button>
          </div>
          <div style={{ fontSize: 13 }}>
            <button className="lenke" onClick={onSett}>{kort.set_name}</button>
          </div>
          <div className="dempet" style={{ fontSize: 13 }}>
            #{kort.collector_number}
          </div>
          {kort.valgt.finish === "foil" && <FoilMerke variant={kort.variant} />}

          <div className="dempet" style={{ fontSize: 13, margin: "8px 0 0" }}>
            <MedSymboler tekst={kort.mana_cost} /> {kort.type_line}
            {kort.power ? ` · ${kort.power}/${kort.toughness}` : ""}
            {kort.loyalty ? ` · ${kort.loyalty}` : ""}
          </div>

          {kort.oracle_text && (
            <p style={{ whiteSpace: "pre-line", fontSize: 13.5, margin: "6px 0 0", maxWidth: "56ch", lineHeight: 1.6 }}>
              <MedSymboler tekst={kort.oracle_text} />
            </p>
          )}
        </div>

        <div className="b-prisboks">
          <div className="tall pris-stor" style={{ marginBottom: 6 }}>{kroner(ty.ore)}</div>

          <div className="cond-valg">
            {CONDITIONS.map((c) => {
              const x = kort.valgt.tilstander.find((y) => y.condition === c);
              if (!x) return null;
              const aktiv = valgt === c;
              return (
                <button
                  key={c}
                  onClick={() => setValgt(c)}
                  aria-pressed={aktiv}
                  className={x.lager ? undefined : "tom"}
                  title={x.lager ? t("{0} på lager", [x.lager]) : t("Utsolgt — prisen vises likevel")}
                >
                  {c}
                </button>
              );
            })}
          </div>

          <div className="dempet" style={{ fontSize: 13, margin: "7px 0 8px" }}>
            {ty.lager > 0 ? `${ty.lager} tilgjengelig` : t("Utsolgt")}
          </div>

          <LeggIKurven kort={kort} finish={kort.valgt.finish} tilstand={ty} stil={{ width: "100%" }} />
        </div>
      </div>
    </div>
  );
}

// Galleri: bildet først og alt annet under. Den tetteste måten å se mange
// kort på når det er bildet man kjenner dem igjen på — og det er det man
// gjør med Magic-kort.
//
// Tilstandsvelgeren er den samme som i detaljvisningen, og oppfører seg likt:
// trykker du på en fane, bytter prisen og antallet over og under.
function Galleriflis({ kort, onÅpne, onSett }) {
  const første = kort.valgt.tilstander.find((ty) => ty.lager > 0) || kort.valgt.tilstander[0];
  const [valgt, setValgt] = useState(første.condition);
  const ty = kort.valgt.tilstander.find((x) => x.condition === valgt) || første;

  return (
    <div className="panel b-gflis">
      <button className="b-gbilde" onClick={onÅpne} title={kort.name}>
        {kort.image_uri ? (
          <img src={kort.image_uri} alt={kort.name} loading="lazy" />
        ) : (
          <div className="b-gtomt" />
        )}
      </button>

      <div className="krop">
        <div className="b-gsett">
          <button className="lenke" onClick={onSett}>{kort.set_name}</button>
        </div>
        {/* Knapp og ikke lenke: kortsiden er en tilstand i dette panelet,
            ikke en adresse. En href hadde navigert ut av admin. Det endrer
            seg når butikken flyttes ut og sidene får egne adresser. */}
        <div className="b-gnavn">
          <button className="lenke" onClick={onÅpne}>{kort.name}</button>
        </div>
        <div className="dempet b-gnr">
          #{kort.collector_number}
          {kort.valgt.finish === "foil" && <FoilMerke variant={kort.variant} påLinja />}
        </div>

        <div className="cond-valg" style={{ marginTop: 8 }}>
          {CONDITIONS.map((c) => {
            const x = kort.valgt.tilstander.find((y) => y.condition === c);
            if (!x) return null;
            return (
              <button
                key={c}
                onClick={() => setValgt(c)}
                aria-pressed={valgt === c}
                className={x.lager ? undefined : "tom"}
                title={x.lager ? t("{0} på lager", [x.lager]) : t("Utsolgt — prisen vises likevel")}
              >
                {c}
              </button>
            );
          })}
        </div>

        <div className="tall pris b-gpris">{kroner(ty.ore)}</div>
        <div className="dempet b-gnr">
          {ty.lager > 0 ? `${ty.lager} tilgjengelig` : t("Utsolgt")}
        </div>

        <LeggIKurven kort={kort} finish={kort.valgt.finish} tilstand={ty} stil={{ width: "100%", marginTop: 8 }} />
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// KORTSIDE
// ─────────────────────────────────────────────────────────────────────────────
// Alt om ett trykk, og de andre utgavene av samme kort. «Samme kort» er
// Scryfalls oracle_id, ikke navnet — den holder også når navnet er skrevet
// ulikt mellom utgivelser.
function Kortside({ id, startFinish, onLukk, onÅpne, onSett, onFeil, onLoggInn }) {
  const [data, setData] = useState(null);
  const [finish, setFinish] = useState("nonfoil");
  const [valgt, setValgt] = useState(null);

  useEffect(() => {
    setData(null);
    kapi.kort(id)
      .then((d) => {
        setData(d);
        const første = d.kort.varianter.find((v) => v.finish === startFinish) || d.kort.varianter[0];
        setFinish(første?.finish || "nonfoil");
        setValgt(
          (første?.tilstander.find((ty) => ty.lager > 0) || første?.tilstander[0])?.condition || "NM"
        );
      })
      .catch(onFeil);
  }, [id]);

  if (!data) return <p className="dempet">{t("Henter…")}</p>;

  const k = data.kort;
  const variant = k.varianter.find((v) => v.finish === finish) || k.varianter[0];
  const ty = variant?.tilstander.find((x) => x.condition === valgt) || variant?.tilstander[0];
  const harBegge = k.varianter.length > 1;

  return (
    <>
      <button className="knapp liten" style={{ marginBottom: 14 }} onClick={onLukk}>{t("← Tilbake til lista")}</button>

      <h1 style={{ marginBottom: 4 }}>{k.name}</h1>
      <p className="dempet" style={{ marginTop: 0 }}>
        <button className="lenke" onClick={() => onSett(k.set_code)}>{k.set_name}</button>
      </p>

      <div className="panel">
        <div className="krop" style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
          {k.image_uri ? (
            <img className="b-kortbilde" src={k.image_uri} alt={k.name} style={{ width: 240, borderRadius: 11 }} />
          ) : (
            <div className="b-kortbilde" style={{ width: 240, aspectRatio: "5 / 7", background: "var(--papir)", borderRadius: 11 }} />
          )}

          <div className="b-kortinfo" style={{ flex: 1, minWidth: 0 }}>
            <Rad navn="Utgave">
              <button className="lenke" onClick={() => onSett(k.set_code)}>{k.set_name}</button>
            </Rad>
            <Rad navn="Type">{k.type_line || "\u2014"}</Rad>
            {k.mana_cost && <Rad navn="Kostnad"><MedSymboler tekst={k.mana_cost} /></Rad>}
            <Rad navn="Raritet">{k.rarity || "\u2014"}</Rad>
            <Rad navn="Collector #">{k.collector_number}</Rad>
            {(k.power || k.loyalty) && (
              <Rad navn={k.loyalty ? "Lojalitet" : "Styrke"}>
                {k.loyalty ? k.loyalty : `${k.power}/${k.toughness}`}
              </Rad>
            )}
            {k.artist && <Rad navn="Kunstner">{k.artist}</Rad>}
            {Number(k.reserved) === 1 && (
              <Rad navn="Merk">
                <span className="merkelapp m-velg">{t("På reservelisten")}</span>
              </Rad>
            )}

            {k.oracle_text && (
              <p style={{ whiteSpace: "pre-line", fontSize: 14, lineHeight: 1.65, margin: "16px 0 0", maxWidth: "58ch" }}>
                <MedSymboler tekst={k.oracle_text} />
              </p>
            )}
          </div>

          <div className="b-prisboks">
            {!variant ? (
              <p className="dempet">{t("Ikke til salgs — kortet har ingen pris.")}</p>
            ) : (
              <>
                <div className="tall pris-stor" style={{ marginBottom: 6 }}>{kroner(ty.ore)}</div>
                <div className="cond-valg">
                  {CONDITIONS.map((c) => {
                    const x = variant.tilstander.find((y) => y.condition === c);
                    if (!x) return null;
                    return (
                      <button
                        key={c}
                        onClick={() => setValgt(c)}
                        aria-pressed={valgt === c}
                        className={x.lager ? undefined : "tom"}
                        title={x.lager ? t("{0} på lager", [x.lager]) : t("Utsolgt — prisen vises likevel")}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
                <div className="dempet" style={{ fontSize: 13, margin: "7px 0 8px" }}>
                  {ty.lager > 0 ? `${ty.lager} tilgjengelig` : t("Utsolgt")}
                </div>
                <LeggIKurven kort={k} finish={variant.finish} tilstand={ty} stil={{ width: "100%" }} />
                {harBegge && (
                  <button
                    className="knapp"
                    style={{ width: "100%", marginTop: 8 }}
                    onClick={() => {
                      const ny = finish === "foil" ? "nonfoil" : "foil";
                      setFinish(ny);
                      const v = k.varianter.find((x) => x.finish === ny);
                      setValgt((v?.tilstander.find((x) => x.lager > 0) || v?.tilstander[0])?.condition);
                    }}
                  >
                    {finish === "foil" ? t("Bytt til vanlig") : t("Bytt til foil")}
                  </button>
                )}
              </>
            )}
            <Ønske kort={k} onLoggInn={onLoggInn} />
          </div>
        </div>
      </div>

      {data.andreUtgaver.length > 0 && (
        <>
          <h2 style={{ marginTop: 22 }}>{t("Andre utgaver (")}{data.andreUtgaver.length})</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            {data.andreUtgaver.map((u) => (
              <button
                key={u.id}
                onClick={() => onÅpne(u.id)}
                title={`${u.set_name} #${u.collector_number}`}
                style={{
                  width: 116, border: "1px solid var(--strek)", borderRadius: 9,
                  background: "var(--flate)", padding: 7, cursor: "pointer", textAlign: "center",
                }}
              >
                {u.image_uri ? (
                  <img src={u.image_uri} alt={u.set_name} loading="lazy" style={{ width: "100%", borderRadius: 5 }} />
                ) : (
                  <div style={{ width: "100%", aspectRatio: "5 / 7", background: "var(--papir)", borderRadius: 5 }} />
                )}
                <div className="dempet" style={{ fontSize: 11, marginTop: 5, lineHeight: 1.3 }}>
                  {u.set_name}
                </div>
                <div className="tall" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--brass)" }}>
                  {u.nm ? kroner(u.nm) : "\u2014"}
                </div>
                {u.påLager > 0 && (
                  <div className="dempet" style={{ fontSize: 11 }}>{u.påLager}{t(" på lager")}</div>
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FORSIDEN
// ─────────────────────────────────────────────────────────────────────────────
// Det kunden møter før lista: hva stedet er, et søkefelt, den andre halvparten
// av butikken, og noen kort å se på. Ingen filtre — de hører til når man
// allerede leter etter noe bestemt.
// Rutenettet fylles med så mange kort det er plass til i hele rader: sju per
// rad på en bred skjerm gir fjorten, fem gir ti. Ingen halvtom siste rad.
function FulleRader({ kort, rader, onÅpne }) {
  const ref = useRef(null);
  const [kolonner, setKolonner] = useState(6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mål = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      if (n) setKolonner(n);
    };
    mål();
    const ro = new ResizeObserver(mål);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const maks = Math.min(kort.length, kolonner * rader);
  const antall = Math.max(Math.min(kolonner, kort.length), Math.floor(maks / kolonner) * kolonner);
  return (
    <div className="b-rute" ref={ref}>
      {kort.slice(0, antall).map((k) => <Flis key={k.flisnøkkel || k.id} kort={k} onÅpne={() => onÅpne(k.id)} />)}
    </div>
  );
}

function Forside({ onButikk, onÅpne, onSett, onProdukt, produktantall, onFeil }) {
  const [kort, setKort] = useState(null);
  const [nyeste, setNyeste] = useState(null);
  // Toppbildet av neste sett. Undefined mens vi spør, null når det ikke er
  // noe — da står den vanlige teksten der i stedet.
  const [banner, setBannerRå] = useState(undefined);
  // Engelsk tekst når den finnes og butikken vises på engelsk; ellers den norske.
  const setBanner = (b) => setBannerRå(b && hentSpråk() === "en" && b.tekst_en ? { ...b, tekst: b.tekst_en } : b);

  useEffect(() => {
    kapi.toppbanner().then((r) => setBanner(r.banner)).catch(() => setBanner(null));
  }, []);

  // Raden med nyeste sett. Henter seg selv fra lageret, saa ingen trenger aa
  // huske aa bytte den naar et sett kommer inn.
  useEffect(() => {
    let avbrutt = false;
    kapi
      .nyesteSett()
      .then((d) => !avbrutt && setNyeste(d.sett))
      .catch(() => !avbrutt && setNyeste([]));
    return () => {
      avbrutt = true;
    };
  }, []);

  // De dyreste kortene på lager. Ingen egen rute: butikkruta sorterer
  // allerede, og baresalg gjør at den bare viser det du faktisk har.
  useEffect(() => {
    let avbrutt = false;
    // Én flis per utgave, i den rekkefølgen de kom inn. Serveren velger.
    kapi
      .nylig()
      .then((d) => !avbrutt && setKort(d.kort || []))
      .catch(() => !avbrutt && setKort([]));
    return () => {
      avbrutt = true;
    };
  }, []);

  return (
    <>
      {banner ? (
        <div
          className="b-banner"
          style={banner.bredde && banner.hoyde ? { aspectRatio: `${banner.bredde} / ${banner.hoyde}` } : undefined}
        >
          <img src={bildeUrl(banner.bilde_id)} alt="" />
          {/* Peker banneret på et sett, fører hele bildet dit — knappen er
              bare det tydeligste stedet å trykke. */}
          {banner.sett && (
            <button
              className="b-banner-flate"
              aria-label={banner.tekst || t("Se settet")}
              onClick={() => onSett(banner.sett)}
            />
          )}
          {banner.tekst && banner.plassering === "knapp" ? (
            <span
              className="b-banner-knapp"
              role={banner.sett ? undefined : "note"}
            >
              {banner.tekst}
            </span>
          ) : banner.tekst ? (
            <div className="b-banner-tekst">{banner.tekst}</div>
          ) : null}
        </div>
      ) : banner === null && (
      <div className="b-hero">
        <h1>{t("Magic-kort fra Korthaien")}</h1>
        <p>
          {/* Søkefeltet sto her før. Nå står det i toppen på hver eneste side,
              og to søkefelt over hverandre er ett for mye. */}{t("Enkeltkort fra eget lager, med tilstand og antall oppgitt for hvert kort. Søk i feltet øverst, eller bla gjennom butikken.")}</p>
      </div>
      )}

      {/* Sealed og komplette sett, oeverst og ved siden av hverandre. De
          staar foerst fordi de er det faerreste og dyreste du har — og de
          vises bare naar det finnes noe i dem. En seksjon som lenker til en
          tom side er verre enn ingen seksjon. */}
      {produktantall && PRODUKTTYPER.some((ty) => (produktantall[ty.id] || 0) > 0) && (
        <div className="b-seksjoner">
          {PRODUKTTYPER.filter((ty) => (produktantall[ty.id] || 0) > 0).map((ty) => (
            <button key={ty.id} className="b-seksjon" onClick={() => onProdukt(ty.id)}>
              <h2>{t(ty.navn)}</h2>
              <p>{t(ty.ingress)}</p>
              <span className="b-seksjontall">
                {produktantall[ty.id]} {produktantall[ty.id] === 1 ? "produkt" : "produkter"}{t(" på lager →")}</span>
            </button>
          ))}
        </div>
      )}

      <div className="b-band">
        <div>
          <h2>{t("Selg dine kort")}</h2>
          <p>{t("Søk opp kortene eller lim inn hele lista. Du ser prisen med én gang, og hvor mange jeg har plass til.")}</p>
        </div>
        <a href="https://kortsalg.korthaien.no">{t("Selg dine kort →")}</a>
      </div>

      {nyeste && nyeste.length > 0 && (
        <>
          <div className="b-rad">
            <h2>{t("Nye sett i butikken")}</h2>
          </div>
          {/* Bildet er det dyreste kortet vi har i settet — det er kortet
              folk kjenner settet igjen paa. Hele flisa er klikkbar til
              settet, ikke til kortet: det er settet raden handler om. */}
          <div className="b-settrad">
            {nyeste.map((s) => (
              <button key={s.code} className="b-settflis" onClick={() => onSett(s.code)}>
                {s.kunst_uri || s.image_uri ? (
                  <img
                    src={s.kunst_uri || s.image_uri}
                    alt=""
                    loading="lazy"
                    className={s.kunst_uri ? "kunst" : undefined}
                  />
                ) : (
                  <div className="b-settflis-tom" />
                )}
                <span className="navn">{s.name}</span>
                {/* Ulike kort, ikke eksemplarer: 259 betyr 259 forskjellige
                    utgaver på lager, ikke 259 i bunken. */}
                <span className="linje">{s.kort}{t(" ulike kort")}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Tom liste (eller treg server) skal ikke se ut som en tom butikk:
          da vises ikke raden i det hele tatt. */}
      {kort !== null && kort.length > 0 && (
        <>
          <div className="b-rad">
            <h2>{t("Nylig inn i butikken")}</h2>
            <button className="knapp liten hoyre" onClick={onButikk}>{t("Hele butikken")}</button>
          </div>
          <FulleRader kort={kort} rader={2} onÅpne={onÅpne} />
        </>
      )}

      <div className="b-info">
        <div>
          <h3>{t("Tilstand oppgitt per kort")}</h3>
          <p>{t("Hver tilstand har sin egen pris og sitt eget antall. Du ser hva som faktisk ligger i hylla.")}</p>
        </div>
        <div>
          <h3>{t("Butikkreditt")}</h3>
          <p>{t("Selger du kort til meg, blir oppgjøret kreditt du kan handle for her. Den utløper ikke.")}</p>
        </div>
        <div>
          <h3>{t("Frakt fra 55 kr")}</h3>
          <p>{t("Brev, liten eller stor norgespakke. Du velger selv hva som er verdt å forsikre.")}</p>
        </div>
      </div>
    </>
  );
}

// Ett kort i rutenettet på forsiden. Prisen er den billigste du faktisk har
// på lager.
//
// «Fra» står bare når det finnes flere priser å velge mellom — har du både NM
// og EX til ulik pris, er den billigste et utgangspunkt og ikke prisen. Har du
// bare én, er det prisen, og da er «fra» et forbehold mot ingenting.
function Flis({ kort, onÅpne }) {
  const priser = (kort.varianter || [])
    .flatMap((v) => v.tilstander || [])
    .filter((ty) => ty.lager > 0 && ty.ore !== null && ty.ore !== undefined)
    .map((ty) => ty.ore);
  const fra = priser.length ? Math.min(...priser) : null;
  const flerePriser = new Set(priser).size > 1;
  const antall = (kort.varianter || []).reduce((n, v) => n + (v.påLager || 0), 0);
  const foil = (kort.varianter || []).some((v) => v.finish === "foil" && v.påLager > 0);

  return (
    <button className="b-flis" onClick={onÅpne}>
      {kort.image_uri ? (
        // Bildet lastes først når det nærmer seg skjermen.
        <img src={kort.image_uri} alt={kort.name} loading="lazy" />
      ) : (
        <div style={{ width: "100%", aspectRatio: "488 / 680", background: "var(--papir)", borderRadius: 8 }} />
      )}
      <span className="navn">{kort.name}</span>
      <span className="linje">
        {kort.set_name} · {kort.collector_number}
        {kort.variant && kort.variant !== "vanlig" ? " · " + kort.variant : ""}
        {foil ? t(" · foil") : ""}
      </span>
      <span className="pris tall">
        {fra === null ? t("Utsolgt") : (flerePriser ? "fra " : "") + kroner(fra)}
      </span>
      <span className="linje">{antall}{t(" på lager")}</span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PRODUKTLISTE
// ─────────────────────────────────────────────────────────────────────────────
// Sealed og komplette sett har ingen tilstand aa velge mellom og ingen
// varianter aa bla i. Derfor ingen kortside og ingen fanerad — bare navn,
// bilde, pris og hvor mange du har. Et skjermbilde som later som om det er
// mer komplisert enn det er, er et skjermbilde i veien.
function Produktliste({ type, setKode, skjulTittel, onFeil }) {
  const [produkter, setProdukter] = useState(null);
  const valgt = PRODUKTTYPER.find((ty) => ty.id === type);

  useEffect(() => {
    let avbrutt = false;
    setProdukter(null);
    kapi
      .produkter({ type, sett: setKode || "", bareLager: 1 })
      .then((r) => !avbrutt && setProdukter(r.produkter || []))
      .catch((e) => {
        if (avbrutt) return;
        onFeil(e);
        setProdukter([]);
      });
    return () => {
      avbrutt = true;
    };
  }, [type, setKode]);

  return (
    <>
      {!skjulTittel && (
        <>
          <div className="b-rad">
            <h2>{t(valgt?.navn) || t("Produkter")}</h2>
          </div>
          {valgt?.ingress && <p className="dempet" style={{ marginTop: -6 }}>{t(valgt.ingress)}</p>}
        </>
      )}

      {produkter === null && <p className="dempet">{t("Henter…")}</p>}
      {produkter !== null && produkter.length === 0 && (
        <div className="tom">{t("Ingenting på lager her akkurat nå.")}</div>
      )}
      {produkter !== null && produkter.length > 0 && (
        <div className="b-rute">
          {produkter.map((p) => <Produktflis key={p.id} produkt={p} />)}
        </div>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// OM SETTET
// ─────────────────────────────────────────────────────────────────────────────
// Card Kingdom har en redaksjonell tekst her. Den maa noen skrive, og den
// blir staaende uendret naar lageret endrer seg. Disse tallene er sanne hver
// gang noen aapner sida, og ingen maa huske aa oppdatere dem.
function OmSettet({ info }) {
  if (!info) return <p className="dempet">{t("Henter…")}</p>;
  const ikon = info.ikon || `https://svgs.scryfall.io/sets/${info.code}.svg`;
  const rader = [
    ["Sett", info.navn + (info.offisielt_navn !== info.navn ? ` (${info.offisielt_navn})` : "")],
    ["Settkode", info.code.toUpperCase()],
    ["Utgitt", info.utgitt ? nordato(info.utgitt) : "—"],
    ["Type", SETTYPER[info.set_type] || (info.set_type ? info.set_type.replace(/_/g, " ") : "—")],
    ["Antall kort", info.kort_i_settet
      ? `${info.kort_i_settet}${info.kort_med_varianter > info.kort_i_settet ? t(" ({0} med varianter)", [info.kort_med_varianter]) : ""}`
      : "—"],
    ["Lovlig i", info.formater?.length ? info.formater.join(", ") : "—"],
    ["Foils", info.foil === "begge" ? t("Ja") : info.foil === "bare_foil" ? t("Bare foil") : t("Nei")],
  ];
  return (
    <div className="panel">
      <div className="krop">
        <div className="rad-flex" style={{ gap: 14, marginBottom: 14 }}>
          <img src={ikon} alt="" style={{ width: 44, height: 44, objectFit: "contain" }}
            onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <h2 style={{ margin: 0, fontSize: 22 }}>{info.navn}</h2>
        </div>
        <table className="b-omtabell">
          <tbody>
            {rader.map(([k, v]) => (
              <tr key={k}><th>{t(k)}</th><td>{v}</td></tr>
            ))}
            <tr>
              <th>{t("Korthaien har")}</th>
              <td>
                {info.ulike_på_lager} {info.kort_med_varianter || info.kort_i_settet ? t("av {0} ", [info.kort_med_varianter || info.kort_i_settet]) : ""}{t("kort på lager")}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Scryfalls settyper. Engelske ord, som rariteten — det er det spillerne bruker.
const SETTYPER = {
  core: "Core set", expansion: "Expansion", masters: "Masters", draft_innovation: "Draft innovation",
  commander: "Commander", alchemy: "Alchemy", masterpiece: "Masterpiece", arsenal: "Arsenal",
  from_the_vault: "From the Vault", spellbook: "Spellbook", premium_deck: "Premium deck",
  duel_deck: "Duel deck", starter: "Starter", box: "Box set", promo: "Promo", token: "Token",
  memorabilia: "Memorabilia", funny: "Un-set", planechase: "Planechase", archenemy: "Archenemy",
  vanguard: "Vanguard", treasure_chest: "Treasure chest", minigame: "Minigame",
};

function Omtall({ tall, tekst }) {
  return (
    <div className="b-omtall">
      <b>{tall}</b>
      <span>{tekst}</span>
    </div>
  );
}

// Rariteten på engelsk, slik spillerne sier den.
const RARITETSNAVN = {
  common: "Common", uncommon: "Uncommon", rare: "Rare",
  mythic: "Mythic", special: "Special", bonus: "Bonus",
};

// Ikke toLocaleString: den gir ulik tekst i ulike nettlesere, og dette skal
// se likt ut uansett hvem som ser paa.
const MÅNEDER = ["januar", "februar", "mars", "april", "mai", "juni", "juli",
  "august", "september", "oktober", "november", "desember"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
function nordato(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  if (hentSpråk() === "en") return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return `${d.getDate()}. ${MÅNEDER[d.getMonth()]} ${d.getFullYear()}`;
}

function Produktflis({ produkt: p }) {
  return (
    <div className="b-flis b-flis-stille">
      {p.bilde_url ? (
        <img className="produktbilde" src={p.bilde_url} alt={p.navn} loading="lazy" />
      ) : p.type === "komplettsett" && p.set_code ? (
        <SettStabel setCode={p.set_code} setNavn={p.set_navn} antall={p.set_antall} foil={p.foil} />
      ) : (
        <div
          className="b-flis-tomt"
          style={{ width: "100%", aspectRatio: "488 / 680", borderRadius: 8 }}
        />
      )}
      <span className="navn">{p.navn}</span>
      {p.beskrivelse && <span className="linje">{p.beskrivelse}</span>}
      {/* Én pris. En forseglet boks har ingen tilstand aa velge mellom, saa
          det staar ingen «fra» her — det ville vaert et forbehold mot
          ingenting. */}
      <span className="pris tall">{kroner(p.pris_ore)}</span>
      <span className="linje">{p.antall}{t(" på lager")}</span>
      <div style={{ marginTop: 6 }}><LeggProduktIKurven produkt={p} /></div>
    </div>
  );
}

function Rad({ navn, children }) {
  return (
    <div style={{ display: "flex", gap: 12, fontSize: 14, padding: "3px 0" }}>
      <span className="dempet" style={{ width: 96, flex: "none" }}>{t(navn)}</span>
      <span>{children}</span>
    </div>
  );
}
