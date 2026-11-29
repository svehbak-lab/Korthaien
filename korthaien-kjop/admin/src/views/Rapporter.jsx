import { useState, useEffect } from "react";
import { api, kroner, lastNedPdf } from "../api.js";

// ─────────────────────────────────────────────────────────────────────────────
// RAPPORTER
// ─────────────────────────────────────────────────────────────────────────────
// Én periode, én kjøring, to PDF-er. Salgslisten har en linje per salg;
// oppsummeringen er én side med salg med og uten mva — den er bilaget i
// regnskapet. Begge leser de samme radene, så tallene kan ikke spri.
//
// Et salg teller på betalingsdatoen. Kortene er uten mva (avansemetoden,
// momsen beregnes senere); frakten er med mva.

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function forvalg() {
  const nå = new Date();
  const å = nå.getFullYear();
  const m = nå.getMonth();
  return [
    { navn: "Denne måneden", fra: iso(new Date(å, m, 1)), til: iso(new Date(å, m + 1, 0)) },
    { navn: "Forrige måned", fra: iso(new Date(å, m - 1, 1)), til: iso(new Date(å, m, 0)) },
    // Mva-terminene er to måneder: jan–feb, mar–apr osv.
    {
      navn: "Denne mva-terminen",
      fra: iso(new Date(å, m - (m % 2), 1)),
      til: iso(new Date(å, m - (m % 2) + 2, 0)),
    },
    {
      navn: "Forrige mva-termin",
      fra: iso(new Date(å, m - (m % 2) - 2, 1)),
      til: iso(new Date(å, m - (m % 2), 0)),
    },
    { navn: "I år", fra: iso(new Date(å, 0, 1)), til: iso(new Date(å, 11, 31)) },
    { navn: "I fjor", fra: iso(new Date(å - 1, 0, 1)), til: iso(new Date(å - 1, 11, 31)) },
  ];
}

const norsk = (d) => d.split("-").reverse().join(".");

// ── føringer ────────────────────────────────────────────────────────────────
// Det samme regnestykket som i regnearket for avansemetoden: først varesalget
// fordelt på konto, så marginen på kortene flyttet over til avgiftspliktig.
// Utførsel føres for seg og er ikke med i avanseberegningen.
const UTFORSEL_KONTO = 3150;
const tilØre = (kr) => Math.round((parseFloat(String(kr).replace(/\s/g, "").replace(",", ".")) || 0) * 100);

