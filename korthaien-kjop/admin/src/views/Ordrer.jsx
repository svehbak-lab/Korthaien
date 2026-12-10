import { useState, useEffect, useRef } from "react";
import { api, kroner, dato, dagerTil, CONDITIONS, CONDITION_NAVN } from "../api.js";
import Statistikk from "./Statistikk.jsx";

const STATUS = {
  pending: { navn: "Venter i posten", klasse: "m-vent" },
  received: { navn: "Mottatt", klasse: "m-mottatt" },
  stocked: { navn: "Lagerført", klasse: "m-lager" },
  cancelled: { navn: "Kansellert", klasse: "m-av" },
  expired: { navn: "Utløpt", klasse: "m-av" },
};

export default function Ordrer({ onFeil, onAntall }) {
  const [arkiv, setArkiv] = useState(false);
  const [ordrer, setOrdrer] = useState([]);
  const [åpen, setÅpen] = useState(null);
  const [laster, setLaster] = useState(true);

  // Etter en endring på en linje hentes ordrene på nytt i bakgrunnen, uten
  // «Henter»-teksten. Den byttet ut hele lista et øyeblikk, siden krympet,
  // og nettleseren hoppet til toppen — midt i kontrollen av en ordre.
  async function last(stille = false) {
    if (!stille) setLaster(true);
    try {
      const d = await api.ordrer(arkiv);
      setOrdrer(d);
      if (!arkiv) onAntall(d.length);
    } catch (e) {
      onFeil(e);
    } finally {
      setLaster(false);
    }
  }

  useEffect(() => {
    last();
  }, [arkiv]);

  if (laster) return <p className="dempet">Henter ordrer…</p>;

  return (
    <>
      <Statistikk onFeil={onFeil} />

      <div className="rad-flex" style={{ marginBottom: 14 }}>
        <button className={`knapp ${!arkiv ? "primar" : ""}`} onClick={() => setArkiv(false)}>
          Aktive
        </button>
        <button className={`knapp ${arkiv ? "primar" : ""}`} onClick={() => setArkiv(true)}>
          Ferdige
        </button>
        <button className="knapp" onClick={() => last(true)}>Oppdater</button>
      </div>

      {!ordrer.length && (
        <div className="panel">
          <div className="tom">
            <b>{arkiv ? "Ingen ferdige ordrer" : "Ingen ordrer venter"}</b>
            {arkiv ? "Ordrer havner her når de er gjort opp." : "Nye salg dukker opp her med én gang de sendes inn."}
          </div>
        </div>
      )}

      {ordrer.map((o) => (
        <Ordre
          key={o.id}
          ordre={o}
          åpen={åpen === o.id}
          onVeksle={() => setÅpen(åpen === o.id ? null : o.id)}
          onLukk={() => setÅpen(null)}
          onEndret={() => last(true)}
          onFeil={onFeil}
        />
      ))}
    </>
  );
}

