import { useState, useEffect } from "react";
import { api, kunde, UtloggetFeil } from "./api.js";
import Ordrer from "./views/Ordrer.jsx";
import Salgsordrer from "./views/Salgsordrer.jsx";
import Sett from "./views/Sett.jsx";
import Kort from "./views/Kort.jsx";
import Hurtig from "./views/Hurtig.jsx";
import Produkter from "./views/Produkter.jsx";
import Lagerrapport from "./views/Lagerrapport.jsx";
import Kupp from "./views/Kupp.jsx";
import Innstillinger from "./views/Innstillinger.jsx";

const SIDER = [
  { id: "salgsordrer", navn: "Salgsordrer" },
  { id: "ordrer", navn: "Kjøpsordrer" },
  { id: "sett", navn: "Kjøpsliste" },
  // Enkeltkort byttet plass med Hurtigredigering. Enkeltkort-siden handler om
  // innkjøp — hva du tar imot, hvor mange du vil ha, hva du betaler — og den
  // naas der den hoerer hjemme: fra Sett. Lageret er en annen jobb, og gjoeres
  // ofte nok til aa fortjene sin egen inngang.
  { id: "hurtig", navn: "Hurtigredigering" },
  // Sealed og komplette sett. Egen inngang fordi de legges inn for haand og
  // ikke av importen — og fordi de ikke er kort, og ikke skal se ut som det.
  { id: "produkter", navn: "Produkter" },
  { id: "lagerrapport", navn: "Lagerrapport" },
  { id: "kupp", navn: "Kupp" },
  // Het Innstillinger. Admin sier bedre hva det er: ett sted for alt du
  // styrer selv. Fanene gjoer at det kan vokse uten aa bli en lang liste.
  { id: "innstillinger", navn: "Admin" },
];

// Hvor du står, ligger i adressen (#ordrer, #innstillinger/frakt, #kort/MH3),
// så F5 og Tilbake-knappen holder deg på samme side.
function lesAdresse() {
  let [side, ekstra] = decodeURIComponent(window.location.hash.slice(1)).split("/");
  const fane = ADMINFANER.some((f) => f.id === ekstra) ? ekstra : "innkjop";
  if (side === "kort" && !ekstra) side = "sett";
  if (side !== "kort" && !SIDER.some((s) => s.id === side)) side = "salgsordrer";
  return { side, fane, sett: side === "kort" ? ekstra : null };
}

function adresseFor(side, fane, sett) {
  if (side === "innstillinger") return `#innstillinger/${fane}`;
  if (side === "kort" && sett) return `#kort/${encodeURIComponent(sett)}`;
  return `#${side}`;
}