function Foringer({ sum, fra, til }) {
  const nøkkel = `kjop:${fra}:${til}`;
  const [kjøp, setKjøp] = useState("");
  // Husker tallet for perioden i denne nettleseren, så det står der neste gang.
  useEffect(() => {
    try { setKjøp(localStorage.getItem(nøkkel) || ""); } catch { setKjøp(""); }
  }, [nøkkel]);
  const endre = (v) => {
    setKjøp(v);
    try { localStorage.setItem(nøkkel, v); } catch {}
  };

  const medMva = sum.med_mva_ore;            // frakt og forseglede produkter, inkl. mva
  const mvaMed = sum.herav_mva_ore;
  const kort = sum.uten_mva_ore;             // kort i Norge, avansemetoden
  const utf = sum.utforsel_ore || 0;         // sendt til utlandet
  const bank = sum.totalt_ore;
  const innkjøp = tilØre(kjøp);
  const grunnlag = kort - innkjøp;
  const avanseMva = Math.round(grunnlag / 5);

  const Tabell = ({ linjer }) => (
    <table style={{ maxWidth: 560, marginBottom: 6 }}>
      <thead>
        <tr><th style={{ width: 70 }}>Konto</th><th></th><th className="h">Debet</th><th className="h">Kredit</th></tr>
      </thead>
      <tbody>
        {linjer.filter((l) => l.d || l.k).map((l) => (
          <tr key={l.konto + l.tekst}>
            <td className="kode">{l.konto}</td>
            <td className="dempet">{l.tekst}</td>
            <td className="h tall">{l.d ? kroner(l.d) : ""}</td>
            <td className="h tall">{l.k ? kroner(l.k) : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div style={{ margin: "4px 0 22px", paddingTop: 14, borderTop: "1px solid var(--strek)" }}>
      <h4 style={{ margin: "0 0 8px" }}>Føringer {norsk(fra)}–{norsk(til)}</h4>
      <label className="rad-flex" style={{ gap: 8, marginBottom: 14 }}>
        Kjøp i perioden
        <input type="text" inputMode="decimal" value={kjøp} placeholder="0" onChange={(e) => endre(e.target.value)}
          style={{ width: 120, textAlign: "right" }} />
        <span className="dempet">kr, innkjøpte brukte kort</span>
      </label>

      <div className="dempet" style={{ fontSize: 13, marginBottom: 4 }}>1. Varesalg</div>
      <Tabell linjer={[
        { konto: 1920, tekst: "Bank, alt som kom inn", d: bank },
        { konto: 3000, tekst: "Frakt og forseglede produkter, uten mva", k: medMva - mvaMed },
        { konto: 2700, tekst: "Utgående mva 25 %", k: mvaMed },
        { konto: 3100, tekst: "Kort, avansemetoden", k: kort },
        { konto: UTFORSEL_KONTO, tekst: "Utførsel til utlandet, mva-kode 52", k: utf },
      ]} />

      <div className="dempet" style={{ fontSize: 13, margin: "12px 0 4px" }}>2. Avansemetoden</div>
      <table style={{ maxWidth: 560, marginBottom: 6 }}>
        <tbody>
          <tr><td>Salg (3100)</td><td className="h tall">{kroner(kort)}</td></tr>
          <tr><td>Kjøp</td><td className="h tall">− {kroner(innkjøp)}</td></tr>
          <tr><td><b>Grunnlag for mva</b></td><td className="h tall"><b>{kroner(grunnlag)}</b></td></tr>
          <tr><td className="dempet" style={{ paddingLeft: 24 }}>herav mva (en femtedel)</td><td className="h tall dempet">{kroner(Math.max(0, avanseMva))}</td></tr>
        </tbody>
      </table>
      {grunnlag > 0 ? (
        <Tabell linjer={[
          { konto: 3100, tekst: "Marginen flyttes ut", d: grunnlag },
          { konto: 3000, tekst: "Margin uten mva", k: grunnlag - avanseMva },
          { konto: 2700, tekst: "Utgående mva 25 %", k: avanseMva },
        ]} />
      ) : (
        <p className="dempet" style={{ margin: "4px 0" }}>
          Kjøpet er like stort som eller større enn salget, så det er ingen margin å føre mva av i perioden.
          Et negativt grunnlag kan normalt tas med til neste termin — avklar med regnskapsføreren.
        </p>
      )}
      {utf !== 0 && (
        <p className="dempet" style={{ fontSize: 12.5, margin: "8px 0 0" }}>
          Utførsel ({kroner(utf)}) er sendt til utlandet, fritatt for mva og holdt utenfor avanseberegningen.
          Konto {UTFORSEL_KONTO} må opprettes i Visma og kobles til mva-kode 52.
        </p>
      )}
    </div>
  );
}

export default function Rapporter({ onFeil }) {
  const valg = forvalg();
  const [fra, setFra] = useState(valg[1].fra);
  const [til, setTil] = useState(valg[1].til);
  const [rapport, setRapport] = useState(null);
  const [henter, setHenter] = useState(false);
  const [laster, setLaster] = useState("");

  const gyldig = fra && til && fra <= til;

  useEffect(() => {
    if (!gyldig) return;
    let avbrutt = false;
    setHenter(true);
    api
      .salgsrapport(fra, til)
      .then((r) => !avbrutt && setRapport(r))
      .catch((e) => !avbrutt && onFeil(e))
      .finally(() => !avbrutt && setHenter(false));
    return () => {
      avbrutt = true;
    };
  }, [fra, til]);

  async function pdf(type) {
    setLaster(type);
    try {
      const navn = type === "oppsummering" ? "salgsoppsummering" : "salgsliste";
      await lastNedPdf(`/api/admin/rapporter/salg.pdf?fra=${fra}&til=${til}&type=${type}`, `${navn}_${fra}_${til}.pdf`);
    } catch (e) {
      onFeil(e);
    } finally {
      setLaster("");
    }
  }

  const sum = rapport?.sum;

  return (
    <div className="panel">
      <header>
        <h3>Salgsrapport</h3>
      </header>
      <div className="krop">
        <div className="rad-flex" style={{ marginBottom: 10 }}>
          <label className="rad-flex" style={{ gap: 6 }}>
            Fra
            <input type="date" value={fra} onChange={(e) => setFra(e.target.value)} />
          </label>
          <label className="rad-flex" style={{ gap: 6 }}>
            Til
            <input type="date" value={til} onChange={(e) => setTil(e.target.value)} />
          </label>
          {!gyldig && <span style={{ color: "var(--feil)" }}>Fra-datoen må være før til-datoen.</span>}
        </div>
        <div className="rad-flex" style={{ marginBottom: 16 }}>
          {valg.map((v) => (
            <button
              key={v.navn}
              className="knapp liten"
              aria-pressed={fra === v.fra && til === v.til}
              style={fra === v.fra && til === v.til ? { borderColor: "var(--aksent)", color: "var(--aksent)" } : undefined}
              onClick={() => {
                setFra(v.fra);
                setTil(v.til);
              }}
            >
              {v.navn}
            </button>
          ))}
        </div>

        {sum && gyldig && (
          <>
            <table style={{ maxWidth: 460, marginBottom: 16 }}>
              <tbody>
                <tr>
                  <td>Salg med mva <span className="dempet">(frakt, inkl. 25 % mva)</span></td>
                  <td className="h tall">{kroner(sum.med_mva_ore)}</td>
                </tr>
                <tr>
                  <td className="dempet" style={{ paddingLeft: 24 }}>herav mva</td>
                  <td className="h tall dempet">{kroner(sum.herav_mva_ore)}</td>
                </tr>
                <tr>
                  <td>Salg uten mva <span className="dempet">(kort, avansemetoden)</span></td>
                  <td className="h tall">{kroner(sum.uten_mva_ore)}</td>
                </tr>
                {sum.utforsel_ore !== 0 && (
                  <tr>
                    <td>Utførsel <span className="dempet">(sendt til utlandet, fritatt, ikke i avansemetoden)</span></td>
                    <td className="h tall">{kroner(sum.utforsel_ore)}</td>
                  </tr>
                )}
                <tr>
                  <td><b>Totalt</b> <span className="dempet">· {rapport.rader.length} salg</span></td>
                  <td className="h tall"><b>{kroner(sum.totalt_ore)}</b></td>
                </tr>
              </tbody>
            </table>

            <Foringer sum={sum} fra={fra} til={til} />

            <div className="rad-flex" style={{ marginBottom: 18 }}>
              <button className="knapp primar" disabled={!!laster} onClick={() => pdf("oppsummering")}>
                {laster === "oppsummering" ? "Lager PDF…" : "Oppsummering (PDF)"}
              </button>
              <button className="knapp" disabled={!!laster} onClick={() => pdf("liste")}>
                {laster === "liste" ? "Lager PDF…" : "Salgsliste (PDF)"}
              </button>
              <span className="dempet">
                {norsk(fra)}–{norsk(til)}. Oppsummeringen er bilaget; salgslisten viser hvert salg.
              </span>
            </div>

            {rapport.rader.length ? (
              <div style={{ maxHeight: 420, overflow: "auto", border: "1px solid var(--strek)", borderRadius: 6 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Dato</th>
                      <th>Ordrenr</th>
                      <th>Kunde</th>
                      <th className="h">Uten mva</th>
                      <th className="h">Mva</th>
                      <th className="h">Sum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rapport.rader.map((r) => (
                      <tr key={r.ordrenr}>
                        <td className="tall">{norsk(r.dato)}</td>
                        <td className="kode">{r.ordrenr}</td>
                        <td>{r.kunde}</td>
                        <td className="h tall">{kroner(r.eks_mva_ore)}</td>
                        <td className="h tall">{kroner(r.mva_ore)}</td>
                        <td className="h tall">{kroner(r.sum_ore)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="dempet" style={{ margin: 0 }}>
                {henter
                  ? "Henter…"
                  : "Ingen salg i perioden. Salgene kommer hit når kassen i den nye butikken er i drift."}
              </p>
            )}
          </>
        )}
        {!sum && gyldig && <p className="dempet">Henter…</p>}
      </div>
    </div>
  );
}