function Ordre({ ordre, åpen, onVeksle, onLukk, onEndret, onFeil }) {
  const panel = useRef(null);
  // Når ordren er gjort opp, er jobben med den ferdig: lukk den og vis
  // overskriften, så neste ordre ligger rett under — uten å bla opp.
  function ferdig() {
    onLukk();
    requestAnimationFrame(() => {
      const el = panel.current;
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }
  const s = STATUS[ordre.status] || STATUS.pending;
  const dager = dagerTil(ordre.expires_at);
  const antallKort = ordre.linjer.reduce((n, l) => n + l.qty, 0);

  // Kunden varsles som standard. Hakes den av, gjøres endringen stille — for
  // rettinger hen ikke trenger å vite om.
  const [varsle, setVarsle] = useState(true);
  const [jobber, setJobber] = useState(false);

  async function sett(status) {
    setJobber(true);
    try {
      await api.endreOrdre(ordre.id, { status, varsle });
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  return (
    <div className="panel" ref={panel} style={{ scrollMarginTop: 12 }}>
      <header>
        <button className="knapp liten" onClick={onVeksle} aria-expanded={åpen}>
          {åpen ? "Skjul" : "Åpne"}
        </button>
        <span className="kode">{ordre.order_no}</span>
        <strong>{ordre.customer_name}</strong>
        <span className={`merkelapp ${s.klasse}`}>{s.navn}</span>
        <span className="dempet">
          {antallKort} kort · {ordre.linjer.length} linjer · {dato(ordre.created_at)}
        </span>
        {ordre.status === "pending" && dager !== null && (
          <span className="dempet" title="Reservasjonen frigjøres når fristen går ut">
            {dager > 0 ? `${dager} dager igjen` : "Fristen har gått ut"}
          </span>
        )}
        {!ordre.discount_code && ordre.credit_sent_at && (
          <span className="merkelapp m-ok" title="Gjort opp som kreditt">Kreditt</span>
        )}
        {ordre.discount_code && (
          <span className="merkelapp m-ok" title="Rabattkode lagt inn">{ordre.discount_code}</span>
        )}
        {/* Kreditten kunden får, og under: hva kortene er verdt til dine
            salgspriser. Forskjellen er det ordren er verdt for butikken. */}
        <span style={{ marginLeft: "auto", textAlign: "right", lineHeight: 1.2 }}>
          <span className="sum" title="Det kunden får">{kroner(ordre.total_ore)}</span>
          {ordre.salgsverdi_ore !== null && ordre.salgsverdi_ore !== undefined && (
            <span className="dempet" style={{ display: "block", fontSize: 11.5 }} title="Hva kortene er verdt til dine salgspriser">
              salgsverdi {kroner(ordre.salgsverdi_ore)}
            </span>
          )}
        </span>
        {/* Rett i oversikten, så du slipper å åpne ordren og bla til bunnen
            når en pakke kommer. Samme handling som «Merk mottatt» nederst,
            og kunden varsles på samme måte. */}
        {ordre.status === "pending" && (
          <button
            className="knapp primar liten"
            disabled={jobber}
            onClick={() => sett("received")}
            title={varsle ? "Merk som mottatt og varsle kunden" : "Merk som mottatt uten å varsle kunden"}
          >
            {jobber ? "…" : "Mottatt"}
          </button>
        )}
      </header>

      {åpen && (
        <div className="krop">
          <div className="rad-flex" style={{ marginBottom: 14 }}>
            <a href={`mailto:${ordre.email}`}>{ordre.email}</a>
            {ordre.phone && <span className="dempet">{ordre.phone}</span>}

          </div>

          {ordre.note && (
            <div className="varsel info" style={{ marginBottom: 14 }}>
              <b>Melding fra {ordre.customer_name}</b>
              <div style={{ whiteSpace: "pre-line", marginTop: 4 }}>{ordre.note}</div>
            </div>
          )}

          <Linjer ordre={ordre} linjer={ordre.linjer} onEndret={onEndret} onFeil={onFeil} />

          {["received", "pending"].includes(ordre.status) && (
            <NyLinje ordre={ordre} onEndret={onEndret} onFeil={onFeil} />
          )}

          <Logg ordre={ordre} />

          {["received", "stocked"].includes(ordre.status) && (
            <Oppgjør ordre={ordre} onEndret={onEndret} onFerdig={ferdig} onFeil={onFeil} />
          )}

          <div className="spred" style={{ marginTop: 16 }}>
            <span className="dempet">
              {ordre.status === "pending"
                ? "Kortene er ikke kommet ennå."
                : ordre.kvote_frigitt_at
                ? `Lagt inn i beholdningen ${dato(ordre.kvote_frigitt_at)}.`
                : "Kortene er ikke lagt inn i beholdningen ennå. Kvoten holdes til de er."}
            </span>
            <div className="rad-flex">
              {/* Gjelder bare «Merk mottatt» og «Kanseller» — det er de to som
                  sender e-post. Å legge kortene i beholdningen varsler aldri. */}
              {ordre.status === "pending" && (
                <label className="dempet" style={{ display: "flex", alignItems: "center", gap: 6, marginRight: 4 }}>
                  <input type="checkbox" checked={varsle} onChange={(e) => setVarsle(e.target.checked)} />
                  Varsle kunden
                </label>
              )}
              {ordre.status === "pending" && (
                <>
                  <button className="knapp fare" onClick={() => sett("cancelled")}>Kanseller</button>
                  <button className="knapp primar" disabled={jobber} onClick={() => sett("received")}>Merk mottatt</button>
                </>
              )}
              {ordre.status === "received" && (
                <button className="knapp" onClick={() => sett("pending")}>Angre mottak</button>
              )}
              {/* Midlertidig, til vår egen varebeholdning overtar. Da vet
                  systemet selv når kortene er på plass, og innleggingen kan
                  frigi kvoten uten at noen må si fra. */}
              {["received", "stocked"].includes(ordre.status) && !ordre.kvote_frigitt_at && (
                <Frigi ordre={ordre} onEndret={onEndret} onFeil={onFeil} />
              )}
              {["stocked", "cancelled", "expired"].includes(ordre.status) && (
                <button className="knapp" onClick={() => sett("pending")}>Åpne på nytt</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LEGG INN I BEHOLDNINGEN
// ─────────────────────────────────────────────────────────────────────────────
// Én handling, to virkninger, fordi det er samme hendelse: kortene settes i
// hylla. De føres inn i varebeholdningen med antallet og tilstanden du satte
// ved kontroll, og kvoten slippes — for fra nå teller beholdningen dem, og
// ellers ville de telt to ganger.
//
// Dette lå før i oppgjøret. Men oppgjøret er pengene til kunden, og hylla er
// noe annet: den kan vente en dag eller fire måneder. Bandt vi dem sammen,
// måtte beholdningen alltid vært à jour i samme øyeblikk som kunden fikk
// betalt — og den er den aldri.
function Frigi({ ordre, onEndret, onFeil }) {
  const [jobber, setJobber] = useState(false);
  // Før overgangen viser butikken Mystore-beholdningen. Da må kortene legges
  // inn i Mystore som før; knappen her slipper bare kvoten.
  const [fraMystore, setFraMystore] = useState(false);
  useEffect(() => {
    api.overgang().then((s) => setFraMystore(s.lagerkilde !== "bok")).catch(() => {});
  }, []);

  const skjeve = (ordre.linjer || []).filter(lagerSkjev);

  async function frigi() {
    if (
      !confirm(
        `Legge kortene fra ${ordre.order_no} inn i beholdningen?\n\n` +
          (fraMystore
            ? "Butikken viser fortsatt beholdningen i Mystore fram til overgangen. Legg kortene inn i Mystore som før — " +
              "denne knappen slipper bare kvoten, og kortene vises i butikken etter neste lagersynk."
            : "Kortene føres inn med antallet og tilstanden du satte ved kontroll, " +
              "og kvoten slippes samtidig. Gjør det når kortene faktisk står i hylla.")
      )
    )
      return;
    setJobber(true);
    try {
      await api.frigiKvote(ordre.id);
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  return (
    <>
      <button className="knapp primar" disabled={jobber || skjeve.length > 0} onClick={frigi}
        title={skjeve.length ? "Fordelingen på tilstander må stemme med mottatt antall" : undefined}>
        {jobber ? "Legger inn…" : "Legg inn i beholdningen"}
      </button>
      {skjeve.length > 0 && (
        <span style={{ fontSize: 12, marginLeft: 8, color: "var(--feil)" }}>
          Tilstandene stemmer ikke med antallet for: {skjeve.map((l) => l.card_name).join(", ")}
        </span>
      )}
      {fraMystore && (
        <span className="dempet" style={{ fontSize: 12, marginLeft: 8 }}>
          Fram til overgangen: legg kortene inn i Mystore også.
        </span>
      )}
    </>
  );
}

// Kortene ligger sortert på sett og navn, i samme rekkefølge som kunden ble
// bedt om å sortere bunken. Gå gjennom stabelen og lista i takt.
//
// Etter at kunden har fått oppgjøret, men før kortene er lagt inn, kan du
// sette tilstanden kortene legges på lager med — for alle valgte på én gang.
// Det endrer ikke hva kunden fikk betalt.
function Linjer({ ordre, linjer, onEndret, onFeil }) {
  const lagerfase = ordre.status === "stocked" && !ordre.kvote_frigitt_at;
  const valgbare = linjer.filter((l) => !l.fjernet_at && l.kilde !== "annet");
  const [valgt, setValgt] = useState(() => new Set());
  const [jobber, setJobber] = useState(false);
  const alle = valgbare.length > 0 && valgbare.every((l) => valgt.has(l.id));
  const veksle = (id) => setValgt((v) => { const n = new Set(v); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function settTilstand(ider, condition) {
    if (!ider.length) return;
    setJobber(true);
    try {
      await api.settLagertilstand(ordre.id, ider, condition);
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  return (
    <>
    {lagerfase && (
      <div className="rad-flex" style={{ gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <span className="dempet">Legg valgte ({valgt.size}) på lager som:</span>
        {CONDITIONS.map((c) => (
          <button key={c} className="knapp liten" disabled={jobber || !valgt.size}
            onClick={() => settTilstand([...valgt], c)}>{c}</button>
        ))}
        <button className="knapp liten" disabled={jobber || !valgt.size} title="Tilbake til tilstanden kunden fikk betalt for"
          onClick={() => settTilstand([...valgt], null)}>Som betalt</button>
      </div>
    )}
    <table className="kontroll">
      <thead>
        <tr>
          {lagerfase && (
            <th style={{ width: 24 }}>
              <input type="checkbox" checked={alle} title="Velg alle"
                onChange={() => setValgt(alle ? new Set() : new Set(valgbare.map((l) => l.id)))} />
            </th>
          )}
          <th className="h">Bestilt</th>
          <th>Kort</th>
          <th>Utgave</th>
          <th>{lagerfase ? "Lager" : "Cond."}</th>
          <th className="h">Mottatt</th>
          <th className="h">Stk.pris</th>
          <th className="h">Sum</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {linjer.map((l) => (
          <Linje key={l.id} linje={l} onEndret={onEndret} onFeil={onFeil}
            lagerfase={lagerfase} valgt={valgt.has(l.id)} onVelg={() => veksle(l.id)}
            />
        ))}
      </tbody>
    </table>
    </>
  );
}

// Kunden sendte et annet trykk enn hen valgte. Da byttes kortet på linjen —
// antall og tilstand står, prisen regnes om etter det nye settet, og
// endringsloggen forteller kunden hva som ble byttet fra.
function Utgave({ linje, onEndret, onFeil }) {
  const [åpen, setÅpen] = useState(false);
  const [treff, setTreff] = useState(null);
  const [jobber, setJobber] = useState(false);

  useEffect(() => {
    if (!åpen || treff) return;
    api
      .søkKort(linje.card_name)
      .then((r) => setTreff(r.filter((k) => k.name === linje.card_name)))
      .catch(() => setTreff([]));
  }, [åpen, treff, linje.card_name]);

  const [advarsler, setAdvarsler] = useState([]);

  async function bytt(kort, finish) {
    setJobber(true);
    try {
      const svar = await api.byttKort(linje.id, kort.id, finish);
      setAdvarsler(svar.advarsler || []);
      setÅpen(false);
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  if (!åpen) {
    return (
      <>
        {/* Byttet gikk gjennom, men noe er verdt å vite. Meldingen står til
            du bytter igjen — den skal ikke forsvinne av seg selv. */}
        {advarsler.length > 0 && (
          <div className="varsel info" style={{ margin: "0 0 6px", padding: "6px 9px", fontSize: 12 }}>
            {advarsler.map((a, i) => <div key={i}>{a}</div>)}
          </div>
        )}
        <span className="kode">{linje.set_code.toUpperCase()}</span>{" "}
        {linje.collector_number && <span className="kode dempet">#{linje.collector_number}</span>}
        {linje.finish === "foil" && <span className="merkelapp m-vent" style={{ marginLeft: 6 }}>Foil</span>}
        <button className="knapp handling" onClick={() => setÅpen(true)}>
          Bytt utgave
        </button>
      </>
    );
  }

  return (
    <div>
      {!treff && <span className="dempet">Henter…</span>}
      {treff && (
        <select
          value={`${linje.card_id}:${linje.finish}`}
          disabled={jobber}
          onChange={(e) => {
            const [id, finish] = e.target.value.split(":");
            const k = treff.find((x) => x.id === id);
            if (k) bytt(k, finish);
          }}
          style={{ maxWidth: 230 }}
        >
          {treff.flatMap((k) =>
            [
              Number(k.has_nonfoil) !== 0 ? "nonfoil" : null,
              Number(k.has_foil) ? "foil" : null,
            ]
              .filter(Boolean)
              .map((f) => (
                <option key={`${k.id}:${f}`} value={`${k.id}:${f}`}>
                  {k.set_name} #{k.collector_number}
                  {f === "foil" ? " (foil)" : ""}
                </option>
              ))
          )}
        </select>
      )}
      {treff && !treff.length && <span className="dempet">Fant ingen andre trykk.</span>}
      <button className="knapp blank" style={{ padding: 0, fontSize: 12 }} onClick={() => setÅpen(false)}>
        Avbryt
      </button>
    </div>
  );
}

// Hvor mange av hver tilstand linjen legges på lager med. Samme regel som
// serveren: egen fordeling hvis den finnes, ellers alt i lagertilstanden.
function fordelingFra(l) {
  const ut = Object.fromEntries(CONDITIONS.map((c) => [c, 0]));
  if (l.lager_fordeling) {
    try {
      const f = JSON.parse(l.lager_fordeling);
      for (const c of CONDITIONS) ut[c] = Math.max(0, parseInt(f[c]) || 0);
      return ut;
    } catch { /* faller tilbake */ }
  }
  ut[l.lager_condition || l.condition] = Number(l.qty_received ?? l.qty);
  return ut;
}
const sumAv = (f) => CONDITIONS.reduce((n, c) => n + (f[c] || 0), 0);
const lagerSkjev = (l) => !l.fjernet_at && l.kilde !== "annet" && sumAv(fordelingFra(l)) !== Number(l.qty_received ?? l.qty);

function Linje({ linje, onEndret, onFeil, lagerfase, valgt, onVelg }) {
  const [mottatt, setMottatt] = useState(linje.qty_received ?? linje.qty);
  const [cond, setCond] = useState(linje.condition);
  const [ford, setFord] = useState(() => fordelingFra(linje));
  const [lagrer, setLagrer] = useState(false);
  const lagretFord = fordelingFra(linje);
  const fordEndret = CONDITIONS.some((c) => ford[c] !== lagretFord[c]);
  const medFordeling = lagerfase && linje.kilde !== "annet";
  const lagerAvvik = medFordeling && sumAv(ford) !== mottatt;
  useEffect(() => {
    setFord(fordelingFra(linje));
  }, [linje.lager_fordeling, linje.lager_condition, linje.condition, linje.qty_received, linje.qty]);

  // Lista oppdateres i bakgrunnen etter en endring, så linjen bygges ikke på
  // nytt. Endrer serveren antall eller tilstand (et utgavebytte, en retting
  // et annet sted), følger feltene med.
  useEffect(() => {
    setMottatt(linje.qty_received ?? linje.qty);
    setCond(linje.condition);
  }, [linje.qty_received, linje.qty, linje.condition]);

  const linjeEndret = mottatt !== (linje.qty_received ?? linje.qty) || cond !== linje.condition;
  const endret = linjeEndret || (medFordeling && fordEndret);
  const avvik = mottatt !== linje.qty;

  async function lagre() {
    setLagrer(true);
    try {
      // Prisen settes ikke her. Serveren regner den om etter trappen for
      // settet når tilstanden endres — ellers ville to steder bestemt beløpet.
      if (linjeEndret) await api.endreLinje(linje.id, { qty_received: mottatt, condition: cond });
      if (medFordeling && fordEndret) await api.settLagerfordeling(linje.id, ford);
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setLagrer(false);
    }
  }

  async function slett() {
    if (!confirm(`Fjerne ${linje.card_name} fra ordren?`)) return;
    try {
      await api.slettLinje(linje.id);
      onEndret();
    } catch (e) {
      onFeil(e);
    }
  }

  // Fjernede linjer slettes ikke. De blir stående nedtonet, slik at du ser
  // hva som ble tatt ut og kan angre.
  if (linje.fjernet_at) {
    return (
      <tr style={{ opacity: 0.5 }}>
        {lagerfase && <td></td>}
        <td className="h">{linje.qty}</td>
        <td style={{ textDecoration: "line-through" }}>
          <div>{linje.card_name}</div>
          <div className="sett">{linje.set_name}</div>
        </td>
        <td colSpan={3} className="dempet">Fjernet — kom ikke fram</td>
        <td className="h">
          <button
            className="knapp liten"
            onClick={async () => {
              try {
                await api.angreFjerning(linje.id);
                onEndret();
              } catch (e) {
                onFeil(e);
              }
            }}
          >
            Angre
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr data-avvik={avvik ? "true" : "false"} data-lageravvik={lagerAvvik ? "true" : "false"}>
      {lagerfase && (
        <td>
          {linje.kilde !== "annet" && <input type="checkbox" checked={!!valgt} onChange={onVelg} />}
        </td>
      )}
      <td className="h"><b>{linje.qty}</b></td>
      <td>
        <div>
          {linje.card_name}
          {linje.kilde === "admin" && (
            <span className="merkelapp m-ok" style={{ marginLeft: 6 }}>Lagt til</span>
          )}
        </div>
        <div className="sett">{linje.set_name}</div>
      </td>
      <td>
        <Utgave linje={linje} onEndret={onEndret} onFeil={onFeil} />
      </td>
      <td>
        {lagerfase && linje.kilde !== "annet" ? (
          <>
            <div className="fordeling">
              {CONDITIONS.map((c) => (
                <label key={c}>
                  <span>{c}</span>
                  <input
                    type="number"
                    min="0"
                    value={ford[c] || ""}
                    placeholder="0"
                    onChange={(e) => setFord({ ...ford, [c]: Math.max(0, parseInt(e.target.value) || 0) })}
                    onKeyDown={(e) => { if (e.key === "Enter" && endret) lagre(); }}
                  />
                </label>
              ))}
            </div>
            {lagerAvvik ? (
              <div className="sett" style={{ color: "var(--feil)" }}>Summen er {sumAv(ford)}, mottatt er {mottatt}</div>
            ) : (
              <div className="sett">betalt som {linje.condition}</div>
            )}
          </>
        ) : (
          <select value={cond} onChange={(e) => setCond(e.target.value)}>
            {CONDITIONS.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        )}
      </td>
      <td className="h">
        <input
          type="number"
          min="0"
          value={mottatt}
          onChange={(e) => setMottatt(Math.max(0, parseInt(e.target.value) || 0))}
        />
      </td>
      <td className="h tall">
        {kroner(linje.unit_ore)}
        {cond !== linje.condition && <div className="sett">regnes om ved lagring</div>}
      </td>
      <td className="h tall">{kroner(mottatt * linje.unit_ore)}</td>
      <td className="h">
        <div className="rad-flex" style={{ justifyContent: "flex-end" }}>
          {endret && (
            <button className="knapp liten primar" onClick={lagre} disabled={lagrer}>
              Lagre
            </button>
          )}
          <button className="knapp liten fare" onClick={slett} title="Fjern linjen">
            Fjern
          </button>
        </div>
      </td>
    </tr>
  );
}

// Bestilt mot mottatt. Endrer du tilstand eller antall, er dette forskjellen
// kunden må få vite om — og det er tallet som skal stå på rabattkoden.
// Utledet av det som ble frosset ved innsending. Dette er teksten kunden
// skal få — forskjellen mellom det hen sendte inn og det som ble godkjent.
function Logg({ ordre }) {
  const lovet = Number(ordre.quoted_ore || 0);
  const nå = Number(ordre.total_ore || 0);
  const [logg, setLogg] = useState(null);

  useEffect(() => {
    api.ordreLogg(ordre.id).then(setLogg).catch(() => setLogg([]));
  }, [ordre.id, ordre.total_ore, ordre.linjer.length]);

  if (!logg?.length && lovet === nå) return null;

  return (
    <div className="varsel info" style={{ marginTop: 12 }}>
      <b>Endringer siden innsending.</b> Kunden ble forespeilet {kroner(lovet)} og
      får nå {kroner(nå)}.
      {logg?.length > 0 && (
        <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
          {logg.map((e, i) => <li key={i}>{e.tekst}</li>)}
        </ul>
      )}
    </div>
  );
}

// Kunden sendte et annet trykk enn hen trodde. Da søker du opp riktig kort og
// legger det til — prisen regnes ut på server, som alle andre priser.
function NyLinje({ ordre, onEndret, onFeil }) {
  const [åpen, setÅpen] = useState(false);
  const [søk, setSøk] = useState("");
  const [treff, setTreff] = useState([]);
  const [valgt, setValgt] = useState(null);
  const [cond, setCond] = useState("NM");
  const [antall, setAntall] = useState(1);
  const [jobber, setJobber] = useState(false);
  // «kort» søker opp et trykk og lar serveren prise det. «annet» er display,
  // bulkesker og lignende, der beløpet er avtalt med kunden.
  const [modus, setModus] = useState("kort");
  const [annetTekst, setAnnetTekst] = useState("");
  const [annetKr, setAnnetKr] = useState("");

  async function leggAnnet() {
    setJobber(true);
    try {
      await api.leggTilAnnet(ordre.id, {
        tekst: annetTekst.trim(),
        qty: Math.max(1, parseInt(antall) || 1),
        // Kroner inn, øre ut — resten av systemet regner i øre.
        ore: Math.round((parseFloat(String(annetKr).replace(",", ".")) || 0) * 100),
      });
      setÅpen(false);
      setAnnetTekst("");
      setAnnetKr("");
      setAntall(1);
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  useEffect(() => {
    if (søk.trim().length < 3) return setTreff([]);
    const t = setTimeout(() => {
      api.søkKort(søk.trim()).then(setTreff).catch(() => setTreff([]));
    }, 250);
    return () => clearTimeout(t);
  }, [søk]);

  async function legg(finish) {
    setJobber(true);
    try {
      await api.leggTilLinje(ordre.id, {
        card_id: valgt.id,
        finish,
        condition: cond,
        qty: Math.max(1, parseInt(antall) || 1),
      });
      setÅpen(false);
      setValgt(null);
      setSøk("");
      onEndret();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  if (!åpen) {
    return (
      <div className="rad-flex" style={{ marginTop: 10, gap: 8 }}>
        <button className="knapp liten" onClick={() => { setModus("kort"); setÅpen(true); }}>
          + Legg til kort
        </button>
        <button className="knapp liten" onClick={() => { setModus("annet"); setÅpen(true); }}>
          + Legg til annet
        </button>
      </div>
    );
  }

  if (modus === "annet") {
    const kr = parseFloat(String(annetKr).replace(",", ".")) || 0;
    const stk = Math.max(1, parseInt(antall) || 1);
    return (
      <div className="panel" style={{ marginTop: 12, background: "var(--papir)" }}>
        <div className="krop">
          <strong>Legg til noe annet enn kort</strong>
          <p className="dempet" style={{ margin: "4px 0 10px" }}>
            Display, bulkeske, sleeves — alt som ikke er et enkeltkort. Linjen teller
            i summen kunden får og i statistikken, men føres ikke på lager. Der legger
            du varen inn selv.
          </p>

          <div className="rad-flex" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ flex: "1 1 260px" }}>
              <div className="dempet" style={{ fontSize: 12 }}>Hva er det?</div>
              <input
                type="text"
                value={annetTekst}
                onChange={(e) => setAnnetTekst(e.target.value)}
                placeholder="F.eks. Display Foundations"
                maxLength={120}
                autoFocus
                style={{ width: "100%" }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12 }}>Antall</div>
              <input
                type="number"
                min="1"
                value={antall}
                onChange={(e) => setAntall(e.target.value)}
                style={{ width: 80 }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12 }}>Pris per stk.</div>
              <input
                type="text"
                inputMode="decimal"
                value={annetKr}
                onChange={(e) => setAnnetKr(e.target.value)}
                placeholder="0"
                style={{ width: 110 }}
              />
            </label>
            <span className="dempet">
              = {(kr * stk).toLocaleString("nb-NO", { minimumFractionDigits: 0 })} kr
            </span>
          </div>

          <div className="rad-flex" style={{ gap: 8, marginTop: 12 }}>
            <button
              className="knapp primar"
              disabled={jobber || !annetTekst.trim() || kr <= 0}
              onClick={leggAnnet}
            >
              {jobber ? "Legger til…" : "Legg til"}
            </button>
            <button className="knapp liten" onClick={() => setÅpen(false)}>Avbryt</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel" style={{ marginTop: 12, background: "var(--papir)" }}>
      <div className="krop">
        <strong>Legg til et kort kunden sendte</strong>
        <p className="dempet" style={{ margin: "4px 0 10px" }}>
          Brukes når kortet i pakken er et annet trykk enn det som ble bestilt.
          Fjern den opprinnelige linjen etterpå, så forklarer loggen begge deler.
        </p>

        {!valgt ? (
          <>
            <input
              type="text"
              value={søk}
              onChange={(e) => setSøk(e.target.value)}
              placeholder="Søk etter kortnavn"
              autoFocus
              style={{ width: "100%", maxWidth: 380 }}
            />
            <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 8 }}>
              {treff.slice(0, 25).map((k) => (
                <button
                  key={k.id}
                  className="knapp liten"
                  style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 4 }}
                  onClick={() => setValgt(k)}
                >
                  {k.name} <span className="dempet">{k.set_name} #{k.collector_number}</span>
                </button>
              ))}
              {søk.trim().length >= 3 && !treff.length && (
                <div className="dempet">Ingen treff.</div>
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ marginBottom: 10 }}>
              <strong>{valgt.name}</strong>{" "}
              <span className="dempet">{valgt.set_name} #{valgt.collector_number}</span>
            </div>
            <div className="rad-flex" style={{ marginBottom: 10 }}>
              <label>
                <span className="navn">Tilstand</span>
                <select value={cond} onChange={(e) => setCond(e.target.value)}>
                  {CONDITIONS.map((c) => (
                    <option key={c} value={c}>{c} — {CONDITION_NAVN[c]}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="navn">Antall</span>
                <input
                  type="number"
                  min="1"
                  value={antall}
                  onChange={(e) => setAntall(e.target.value)}
                  style={{ width: 70 }}
                />
              </label>
            </div>
            <div className="rad-flex">
              <button className="knapp primar" onClick={() => legg("nonfoil")} disabled={jobber}>
                Legg til vanlig
              </button>
              {valgt.has_foil ? (
                <button className="knapp" onClick={() => legg("foil")} disabled={jobber}>
                  Legg til foil
                </button>
              ) : null}
              <button className="knapp blank" onClick={() => setValgt(null)}>Velg et annet</button>
            </div>
          </>
        )}

        <div style={{ marginTop: 10 }}>
          <button className="knapp blank" onClick={() => { setÅpen(false); setValgt(null); }}>
            Lukk
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// OPPGJØR
// ─────────────────────────────────────────────────────────────────────────────
// Koden lages manuelt i Mystore som et fastbeløp, og limes inn her. Først når
// den ligger inne kan ordren gjøres opp — ellers ville den havnet i arkivet
// uten at kunden hadde fått noe.
function Oppgjør({ ordre, onEndret, onFerdig, onFeil }) {
  const [kode, setKode] = useState(ordre.discount_code || "");
  const [notat, setNotat] = useState(ordre.credit_note || "");
  const [jobber, setJobber] = useState(false);
  const [sendEpost, setSendEpost] = useState(true);
  const [tester, setTester] = useState(false);
  const ferdig = ordre.status === "stocked";
  // Etter overgangen fra Mystore føres oppgjøret som kreditt på kundens
  // e-postadresse. Før det lages koden i Mystore som før.
  const [somKreditt, setSomKreditt] = useState(null);
  useEffect(() => {
    api.overgang().then((s) => setSomKreditt(s.lagerkilde === "bok")).catch(() => setSomKreditt(false));
  }, []);

  async function test() {
    setTester(true);
    try {
      const r = await api.testEpost(ordre.id, "oppgjor");
      onFeil(new Error(r.sendt ? "Testen er sendt til deg selv." : `Ikke sendt: ${r.grunn}`));
    } catch (e) {
      onFeil(e);
    } finally {
      setTester(false);
    }
  }

  async function lagre(gjørOpp) {
    setJobber(true);
    try {
      await api.lagreKreditt(ordre.id, somKreditt
        ? { som_kreditt: true, credit_note: notat.trim() || null, sendt: gjørOpp, varsle: sendEpost }
        : {
            discount_code: kode.trim() || null,
            credit_note: notat.trim() || null,
            sendt: gjørOpp,
            varsle: sendEpost,
          });
      // Kvoten holdes helt til ordren er gjort opp. Da overtar beholdningen i
      // Mystore tellingen, og derfor må kortene være lagt inn der først.
      if (gjørOpp) await api.endreOrdre(ordre.id, { status: "stocked", varsle: false });
      onEndret();
      if (gjørOpp) onFerdig?.();
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  if (ferdig) {
    return (
      <div className="panel" style={{ marginTop: 14, background: "var(--papir)" }}>
        <div className="krop">
          <div className="rad-flex">
            <strong>Gjort opp</strong>
            <span className="kode">{ordre.discount_code || (ordre.credit_sent_at ? `${kroner(ordre.total_ore)} som kreditt` : "ingen kode")}</span>
            <span className="dempet">{ordre.credit_sent_at ? dato(ordre.credit_sent_at) : ""}</span>
            {ordre.credit_note && <span className="dempet">{ordre.credit_note}</span>}
          </div>
          {!ordre.kvote_frigitt_at && (
            <p className="dempet" style={{ margin: "8px 0 0" }}>
              Kortene er ikke lagt inn i beholdningen ennå, og ordren holder
              derfor kvoten sin. Trykk «Legg inn i beholdningen» når de står i
              hylla — det haster ikke, ordren blir liggende til du rekker det.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (somKreditt === null) return null;
  if (somKreditt) {
    return (
      <div className="panel" style={{ marginTop: 14, background: "var(--aksent-svak)", borderColor: "#ccd8f7" }}>
        <div className="krop">
          <strong>Gjør opp som kreditt</strong>
          <p className="dempet" style={{ margin: "4px 0 12px" }}>
            {kroner(ordre.total_ore)} føres som kreditt på <b>{ordre.email}</b>. Kunden trenger ikke konto nå —
            kreditten ligger på adressen og er klar i kassen når hen logger inn eller lager konto med den.
            Kortene kommer ikke på lager av dette; det gjør du med «Legg inn i beholdningen».
          </p>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span className="navn">Notat <span className="dempet">— hva som eventuelt ble endret</span></span>
            <input
              type="text"
              value={notat}
              onChange={(e) => setNotat(e.target.value)}
              placeholder="To kort var EX, ikke NM"
              style={{ width: "100%" }}
            />
          </label>
          <label className="dempet" style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
            <input type="checkbox" checked={sendEpost} onChange={(e) => setSendEpost(e.target.checked)} />
            Send oppgjørsepost til kunden
          </label>
          <div className="rad-flex">
            <button className="knapp" onClick={() => lagre(false)} disabled={jobber}>
              Lagre notatet
            </button>
            <button className="knapp primar" onClick={() => lagre(true)} disabled={jobber || !(Number(ordre.total_ore) > 0)}>
              {jobber ? "Lagrer…" : `Mottatt og godkjent — gi ${kroner(ordre.total_ore)} i kreditt`}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel" style={{ marginTop: 14, background: "var(--aksent-svak)", borderColor: "#ccd8f7" }}>
      <div className="krop">
        <strong>Gjør opp</strong>
        <p className="dempet" style={{ margin: "4px 0 12px" }}>
          Lag en rabattkode på {kroner(ordre.total_ore)} i Mystore, lim den inn her,
          og bekreft. Dette er pengene til kunden — kortene kommer ikke på lager
          av det. Det skjer når du trykker «Legg inn i beholdningen», og det kan
          vente så lenge du vil.
        </p>
        <div className="rad-flex" style={{ marginBottom: 10 }}>
          <label>
            <span className="navn">Rabattkode</span>
            <input
              type="text"
              value={kode}
              onChange={(e) => setKode(e.target.value)}
              placeholder="hhrl5l"
              style={{ width: 160, fontFamily: "var(--kode, monospace)" }}
            />
          </label>
          <label style={{ flex: 1 }}>
            <span className="navn">Notat <span className="dempet">— hva som eventuelt ble endret</span></span>
            <input
              type="text"
              value={notat}
              onChange={(e) => setNotat(e.target.value)}
              placeholder="To kort var EX, ikke NM"
              style={{ width: "100%" }}
            />
          </label>
        </div>
        <label className="dempet" style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
          <input type="checkbox" checked={sendEpost} onChange={(e) => setSendEpost(e.target.checked)} />
          Send oppgjørsepost med koden til kunden
        </label>
        <div className="rad-flex">
          <button className="knapp" onClick={() => lagre(false)} disabled={jobber}>
            Lagre uten å gjøre opp
          </button>
          <button className="knapp blank" onClick={test} disabled={tester || !kode.trim()}>
            {tester ? "Sender…" : "Send test til meg"}
          </button>
          <button
            className="knapp primar"
            onClick={() => lagre(true)}
            disabled={jobber || !kode.trim()}
            title={!kode.trim() ? "Legg inn rabattkoden først" : "Ordren flyttes til arkivet"}
          >
            {jobber ? "Lagrer…" : "Mottatt og godkjent — gjør opp"}
          </button>
        </div>
      </div>
    </div>
  );
}