export default function App() {
  const start = lesAdresse();
  const [innlogget, setInnlogget] = useState(null);
  const [side, setSide] = useState(start.side);
  const [antallSalg, setAntallSalg] = useState(null);
  const [valgtSett, setValgtSett] = useState(start.sett);
  const [feil, setFeil] = useState("");
  const [melding, setMelding] = useState("");
  const [antallOrdrer, setAntallOrdrer] = useState(null);
  const [adminfane, setAdminfane] = useState(start.fane);

  // Ny side gir en ny rad i historikken; første gang rettes bare adressen.
  useEffect(() => {
    const ny = adresseFor(side, adminfane, valgtSett);
    if (window.location.hash === ny) return;
    const metode = window.location.hash ? "pushState" : "replaceState";
    window.history[metode](null, "", window.location.pathname + window.location.search + ny);
  }, [side, adminfane, valgtSett]);

  useEffect(() => {
    const vedPop = () => {
      const a = lesAdresse();
      setSide(a.side);
      setAdminfane(a.fane);
      if (a.sett) setValgtSett(a.sett);
    };
    window.addEventListener("popstate", vedPop);
    return () => window.removeEventListener("popstate", vedPop);
  }, []);
  // Admin bruker butikkens tema. Byttes det under Utseende, sier den fra med
  // en hendelse, så admin skifter med en gang.
  const [tema, setTema] = useState(null);

  useEffect(() => {
    api.meg().then(() => setInnlogget(true)).catch(() => setInnlogget(false));
  }, []);

  useEffect(() => {
    if (!innlogget) return;
    kunde.foretak().then((s) => setTema(s.tema || "dagens")).catch(() => setTema("dagens"));
    const bytt = (e) => setTema(e.detail || "dagens");
    window.addEventListener("korthaien-tema", bytt);
    return () => window.removeEventListener("korthaien-tema", bytt);
  }, [innlogget]);

  function håndterFeil(e) {
    if (e instanceof UtloggetFeil) {
      setInnlogget(false);
      return;
    }
    setFeil(e.message);
    setTimeout(() => setFeil(""), 6000);
  }

  function visMelding(t) {
    setMelding(t);
    setTimeout(() => setMelding(""), 4000);
  }

  if (innlogget === null) return null;
  if (!innlogget) return <Innlogging onInn={() => setInnlogget(true)} />;

  return (
    <div className="skall" data-tema={tema || "dagens"}>
      <aside className="rail">
        <div className="merke">
          <b>Korthaien</b>
          <span>Dashboard</span>
        </div>
        <nav>
          {SIDER.map((s) => (
            <button
              key={s.id}
              aria-current={side === s.id}
              onClick={() => setSide(s.id)}
            >
              {s.navn}
              {s.id === "salgsordrer" && antallSalg > 0 && <span className="antall">{antallSalg}</span>}
              {s.id === "ordrer" && antallOrdrer > 0 && <span className="antall">{antallOrdrer}</span>}
            </button>
          ))}
        </nav>
        <div className="bunn">
          <button
            className="knapp liten"
            onClick={async () => {
              await api.loggUt().catch(() => {});
              setInnlogget(false);
            }}
          >
            Logg ut
          </button>
        </div>
      </aside>

      <main className="hoved">
        <h1 className="tittel">
          {/* Enkeltkort står ikke i menyen (den nås fra Kjøpsliste), og
              har derfor ingen rad i SIDER. */}
          {SIDER.find((s) => s.id === side)?.navn || (side === "kort" ? "Enkeltkort" : "")}
        </h1>
        <p className="undertittel">{FORKLARING[side]}</p>

        {feil && <div className="varsel feil">{feil}</div>}
        {melding && <div className="varsel ok">{melding}</div>}

        {side === "salgsordrer" && <Salgsordrer onFeil={håndterFeil} onMelding={visMelding} onAntall={setAntallSalg} />}
        {side === "ordrer" && <Ordrer onFeil={håndterFeil} onAntall={setAntallOrdrer} />}
        {side === "sett" && (
          <Sett
            onFeil={håndterFeil}
            onVelgSett={(kode) => {
              setValgtSett(kode);
              setSide("kort");
            }}
          />
        )}
        {side === "hurtig" && <Hurtig onFeil={håndterFeil} />}
        {side === "produkter" && <Produkter onFeil={håndterFeil} onMelding={visMelding} />}
        {/* Naas fra Sett, ikke fra menyen. */}
        {side === "kort" && (
          <Kort
            sett={valgtSett}
            onFeil={håndterFeil}
            onByttSett={() => setSide("sett")}
          />
        )}
        {side === "lagerrapport" && <Lagerrapport onFeil={håndterFeil} />}
        {side === "kupp" && <Kupp onFeil={håndterFeil} />}
        {side === "innstillinger" && (
          <>
            {/* Fanene bor her og ikke inne i Innstillinger, saa de staar
                paa samme sted uansett hvilken fane som er valgt. */}
            <div className="faner" role="tablist" style={{ marginBottom: 18 }}>
              {ADMINFANER.map((f) => (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={adminfane === f.id}
                  onClick={() => setAdminfane(f.id)}
                >
                  {f.navn}
                </button>
              ))}
            </div>
            <Innstillinger fane={adminfane} onFeil={håndterFeil} onMelding={visMelding} />
          </>
        )}
      </main>
    </div>
  );
}

