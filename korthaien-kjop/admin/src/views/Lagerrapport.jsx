import { Fragment, useState, useEffect, useMemo } from "react";
import { api, kroner } from "../api.js";
import LagerGraf from "./LagerGraf.jsx";

const RARITET_NAVN = {
  mythic: "Mythic",
  rare: "Rare",
  uncommon: "Uncommon",
  common: "Common",
  special: "Special",
  bonus: "Bonus",
  ukjent: "Uten raritet",
};

const tom = () => ({ antall: 0, verdi_ore: 0, uten_pris: 0 });

function legg(sum, rad) {
  sum.antall += rad.antall;
  sum.verdi_ore += rad.verdi_ore;
  sum.uten_pris += rad.uten_pris;
  return sum;
}

// Tre faner: beholdningen (det du har), salg per sett (det som selger) og
// komplette sett (hvor nær du er et helt sett).
export default function Lagerrapport({ onFeil }) {
  const [fane, setFane] = useState("beholdning");
  return (
    <>
      <div className="faner" role="tablist" style={{ marginBottom: 14 }}>
        <button role="tab" aria-selected={fane === "beholdning"} onClick={() => setFane("beholdning")}>Beholdning</button>
        <button role="tab" aria-selected={fane === "salg"} onClick={() => setFane("salg")}>Salg per sett</button>
        <button role="tab" aria-selected={fane === "komplette"} onClick={() => setFane("komplette")}>Komplette sett</button>
        <button role="tab" aria-selected={fane === "lagersalg"} onClick={() => setFane("lagersalg")}>Lagersalg</button>
      </div>
      {fane === "beholdning" ? <Beholdning onFeil={onFeil} />
        : fane === "salg" ? <SalgPerSett onFeil={onFeil} />
        : fane === "lagersalg" ? <Lagersalg onFeil={onFeil} />
        : <KompletteSett onFeil={onFeil} />}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// KOMPLETTE SETT
// ─────────────────────────────────────────────────────────────────────────────
// Hvor nær du er et helt hovedsett (nummer 1 til settets størrelse), for hvert
// sett du har noe fra. Klikk på et sett for å se kortene som mangler.
function KompletteSett({ onFeil }) {
  const [data, setData] = useState(null);
  const [søk, setSøk] = useState("");
  const [åpen, setÅpen] = useState(null);
  const [finish, setFinish] = useState("nonfoil");

  useEffect(() => {
    setData(null);
    setÅpen(null);
    // Bytter du fane før svaret kommer, skal et sent svar for forrige finish
    // ikke legge seg oppå det nye. Det ga vanlig-tall under Foil-fanen.
    let aktiv = true;
    api.kompletteSett(finish)
      .then((d) => { if (aktiv) setData(d); })
      .catch((e) => { if (aktiv) { setData({ sett: [] }); onFeil(e); } });
    return () => { aktiv = false; };
  }, [finish]);

  const rader = useMemo(() => {
    if (!data) return [];
    const q = søk.trim().toLowerCase();
    if (!q) return data.sett;
    return data.sett.filter((s) => s.set_name.toLowerCase().includes(q) || s.set_code.toLowerCase() === q);
  }, [data, søk]);

  const velger = (
    <div className="faner" role="tablist" style={{ marginBottom: 12 }}>
      {[["nonfoil", "Vanlig"], ["foil", "Foil"], ["alle", "Begge"]].map(([id, navn]) => (
        <button key={id} role="tab" aria-selected={finish === id} onClick={() => setFinish(id)}>{navn}</button>
      ))}
    </div>
  );

  if (!data) return <>{velger}<div className="panel"><div className="tom">Regner ut sett …</div></div></>;

  const fulle = data.sett.filter((s) => s.komplette > 0);

  return (
    <>
      {velger}
      <div className="panel" style={{ marginBottom: 16, padding: "16px 18px" }}>
        <div className="rad-flex" style={{ gap: 32, flexWrap: "wrap", alignItems: "center" }}>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Komplette sett</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
              {fulle.reduce((n, s) => n + s.komplette, 0).toLocaleString("nb-NO")}
            </div>
            <div className="dempet" style={{ fontSize: 11 }}>fra {fulle.length} ulike sett</div>
          </div>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Over 90 %</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
              {data.sett.filter((s) => s.prosent >= 90 && s.komplette === 0).length}
            </div>
            <div className="dempet" style={{ fontSize: 11 }}>sett, ikke komplette</div>
          </div>
          <input
            type="search" placeholder="Søk etter sett" value={søk}
            onChange={(e) => setSøk(e.target.value)} style={{ marginLeft: "auto", minWidth: 200 }}
          />
        </div>
        <div className="dempet" style={{ fontSize: 12, marginTop: 10 }}>
          Hovedsettet: nummer 1 til settets størrelse, uten tokens og varianter med høyere nummer. Et kort teller når
          du har minst ett eksemplar i valgt finish, uansett tilstand. Kort som ikke finnes i finishen (foil-only i
          Vanlig, eller omvendt), regnes ikke med. «Begge» teller et kort i hvilken som helst finish. Størrelsen er «Grunnsett til» fra Beholdning hvis du
          har satt den, ellers Scryfalls trykte størrelse.
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Sett</th>
            <th className="h">Har</th>
            <th className="h">Mangler</th>
            <th style={{ width: "30%" }}>Fullført</th>
            <th className="h">Komplette</th>
          </tr>
        </thead>
        <tbody>
          {rader.map((s) => (
            <KomplettRad
              key={s.set_code} sett={s} åpen={åpen === s.set_code} onFeil={onFeil} finish={finish}
              onKlikk={() => setÅpen((x) => (x === s.set_code ? null : s.set_code))}
            />
          ))}
        </tbody>
      </table>

      {!rader.length && (
        <div className="panel"><div className="tom"><b>Ingenting å vise</b>{søk ? "Ingen sett passer søket." : "Ingen kort på lager."}</div></div>
      )}
    </>
  );
}

function KomplettRad({ sett, åpen, onKlikk, onFeil, finish }) {
  const [mangler, setMangler] = useState(null);
  // Lista gjelder én finish. Byttes finish (vanlig → foil), må den hentes på
  // nytt — ellers ble foil-tallene vist sammen med lista over manglende vanlige.
  const [hentetFor, setHentetFor] = useState(null);

  useEffect(() => {
    if (!åpen || (mangler && hentetFor === finish)) return;
    setMangler(null);
    let aktiv = true;
    api.manglerISett(sett.set_code, finish)
      .then((r) => { if (aktiv) { setMangler(r.kort || []); setHentetFor(finish); } })
      .catch((e) => { if (aktiv) { setMangler([]); onFeil(e); } });
    return () => { aktiv = false; };
  }, [åpen, finish]);

  const komplett = sett.mangler === 0;
  return (
    <>
      <tr aria-expanded={åpen} onClick={onKlikk} style={{ cursor: "pointer", fontWeight: 600 }}>
        <td>
          <span className="dempet" style={{ display: "inline-block", width: 18 }}>{komplett ? "" : åpen ? "−" : "+"}</span>
          {sett.set_name}
          <span className="kode dempet"> {sett.set_code.toUpperCase()}</span>
        </td>
        <td className="h tall">{sett.har} / {sett.størrelse}</td>
        <td className="h tall">{sett.mangler || ""}</td>
        <td>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ flex: 1, height: 8, borderRadius: 4, background: "var(--strek)", overflow: "hidden" }}>
              <div style={{ width: `${sett.prosent}%`, height: "100%", background: komplett ? "var(--ok)" : "var(--aksent)" }} />
            </div>
            <span className="tall" style={{ minWidth: 48, textAlign: "right" }}>{sett.prosent.toLocaleString("nb-NO")} %</span>
          </div>
        </td>
        <td className="h tall">{sett.komplette || ""}</td>
      </tr>
      {åpen && !komplett && (
        <tr>
          <td colSpan={5} style={{ paddingLeft: 36 }}>
            {!mangler ? (
              <span className="dempet">Henter …</span>
            ) : !mangler.length ? (
              <span className="dempet">Ingen kort mangler.</span>
            ) : (
              <table style={{ margin: "4px 0 8px" }}>
                <thead>
                  <tr><th style={{ width: 70 }}>#</th><th>Kort</th><th>Raritet</th></tr>
                </thead>
                <tbody>
                  {mangler.map((k) => (
                    <tr key={k.nummer} className={k.name ? undefined : "dempet"}>
                      <td className="tall">{k.nummer}</td>
                      <td>{k.name || "Ikke i katalogen"}</td>
                      <td className="dempet">{k.rarity ? RARITET_NAVN[k.rarity] || k.rarity : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SALG PER SETT
// ─────────────────────────────────────────────────────────────────────────────
// Hvilke sett som selger, for en periode. Fra salgsordrene i den egne
// butikken — salg i Mystore før overgangen er ikke med.
const PERIODER = [
  ["7d", "Siste 7 dager"],
  ["30d", "Siste 30 dager"],
  ["iar", "I år"],
  ["ifjor", "I fjor"],
  ["totalt", "Totalt"],
];

// Kategoriene fra serveren (statistikk.ts), i den rekkefølgen de vises.
const KATEGORIER = [
  ["mythic", "Mythic"],
  ["rare", "Rare"],
  ["uncommon", "Uncommon"],
  ["common", "Common"],
  ["token", "Token"],
  ["annet", "Annet"],
];
const månedNavn = (p) =>
  p.length === 4 ? p : new Date(`${p}-15T12:00:00`).toLocaleDateString("nb-NO", { month: "long", year: "numeric" });

// Totalen for alle settene, fordelt på raritet, måned for måned eller år for år.
function Raritetsfordeling({ data }) {
  const [visning, setVisning] = useState(() => {
    try { return localStorage.getItem("salgpersett.visning") || "maaned"; } catch { return "maaned"; }
  });
  const [enhet, setEnhet] = useState(() => {
    try { return localStorage.getItem("salgpersett.enhet") || "kort"; } catch { return "kort"; }
  });
  useEffect(() => {
    try { localStorage.setItem("salgpersett.visning", visning); localStorage.setItem("salgpersett.enhet", enhet); } catch {}
  }, [visning, enhet]);

  const rader = visning === "aar" ? data.aar : data.maaneder;
  // Kategorier ingen har solgt i perioden, tar bare plass.
  const kolonner = KATEGORIER.filter(([k]) => data.rariteter[k].kort > 0);
  const vis = (x) => (enhet === "kort" ? x.kort.toLocaleString("nb-NO") : kroner(x.omsetning_ore));
  const total = { kort: data.kort, omsetning_ore: data.omsetning_ore };
  const andel = (x) => (enhet === "kort" ? x.kort / (total.kort || 1) : x.omsetning_ore / (total.omsetning_ore || 1));

  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <header className="rad-flex" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Alle sett, fordelt på raritet</h3>
        <div className="faner" role="tablist" style={{ marginLeft: "auto", marginBottom: 0 }}>
          <button role="tab" aria-selected={visning === "maaned"} onClick={() => setVisning("maaned")}>Måned</button>
          <button role="tab" aria-selected={visning === "aar"} onClick={() => setVisning("aar")}>År</button>
        </div>
        <div className="faner" role="tablist" style={{ marginBottom: 0 }}>
          <button role="tab" aria-selected={enhet === "kort"} onClick={() => setEnhet("kort")}>Antall</button>
          <button role="tab" aria-selected={enhet === "kroner"} onClick={() => setEnhet("kroner")}>Kroner</button>
        </div>
      </header>
      {!total.kort ? (
        <div className="krop dempet">Ingen salg i perioden.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{visning === "aar" ? "År" : "Måned"}</th>
              {kolonner.map(([k, navn]) => <th key={k} className="h">{navn}</th>)}
              <th className="h">Totalt</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ fontWeight: 700 }}>
              <td>Hele perioden</td>
              {kolonner.map(([k]) => (
                <td key={k} className="h tall">
                  {vis(data.rariteter[k])}
                  <div className="dempet" style={{ fontSize: 11, fontWeight: 400 }}>{Math.round(andel(data.rariteter[k]) * 100)} %</div>
                </td>
              ))}
              <td className="h tall">{vis(total)}</td>
            </tr>
            {rader.map((r) => (
              <tr key={r.periode}>
                <td style={{ textTransform: "capitalize" }}>{månedNavn(r.periode)}</td>
                {kolonner.map(([k]) => (
                  <td key={k} className="h tall">{r.rariteter[k].kort ? vis(r.rariteter[k]) : <span className="dempet">–</span>}</td>
                ))}
                <td className="h tall"><b>{vis(r)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Raritetene for ett sett, under raden når den er åpnet.
function SettRariteter({ sett }) {
  const deler = KATEGORIER.filter(([k]) => sett.rariteter?.[k]?.kort > 0);
  if (!deler.length) return <span className="dempet">Ingen raritet registrert.</span>;
  return (
    <table style={{ margin: "4px 0 8px", maxWidth: 560 }}>
      <thead>
        <tr><th>Raritet</th><th className="h">Kort</th><th className="h">Andel</th><th className="h">Snitt per kort</th><th className="h">Omsetning</th></tr>
      </thead>
      <tbody>
        {deler.map(([k, navn]) => {
          const x = sett.rariteter[k];
          return (
            <tr key={k}>
              <td>{navn}</td>
              <td className="h tall">{x.kort}</td>
              <td className="h tall dempet">{Math.round((x.kort / (sett.kort || 1)) * 100)} %</td>
              <td className="h tall">{kroner(Math.round(x.omsetning_ore / x.kort))}</td>
              <td className="h tall">{kroner(x.omsetning_ore)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SalgPerSett({ onFeil }) {
  const [periode, setPeriode] = useState(() => {
    try { return localStorage.getItem("salgpersett.periode") || "iar"; } catch { return "iar"; }
  });
  const [data, setData] = useState(null);
  const [sort, setSort] = useState({ felt: "omsetning", opp: false });
  const [åpne, setÅpne] = useState(() => new Set());
  const veksle = (kode) =>
    setÅpne((x) => {
      const ny = new Set(x);
      ny.has(kode) ? ny.delete(kode) : ny.add(kode);
      return ny;
    });

  useEffect(() => {
    try { localStorage.setItem("salgpersett.periode", periode); } catch {}
    setData(null);
    api.salgPerSett(periode).then(setData).catch(onFeil);
  }, [periode]);

  const sorterPå = (felt) =>
    setSort((x) => (x.felt === felt ? { felt, opp: !x.opp } : { felt, opp: felt === "navn" }));
  const rader = useMemo(() => {
    if (!data) return [];
    const v = {
      navn: (s) => s.set_name.toLowerCase(),
      kort: (s) => s.kort,
      ordrer: (s) => s.ordrer,
      omsetning: (s) => s.omsetning_ore,
      snitt: (s) => (s.kort ? s.omsetning_ore / s.kort : 0),
    }[sort.felt];
    return [...data.sett].sort((a, b) => {
      const x = v(a), y = v(b);
      const r = typeof x === "string" ? x.localeCompare(y, "nb") : x - y;
      return sort.opp ? r : -r;
    });
  }, [data, sort]);

  const Th = ({ felt, children, høyre }) => (
    <th className={høyre ? "h" : undefined} style={{ cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => sorterPå(felt)}>
      {children}{sort.felt === felt ? (sort.opp ? " ▲" : " ▼") : ""}
    </th>
  );
  const størst = data?.sett.reduce((m, s) => Math.max(m, s.omsetning_ore), 0) || 1;

  return (
    <>
      <div className="panel" style={{ marginBottom: 16, padding: "16px 18px" }}>
        <div className="rad-flex" style={{ gap: 32, flexWrap: "wrap", alignItems: "center" }}>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Solgte kort</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{data ? data.kort.toLocaleString("nb-NO") : "…"}</div>
          </div>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Omsetning, kort</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{data ? kroner(data.omsetning_ore) : "…"}</div>
          </div>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Ordrer</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{data ? data.ordrer : "…"}</div>
          </div>
          {data?.produkter.antall > 0 && (
            <div>
              <div className="dempet" style={{ fontSize: 12 }}>Sealed og komplette sett</div>
              <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{kroner(data.produkter.omsetning_ore)}</div>
              <div className="dempet" style={{ fontSize: 11 }}>{data.produkter.antall} stk, ikke med i tabellen</div>
            </div>
          )}
          <label style={{ marginLeft: "auto" }}>
            Periode{" "}
            <select value={periode} onChange={(e) => setPeriode(e.target.value)}>
              {PERIODER.map(([id, navn]) => <option key={id} value={id}>{navn}</option>)}
            </select>
          </label>
        </div>
        <div className="dempet" style={{ fontSize: 12, marginTop: 10 }}>
          Betalte ordrer i butikken, etter rettelser, uten kansellerte. Omsetningen er kortprisen uansett betalingsmåte
          (kort, Vipps, kreditt eller gavekort). Salg i Mystore før 27. oktober 2026 er ikke med.
        </div>
      </div>

      {data?.maaneder && <Raritetsfordeling data={data} />}

      <div className="panel">
        {!data ? (
          <div className="krop dempet">Henter…</div>
        ) : !data.sett.length ? (
          <div className="tom"><b>Ingen salg i perioden</b></div>
        ) : (
          <table>
            <thead>
              <tr>
                <Th felt="navn">Sett</Th>
                <Th felt="kort" høyre>Kort</Th>
                <th className="h">Foil</th>
                <Th felt="ordrer" høyre>Ordrer</Th>
                <Th felt="snitt" høyre>Snitt per kort</Th>
                <Th felt="omsetning" høyre>Omsetning</Th>
                <th style={{ width: "22%" }}></th>
              </tr>
            </thead>
            <tbody>
              {rader.map((s) => (
                <Fragment key={s.set_code}>
                <tr aria-expanded={åpne.has(s.set_code)} onClick={() => veksle(s.set_code)} style={{ cursor: "pointer" }}>
                  <td>
                    <span className="dempet" style={{ display: "inline-block", width: 18 }}>{åpne.has(s.set_code) ? "−" : "+"}</span>
                    {s.set_name} <span className="dempet" style={{ fontSize: 12 }}>{s.set_code.toUpperCase()}</span>
                  </td>
                  <td className="h tall">{s.kort}</td>
                  <td className="h tall dempet">{s.foil || ""}</td>
                  <td className="h tall">{s.ordrer}</td>
                  <td className="h tall">{kroner(s.kort ? Math.round(s.omsetning_ore / s.kort) : 0)}</td>
                  <td className="h tall"><b>{kroner(s.omsetning_ore)}</b></td>
                  <td>
                    <div title={`${Math.round((s.omsetning_ore / (data.omsetning_ore || 1)) * 100)} % av omsetningen`}
                      style={{ height: 8, borderRadius: 4, background: "var(--sjo)", width: `${Math.max(2, (s.omsetning_ore / størst) * 100)}%` }} />
                  </td>
                </tr>
                {åpne.has(s.set_code) && (
                  <tr>
                    <td colSpan={7} style={{ paddingLeft: 36 }}><SettRariteter sett={s} /></td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// BEHOLDNING
// ─────────────────────────────────────────────────────────────────────────────
function Beholdning({ onFeil }) {
  const [data, setData] = useState(null);
  const [laster, setLaster] = useState(true);
  const [vanlig, setVanlig] = useState(true);
  const [foil, setFoil] = useState(true);
  // Sett du ikke har noe fra er uinteressante til daglig, men det er nettopp
  // dem du vurderer å kjøpe komplett. Derfor en bryter, ikke et valg.
  const [visTomme, setVisTomme] = useState(false);
  const [åpne, setÅpne] = useState(() => new Set());
  // Sortering av settlista. «utgitt» er rekkefølgen fra serveren: nyeste først.
  const [sort, setSort] = useState({ felt: "utgitt", opp: false });
  const sorterPå = (felt) =>
    setSort((x) => (x.felt === felt ? { felt, opp: !x.opp } : { felt, opp: felt === "navn" }));

  async function last() {
    try {
      setData(await api.lagerrapport());
    } catch (e) {
      onFeil(e);
    } finally {
      setLaster(false);
    }
  }

  useEffect(() => {
    last();
  }, []);

  const sett = useMemo(() => {
    if (!data) return [];
    return data.sett
      .map((s) => {
        const rader = s.rader.filter((r) => (r.finish === "foil" ? foil : vanlig));
        return { ...s, rader, sum: rader.reduce(legg, tom()) };
      })
      .filter((s) => s.sum.antall > 0 || (visTomme && s.grunnsett))
      .map((s, i) => ({ ...s, rekkefølge: i }));
  }, [data, vanlig, foil, visTomme]);

  const sortert = useMemo(() => {
    const verdi = {
      utgitt: (s) => -s.rekkefølge,
      navn: (s) => s.set_name.toLowerCase(),
      antall: (s) => s.sum.antall,
      verdi: (s) => s.sum.verdi_ore,
      uten_pris: (s) => s.sum.uten_pris,
      grunnsett: (s) => s.grunnsett?.til ?? -1,
      marked: (s) => s.grunnsett?.marked_ore ?? -1,
      salg: (s) => s.grunnsett?.salg_ore ?? -1,
    }[sort.felt];
    return [...sett].sort((a, b) => {
      const x = verdi(a), y = verdi(b);
      const r = typeof x === "string" ? x.localeCompare(y, "nb") : x - y;
      return sort.opp ? r : -r;
    });
  }, [sett, sort]);

  const total = useMemo(() => sett.map((s) => s.sum).reduce(legg, tom()), [sett]);

  async function lagreGrunnsett(kode, til) {
    try {
      await api.settGrunnsett(kode, til);
      await last();
    } catch (e) {
      onFeil(e);
    }
  }

  if (laster) return <p className="dempet">Regner ut lagerverdi…</p>;
  if (!data) return null;

  return (
    <>
      <div className="panel" style={{ marginBottom: 16, padding: "16px 18px" }}>
        <div className="rad-flex" style={{ gap: 32, flexWrap: "wrap" }}>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Kort på lager</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
              {total.antall.toLocaleString("nb-NO")}
            </div>
          </div>
          <div>
            <div className="dempet" style={{ fontSize: 12 }}>Samlet salgsverdi</div>
            <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
              {kroner(total.verdi_ore)}
            </div>
          </div>
          {/* Modellens tall over, dine egne priser her. Justerer du priser i
              butikken, flytter det dette tallet og ikke det andre. */}
          {data.butikk && (
            <div>
              <div className="dempet" style={{ fontSize: 12 }}>Priset i butikken</div>
              <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
                {kroner(data.butikk.verdi_ore)}
              </div>
              <div className="dempet" style={{ fontSize: 11 }}>
                {data.butikk.kort.toLocaleString("nb-NO")} kort med pris
              </div>
            </div>
          )}

          <div style={{ marginLeft: "auto", alignSelf: "center" }}>
            <label style={{ marginRight: 14 }}>
              <input type="checkbox" checked={vanlig} onChange={(e) => setVanlig(e.target.checked)} />{" "}
              Vanlig
            </label>
            <label style={{ marginRight: 14 }}>
              <input type="checkbox" checked={foil} onChange={(e) => setFoil(e.target.checked)} /> Foil
            </label>
            <label>
              <input
                type="checkbox"
                checked={visTomme}
                onChange={(e) => setVisTomme(e.target.checked)}
              />{" "}
              Vis sett uten lager
            </label>
          </div>
        </div>

        {total.uten_pris > 0 && (
          <div className="dempet" style={{ fontSize: 12, marginTop: 10 }}>
            {total.uten_pris.toLocaleString("nb-NO")} kort har ingen salgspris og teller ikke i
            verdien. De er med i antallet.
          </div>
        )}
      </div>

      <UtenPris onFeil={onFeil} />

      {/* Under totalen, over settlista: først hva du har, så hvor det går. */}
      {/* Står det noe her, har et produkt fått beholdning uten å være koblet.
          Normalt er tallet null og linjen usynlig. */}
      {data.ukoblet?.produkter > 0 && (
        <div className="varsel info" style={{ marginBottom: 16 }}>
          <b>
            {data.ukoblet.produkter} {data.ukoblet.produkter === 1 ? "produkt" : "produkter"} med
            beholdning er ikke koblet
          </b>{" "}
          — til sammen {data.ukoblet.kort}{" "}
          {data.ukoblet.kort === 1 ? "kort" : "kort"}. De er usynlige i butikken og teller ikke i
          verdien, og kjøpskvoten for dem regnes som om du ikke eier dem.
        </div>
      )}

      {/* Serienummererte utgaver skal nesten aldri ha beholdning. Står det
          noe her, har et produkt sannsynligvis koblet seg til feil trykk —
          og kortet står i butikken til en pris som gjelder et eksemplar du
          ikke har. Normalt er tallet null og linjen usynlig. */}
      {data.serienummererte?.kort > 0 && (
        <div className="varsel info" style={{ marginBottom: 16 }}>
          <b>
            {data.serienummererte.kort}{" "}
            {data.serienummererte.kort === 1 ? "serienummerert utgave har" : "serienummererte utgaver har"}{" "}
            beholdning
          </b>{" "}
          — {data.serienummererte.eksemplarer}{" "}
          {data.serienummererte.eksemplarer === 1 ? "eksemplar" : "eksemplarer"}
          {data.serienummererte.navn.length > 0 && (
            <>: {data.serienummererte.navn.join(", ")}</>
          )}
          . Sjekk at du faktisk eier dem. Serienummererte trykk er holdt utenfor
          kjøpslista, prisingen og kupplista, så et feilkoblet kort er usynlig
          overalt ellers — men i butikken står det til serieutgavens pris.
        </div>
      )}

      <LagerGraf onFeil={onFeil} />

      {!vanlig && !foil && <div className="varsel info">Huk av vanlig eller foil for å se noe.</div>}

      <p className="ingress" style={{ marginBottom: 12 }}>
        Kolonnen «grunnsett» er ett eksemplar av hvert kort i standardsettet — det du ville fått
        om du kjøpte settet komplett. Skriv inn det høyeste samlernummeret i grunnsettet, så
        regnes begge summene ut. Alt over det nummeret er varianter og bonusark, og holdes utenfor.
      </p>

      <table className="tabell" style={{ width: "100%" }}>
        <thead>
          <tr>
            {[
              ["navn", "Sett", null],
              ["antall", "Antall", 90],
              ["verdi", "Salgsverdi", 130],
              ["uten_pris", "Uten pris", 90],
              ["grunnsett", "Grunnsett t.o.m.", 110],
              ["marked", "Marked", 130],
              ["salg", "Din pris", 130],
            ].map(([felt, navn, bredde]) => (
              <th
                key={felt}
                onClick={() => sorterPå(felt)}
                title="Klikk for å sortere. Klikk igjen for å snu."
                style={{ cursor: "pointer", userSelect: "none", ...(bredde ? { textAlign: "right", width: bredde } : {}) }}
              >
                {navn}{sort.felt === felt ? (sort.opp ? " ▲" : " ▼") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sortert.map((s) => (
            <SettRad
              key={s.set_code}
              sett={s}
              åpen={åpne.has(s.set_code)}
              onLagre={(til) => lagreGrunnsett(s.set_code, til)}
              onKlikk={() =>
                setÅpne((f) => {
                  const ny = new Set(f);
                  ny.has(s.set_code) ? ny.delete(s.set_code) : ny.add(s.set_code);
                  return ny;
                })
              }
            />
          ))}
        </tbody>
      </table>

      {!sett.length && (
        <div className="panel">
          <div className="tom">
            <b>Ingenting å vise</b>
            Kort kommer inn her når du gjør opp en kjøpsordre. Vil du vurdere et sett du ikke
            har noe fra, huk av «vis sett uten lager».
          </div>
        </div>
      )}
    </>
  );
}

function SettRad({ sett, åpen, onKlikk, onLagre }) {
  const g = sett.grunnsett;
  // Avvik mellom oppgitt nummer og antall kort funnet betyr hull i
  // nummereringen, eller samlernumre som ikke er rene tall. Da er summen for
  // lav, og det skal være synlig i stedet for skjult.
  const avvik = g && g.antall !== g.til;

  return (
    <>
      <tr style={{ fontWeight: 600 }} aria-expanded={åpen}>
        <td onClick={onKlikk} style={{ cursor: "pointer" }}>
          <span className="dempet" style={{ display: "inline-block", width: 18 }}>
            {sett.rader.length ? (åpen ? "−" : "+") : ""}
          </span>
          {sett.set_name}
          <span className="kode dempet"> {sett.set_code.toUpperCase()}</span>
        </td>
        <td style={{ textAlign: "right" }}>{sett.sum.antall.toLocaleString("nb-NO")}</td>
        <td style={{ textAlign: "right" }}>{kroner(sett.sum.verdi_ore)}</td>
        <td style={{ textAlign: "right" }} className="dempet">
          {sett.sum.uten_pris || ""}
        </td>

        <td style={{ textAlign: "right" }}>
          <GrunnsettFelt verdi={g?.til ?? ""} onLagre={onLagre} />
        </td>
        <td style={{ textAlign: "right" }} className="dempet">
          {g ? kroner(g.marked_ore) : ""}
        </td>
        <td style={{ textAlign: "right" }}>
          {g ? kroner(g.salg_ore) : ""}
          {avvik && (
            <div className="dempet" style={{ fontSize: 11, fontWeight: 400 }} title="Antall kort funnet i intervallet">
              {g.antall} av {g.til} funnet
            </div>
          )}
          {g?.uten_pris > 0 && (
            <div className="dempet" style={{ fontSize: 11, fontWeight: 400 }}>
              {g.uten_pris} uten pris
            </div>
          )}
        </td>
      </tr>

      {åpen &&
        sett.rader.map((r) => (
          <tr key={`${r.rarity}:${r.finish}`} className="dempet">
            <td style={{ paddingLeft: 36 }}>
              {RARITET_NAVN[r.rarity] || r.rarity}
              {r.finish === "foil" && (
                <span className="merkelapp m-foil" style={{ marginLeft: 6 }}>Foil</span>
              )}
            </td>
            <td style={{ textAlign: "right" }}>{r.antall.toLocaleString("nb-NO")}</td>
            <td style={{ textAlign: "right" }}>{kroner(r.verdi_ore)}</td>
            <td style={{ textAlign: "right" }}>{r.uten_pris || ""}</td>
            <td colSpan={3} />
          </tr>
        ))}
    </>
  );
}

// Lagres når feltet forlates, ikke ved hvert tastetrykk — ellers ville
// «286» utløst tre utregninger av hele settet.
function GrunnsettFelt({ verdi, onLagre }) {
  const [tekst, setTekst] = useState(String(verdi ?? ""));

  useEffect(() => {
    setTekst(String(verdi ?? ""));
  }, [verdi]);

  return (
    <input
      type="number"
      min="0"
      value={tekst}
      placeholder="—"
      style={{ width: 80, textAlign: "right" }}
      onChange={(e) => setTekst(e.target.value)}
      onBlur={() => {
        const n = tekst.trim() === "" ? null : Math.max(0, parseInt(tekst, 10) || 0);
        if (n !== (verdi || null)) onLagre(n);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PÅ LAGER, MEN UTEN PRIS
// ─────────────────────────────────────────────────────────────────────────────
// Kort i hylla som ikke har noen pris: Scryfall har ingen markedspris, ingen
// intervall treffer, og ingen manuell pris er satt. De vises ikke i butikken.
// Sett en NM-pris her, så regnes de andre tilstandene ut av trappen.
function UtenPris({ onFeil }) {
  const [kort, setKort] = useState(null);
  const [åpen, setÅpen] = useState(false);
  const [pris, setPris] = useState({});
  const [lagret, setLagret] = useState({});
  useEffect(() => {
    api.utenPris().then((r) => setKort(r.kort || [])).catch(() => setKort([]));
  }, []);
  if (!kort || !kort.length) return null;
  const stk = kort.reduce((n, k) => n + k.antall, 0);

  async function lagre(k) {
    const nøkkel = `${k.card_id}:${k.finish}`;
    const ore = Math.round((parseFloat(String(pris[nøkkel] || "").replace(",", ".")) || 0) * 100);
    if (!(ore > 0)) return;
    try {
      await api.settSalgspris(k.card_id, k.finish, ore);
      setLagret((x) => ({ ...x, [nøkkel]: true }));
    } catch (e) {
      onFeil(e);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: 16, borderColor: "var(--advarsel)" }}>
      <div className="krop rad-flex">
        <span>
          <b>{kort.length} {kort.length === 1 ? "kort" : "kort"} på lager har ingen pris</b>{" "}
          <span className="dempet">({stk} stk.) — de vises ikke i butikken før de får en pris.</span>
        </span>
        <button className="knapp liten" style={{ marginLeft: "auto" }} onClick={() => setÅpen((v) => !v)}>
          {åpen ? "Skjul" : "Vis kortene"}
        </button>
      </div>
      {åpen && (
        <>
          <p className="dempet" style={{ margin: "0 16px 8px", fontSize: 13 }}>
            Scryfall har ingen markedspris for disse, og du har ikke satt noen pris selv. Skriv inn NM-prisen i kroner —
            de andre tilstandene regnes ut av trappen din. Kortet dukker opp i butikken med en gang.
          </p>
          <table>
            <thead>
              <tr><th>Kort</th><th>Sett</th><th>Finish</th><th className="h">Antall</th><th className="h">NM-pris (kr)</th></tr>
            </thead>
            <tbody>
              {kort.map((k) => {
                const nøkkel = `${k.card_id}:${k.finish}`;
                return (
                  <tr key={nøkkel}>
                    <td>{k.name}{k.er_token && <span className="dempet"> · token</span>}</td>
                    <td className="dempet">{k.set_name}{k.collector_number ? ` #${k.collector_number}` : ""}</td>
                    <td>{k.finish === "foil" ? "Foil" : "Vanlig"}</td>
                    <td className="h tall">{k.antall}</td>
                    <td className="h">
                      {lagret[nøkkel] ? (
                        <span style={{ color: "var(--ok)" }}>Lagret ✓</span>
                      ) : (
                        <input
                          type="text" inputMode="decimal" style={{ width: 80, textAlign: "right" }}
                          value={pris[nøkkel] || ""} placeholder="f.eks. 10"
                          onChange={(e) => setPris((x) => ({ ...x, [nøkkel]: e.target.value }))}
                          onBlur={() => lagre(k)}
                          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LAGERSALG
// ─────────────────────────────────────────────────────────────────────────────
// Hva en forhandler ville gitt for hele lageret etter sin egen modell:
// prosent av Cardmarket-pris over og under en grense, bulkpris under det.
// Cardmarket-prisen er Scryfalls (omtrent trend, NM), med justering for
// «low» på eldre sett og for tilstand. Et anslag til forhandlingen, ikke budet.
const BULK = ["common", "uncommon", "rare", "mythic"];

function Lagersalg({ onFeil }) {
  const [m, setM] = useState({
    sats_hoy: 70, sats_mid: 60, over_eur: 25, under_eur: 2, eldre_for_ar: 2010, low_andel: 85,
    // Tryllepapps egne bulksatser: 60 kr per 1000 common/uncommon, 1 kr per
    // rare/mythic under 2 €.
    bulk_kr: { common: 0.06, uncommon: 0.06, rare: 1, mythic: 1 },
  });
  const [data, setData] = useState(null);
  const [laster, setLaster] = useState(false);

  async function regn() {
    setLaster(true);
    try {
      setData(await api.lagersalgAnslag({
        ...m,
        sats_hoy: m.sats_hoy / 100, sats_mid: m.sats_mid / 100, low_andel: m.low_andel / 100,
        bulk_kr: { ...m.bulk_kr, special: m.bulk_kr.rare, bonus: m.bulk_kr.rare },
      }));
    } catch (e) {
      onFeil(e);
    } finally {
      setLaster(false);
    }
  }
  useEffect(() => { regn(); }, []);

  const felt = (navn, verdi, onEndre, enhet, bredde = 64) => (
    <label className="dempet" style={{ display: "inline-flex", alignItems: "center", gap: 6, marginRight: 14, marginBottom: 6 }}>
      {navn}
      <input type="number" step="any" value={verdi} style={{ width: bredde }} onChange={(e) => onEndre(e.target.value)} />
      {enhet}
    </label>
  );
  const sett = (k) => (v) => setM((x) => ({ ...x, [k]: v }));
  const kurs = data?.eur_nok || 11.7;
  const nok = (eur) => kroner(Math.round(eur * kurs * 100));
  const andel = (eur) => (data?.utsalg_ore ? `${Math.round((eur * kurs * 100 * 100) / data.utsalg_ore)} %` : "–");
  const NAVN = { hoy: `Over ${m.over_eur} €`, mid: `${m.under_eur}–${m.over_eur} €`, bulk: `Under ${m.under_eur} € (bulk)` };

  return (
    <>
      <div className="panel">
        <header><h3>Modellen</h3></header>
        <div className="krop">
          <div>
            {felt("Over grensen", m.sats_hoy, sett("sats_hoy"), "%")}
            {felt("Grense", m.over_eur, sett("over_eur"), "€")}
            {felt("Mellom", m.sats_mid, sett("sats_mid"), "%")}
            {felt("Bulk under", m.under_eur, sett("under_eur"), "€")}
          </div>
          <div>
            <span className="dempet" style={{ marginRight: 10 }}>Bulk per kort:</span>
            {BULK.map((r) => felt(r, m.bulk_kr[r], (v) => setM((x) => ({ ...x, bulk_kr: { ...x.bulk_kr, [r]: v } })), "kr", 60))}
          </div>
          <div>
            {felt("Eldre sett: utgitt før", m.eldre_for_ar, sett("eldre_for_ar"), "", 70)}
            {felt("«Low» som andel av trend", m.low_andel, sett("low_andel"), "%")}
            <button className="knapp primar" disabled={laster} onClick={regn}>{laster ? "Regner…" : "Regn ut"}</button>
          </div>
          <p className="dempet" style={{ fontSize: 12.5, marginBottom: 0 }}>
            Cardmarket-prisen kommer fra Scryfall og er omtrent trendprisen for NM. For eldre sett trekkes den ned til
            anslått «low», og for EX/VG/G etter tilstand. Bulksatsene er Tryllepapps egne (selg.tryllepapp.no).
          </p>
        </div>
      </div>

      {data && (
        <>
          <div className="panel">
            <header><h3>Anslag</h3>
              <span className="dempet" style={{ fontSize: 12.5 }}>Kurs {kurs.toFixed(2)} kr per euro · utsalgsverdi {kroner(data.utsalg_ore)}</span>
            </header>
            <table className="tabell">
              <thead>
                <tr><th>Gruppe</th><th className="h">Kort</th><th className="h">Cardmarket</th><th className="h">Bud</th><th className="h">Bud i kroner</th><th className="h">Av utsalgsverdi</th></tr>
              </thead>
              <tbody>
                {["hoy", "mid", "bulk"].map((g) => (
                  <tr key={g}>
                    <td>{NAVN[g]}</td>
                    <td className="h tall">{data.grupper[g].kort.toLocaleString("nb-NO")}</td>
                    <td className="h tall">{Math.round(data.grupper[g].cm_eur).toLocaleString("nb-NO")} €</td>
                    <td className="h tall">{Math.round(data.grupper[g].bud_eur).toLocaleString("nb-NO")} €</td>
                    <td className="h tall">{nok(data.grupper[g].bud_eur)}</td>
                    <td className="h tall dempet">{andel(data.grupper[g].bud_eur)}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700 }}>
                  <td>Sum</td>
                  <td className="h tall">{data.sum.kort.toLocaleString("nb-NO")}</td>
                  <td className="h tall">{Math.round(data.sum.cm_eur).toLocaleString("nb-NO")} €</td>
                  <td className="h tall">{Math.round(data.sum.bud_eur).toLocaleString("nb-NO")} €</td>
                  <td className="h tall">{nok(data.sum.bud_eur)}</td>
                  <td className="h tall">{andel(data.sum.bud_eur)}</td>
                </tr>
              </tbody>
            </table>
            <p className="dempet" style={{ fontSize: 12.5, margin: "10px 14px" }}>
              {data.eldre_kort.toLocaleString("nb-NO")} kort er fra eldre sett.{" "}
              {data.uten_cardmarket > 0 && <>{data.uten_cardmarket.toLocaleString("nb-NO")} kort manglet Cardmarket-pris og er regnet fra dollarprisen. </>}
              {data.uten_pris > 0 && <>{data.uten_pris.toLocaleString("nb-NO")} kort har ingen pris og er regnet som bulk. </>}
              Sealed og komplette sett er ikke med.
            </p>
          </div>

          {data.dyreste.length > 0 && (
            <div className="panel">
              <header><h3>Dyreste kort i anslaget</h3></header>
              <table className="tabell">
                <thead><tr><th>Kort</th><th>Sett</th><th className="h">Antall</th><th className="h">Cardmarket</th><th className="h">Bud</th></tr></thead>
                <tbody>
                  {data.dyreste.map((k, i) => (
                    <tr key={i}>
                      <td>{k.navn}{k.finish === "foil" && <span className="dempet"> · foil</span>}</td>
                      <td>{k.sett}</td>
                      <td className="h tall">{k.antall}</td>
                      <td className="h tall">{Math.round(k.cm_eur).toLocaleString("nb-NO")} €</td>
                      <td className="h tall">{Math.round(k.bud_eur).toLocaleString("nb-NO")} €</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