// Fanene i Admin. Innkjoep, Utsalg og Innlogging er det siden alltid har
// handlet om - den sa det bare ikke. Frakt og Kreditt er nye, og det som
// kommer senere faar sin egen fane i stedet for aa bli nok en bolk nedover.
const ADMINFANER = [
  { id: "innkjop", navn: "Innkjøp" },
  { id: "utsalg", navn: "Utsalg" },
  { id: "frakt", navn: "Frakt" },
  { id: "kunder", navn: "Kunder" },
  { id: "rabattkoder", navn: "Rabattkoder" },
  { id: "rapporter", navn: "Rapporter" },
  { id: "utseende", navn: "Utseende" },
  { id: "innlogging", navn: "Innlogging" },
  // Stengt butikk (landingssiden) og krav om konto.
  { id: "tilgang", navn: "Tilgang" },
];

const FORKLARING = {
  salgsordrer:
    "Ordrer fra butikken. Kortene står i samme rekkefølge som i kjøpsordrene — sett, raritet, navn — så du kan plukke i én runde.",
  lagerrapport:
    "Hva du har på lager, og hva det er verdt til utsalgspris. Trykk på et sett for å se rariteter.",
  ordrer:
    "Kortene ligger i samme rekkefølge som kunden ble bedt om å sortere bunken, så du kan gå gjennom stabelen og lista i takt.",
  sett: "Kjøpslista: settene du kjøper fra. Bestem hvor mange du vil ha og hvilke tilstander du tar imot.",
  kort: "Overstyr enkeltkort. Tomt felt betyr at kortet følger settregelen.",
  produkter:
    "Sealed og komplette sett — det du selger som ikke er et enkeltkort. Én pris per produkt, og de dukker opp i butikken så snart antallet er over null.",
  innstillinger: "Alt du styrer selv. Velg en fane.",
};

function Innlogging({ onInn }) {
  const [passord, setPassord] = useState("");
  const [kode, setKode] = useState("");
  // Vi spør ikke om koden før serveren sier at den trengs. De fleste vet ikke
  // om totrinns er slått på, og et tomt kodefelt på første skjerm ser ut som
  // noe man har glemt.
  const [trengerKode, setTrengerKode] = useState(false);
  const [feil, setFeil] = useState("");
  const [venter, setVenter] = useState(false);

  async function send(e) {
    e.preventDefault();
    setVenter(true);
    setFeil("");
    try {
      await api.loggInn(passord, trengerKode ? kode : undefined);
      onInn();
    } catch (err) {
      if (err.data?.trengerKode) {
        setTrengerKode(true);
        // Passordet beholdes, ellers må du skrive det på nytt for hver kode.
        setFeil(kode ? err.message : "");
        setKode("");
      } else {
        setFeil(err.message);
        setPassord("");
        setKode("");
        setTrengerKode(false);
      }
    } finally {
      setVenter(false);
    }
  }

  return (
    <div className="login">
      <form onSubmit={send}>
        <h1>Korthaien</h1>
        <p>Logg inn for å se ordrer og innkjøpsregler.</p>
        <input
          type="password"
          value={passord}
          onChange={(e) => setPassord(e.target.value)}
          placeholder="Passord"
          autoFocus={!trengerKode}
          autoComplete="current-password"
          readOnly={trengerKode}
        />
        {trengerKode && (
          <>
            <input
              type="text"
              inputMode="numeric"
              value={kode}
              onChange={(e) => setKode(e.target.value.replace(/[^\dA-Za-z-]/g, ""))}
              placeholder="Engangskode"
              autoFocus
              // Gjør at iPhone tilbyr koden fra Nøkkelring rett over tastaturet.
              autoComplete="one-time-code"
              style={{ letterSpacing: "0.18em", textAlign: "center" }}
            />
            <p className="dempet" style={{ fontSize: 13, margin: "0 0 12px" }}>
              Sekssifret kode fra telefonen. Har du ikke tilgang til den, kan du
              bruke en av reservekodene dine.
            </p>
          </>
        )}
        {feil && <div className="varsel feil" style={{ marginBottom: 12 }}>{feil}</div>}
        <button className="knapp primar" disabled={venter || !passord || (trengerKode && !kode)}>
          {venter ? "Logger inn…" : trengerKode ? "Bekreft" : "Logg inn"}
        </button>
      </form>
    </div>
  );
}
