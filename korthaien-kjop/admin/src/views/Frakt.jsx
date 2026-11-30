import { useState, useEffect } from "react";
import { api, kroner } from "../api.js";
import { SONENAVN } from "../land.jsx";

// Hvilke land et alternativ vises for i kassen. Kunden ser bare dem som
// passer landet hen har valgt.
const SONER = ["NO", "NORDEN", "EUROPA", "VERDEN"];
// Frakt i Norge har 25 % mva. Til utlandet er frakten eksport og uten mva.
// Gjelder et alternativ begge, er det mva bare når kunden er i Norge.
function MvaCelle({ ore, soner }) {
  const z = soner?.length ? soner : ["NO"];
  if (!z.includes("NO")) return <span>0 <span style={{ fontSize: 11.5 }}>(utland)</span></span>;
  if (z.length > 1) return <span>{kroner(mvaAv(ore))} <span style={{ fontSize: 11.5 }}>(i Norge)</span></span>;
  return kroner(mvaAv(ore));
}

function SoneValg({ verdi, onEndre }) {
  const v = verdi?.length ? verdi : ["NO"];
  return (
    <div className="rad-flex" style={{ gap: 8, flexWrap: "wrap", fontSize: 12.5 }}>
      {SONER.map((z) => (
        <label key={z} className="rad-flex" style={{ gap: 3 }}>
          <input type="checkbox" checked={v.includes(z)}
            onChange={() => onEndre(v.includes(z) ? v.filter((x) => x !== z) : [...v, z])} />
          {SONENAVN[z]}
        </label>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FRAKT
// ─────────────────────────────────────────────────────────────────────────────
// Alternativene kunden velger mellom i kassen. Prisene ligger her og ikke i
// koden, fordi Posten endrer dem og du skal slippe en utrulling for å rette
// et tall.
//
// Kunden velger fritt — vi tvinger ingen over på sporing, heller ikke på
// dyre ordrer. Men forsikringsgrensen vises, så valget er opplyst.

// Beløp oppgis i kroner og lagres i øre. Alt annet i systemet er i øre, og
// det skal ikke snike seg inn et sted der det ikke er det.
const tilØre = (kr) => Math.round((parseFloat(String(kr).replace(",", ".")) || 0) * 100);
const tilKr = (ore) => (ore === null || ore === undefined ? "" : String(ore / 100));

// Frakt selges med ordinær moms, 25 %, og prisen du skriver er inkludert
// moms. Momsen er da en femtedel av prisen — samme regel som rapportene.
const mvaAv = (ore) => Math.round((Number(ore) || 0) / 5);

const TOM = { navn: "", pris_kr: "", forsikret_kr: "", maks_kr: "", beskrivelse: "", sortering: 0, soner: ["NO"] };

export default function Frakt({ onFeil, onMelding }) {
  return (
    <>
      <Fraktalternativer onFeil={onFeil} onMelding={onMelding} />
      <Bring onFeil={onFeil} onMelding={onMelding} />
      <Foretaket onFeil={onFeil} onMelding={onMelding} />
      <TixPris onFeil={onFeil} onMelding={onMelding} />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FORETAKET OG RETUR
// ─────────────────────────────────────────────────────────────────────────────
// Returssiden i butikken skrives av disse feltene. Et organisasjonsnummer som
// står i koden er et som ingen finner den dagen det skal rettes — og dette er
// opplysninger loven krever at kunden ser, så de skal ikke ligge et sted som
// krever en utrulling.
//
// Hvem som betaler returfrakten er et valg loven lar deg ta, men bare hvis du
// sier det på forhånd. Sier du ingenting, må du dekke den selv. Derfor er
// valget her, og teksten på returssiden følger det du velger.
function Foretaket({ onFeil, onMelding }) {
  const [s, setS] = useState(null);
  const [lagrer, setLagrer] = useState(false);

  useEffect(() => {
    api.innstillinger().then(setS).catch(onFeil);
  }, []);

  const endre = (felt, verdi) => setS((f) => ({ ...f, [felt]: verdi }));

  async function lagre() {
    setLagrer(true);
    try {
      setS(await api.lagreInnstillinger(s));
      onMelding("Lagret. Returssiden i butikken er oppdatert.");
    } catch (e) {
      onFeil(e);
    } finally {
      setLagrer(false);
    }
  }

  if (!s) return null;

  return (
    <div className="panel">
      <header><h3>Foretaket og retur</h3></header>
      <div className="krop">
        <p className="dempet" style={{ marginTop: 0 }}>
          Dette står på «Retur og angrerett» i butikken. Loven krever at kunden
          ser hvem selgeren er og hvor varen skal returneres, så feltene står
          her og ikke i koden.
        </p>

        <Felt navn="Registrert foretaksnavn">
          <input
            type="text" value={s.firmanavn || ""} style={{ width: 320 }}
            onChange={(e) => endre("firmanavn", e.target.value)}
          />
        </Felt>
        <Felt navn="Organisasjonsnummer">
          <input
            type="text" inputMode="numeric" value={s.org_nr || ""} style={{ width: 140 }}
            onChange={(e) => endre("org_nr", e.target.value)}
          />
        </Felt>
        <Felt navn="Returfrakten betales av">
          <select value={s.retur_frakt || "kunde"} onChange={(e) => endre("retur_frakt", e.target.value)}>
            <option value="kunde">Kunden</option>
            <option value="butikk">Korthaien</option>
          </select>
        </Felt>
        <p className="dempet">
          Velger du «Kunden», må det stå på returssiden før kjøpet — og det
          gjør det. Står det ingenting, er det du som må dekke frakten.
        </p>

        <Felt navn="Returadresse">
          <span className="dempet" style={{ whiteSpace: "pre-line" }}>
            {s.ship_to?.trim() || "— ikke lagt inn —"}
          </span>
        </Felt>
        <p className="dempet">
          Samme adresse som kunden sender salgskort til. Den endres under
          fanen <b>Innkjøp</b>, slik at det bare finnes én adresse å holde
          oppdatert.
        </p>

        <div className="rad-flex" style={{ marginTop: 4 }}>
          <button className="knapp primar" onClick={lagre} disabled={lagrer}>
            {lagrer ? "Lagrer…" : "Lagre"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// BRING
// ─────────────────────────────────────────────────────────────────────────────
// Avsenderen som står på fraktetikettene, og testmodus. API-nøkkelen ligger
// på Render og vises aldri her.
function Bring({ onFeil, onMelding }) {
  const [s, setS] = useState(null);
  const [status, setStatus] = useState(null);
  const [lagrer, setLagrer] = useState(false);
  const [frakt, setFrakt] = useState([]);
  useEffect(() => {
    api.innstillinger().then(setS).catch(onFeil);
    api.bringStatus().then(setStatus).catch(() => setStatus({ konfigurert: false }));
    api.frakt().then((r) => setFrakt((r.alternativer || r || []).filter((f) => f.aktiv !== 0))).catch(() => {});
  }, []);
  async function kobl(f, produkt) {
    try {
      await api.koblBring(f.id, produkt);
      setFrakt((l) => l.map((x) => (x.id === f.id ? { ...x, bring_produkt: produkt || null } : x)));
      onMelding(produkt ? `«${f.navn}» lager nå Bring-lapp.` : `«${f.navn}» er ikke koblet til Bring.`);
    } catch (e) {
      onFeil(e);
    }
  }
  const endre = (felt, verdi) => setS((f) => ({ ...f, [felt]: verdi }));
  async function lagre() {
    setLagrer(true);
    try {
      const felt = ["avsender_navn", "avsender_adresse", "avsender_postnr", "avsender_poststed", "avsender_telefon", "avsender_epost", "bring_test"];
      setS(await api.lagreInnstillinger(Object.fromEntries(felt.map((k) => [k, s[k]]))));
      onMelding("Lagret.");
    } catch (e) {
      onFeil(e);
    } finally {
      setLagrer(false);
    }
  }
  if (!s || !status) return null;
  const tekst = (felt, bredde = 260, ph = "") => (
    <input type="text" value={s[felt] || ""} placeholder={ph} style={{ width: bredde }} onChange={(e) => endre(felt, e.target.value)} />
  );
  return (
    <div className="panel">
      <header><h3>Bring</h3></header>
      <div className="krop">
        {!status.konfigurert ? (
          <p className="dempet" style={{ marginTop: 0 }}>
            Ikke koblet til. Legg inn MYBRING_UID, MYBRING_API_KEY og MYBRING_KUNDENR på Render.
          </p>
        ) : status.feil ? (
          <div className="varsel" style={{ marginTop: 0 }}>Koblet til, men Bring svarte: {status.feil}</div>
        ) : (
          <p className="dempet" style={{ marginTop: 0 }}>
            Koblet til kundenummer {status.kundenr}. Avtalen gir: {status.produkter.map((p) => p.navn).join(", ") || "ingen produkter"}.
          </p>
        )}
        <Felt navn="Testmodus">
          <label className="rad-flex" style={{ gap: 6 }}>
            <input type="checkbox" checked={s.bring_test !== false} onChange={(e) => endre("bring_test", e.target.checked)} />
            <span>Etiketter er test — ingen ekte sending og ingen faktura</span>
          </label>
        </Felt>
        <Felt navn="Avsender">{tekst("avsender_navn", 260, s.firmanavn || "Korthaien")}</Felt>
        <Felt navn="Adresse">{tekst("avsender_adresse")}</Felt>
        <Felt navn="Postnummer og sted">
          <span className="rad-flex" style={{ gap: 6 }}>{tekst("avsender_postnr", 70)}{tekst("avsender_poststed", 180)}</span>
        </Felt>
        <Felt navn="Telefon">{tekst("avsender_telefon", 160)}</Felt>
        <Felt navn="E-post">{tekst("avsender_epost")}</Felt>
        <button className="knapp primar" onClick={lagre} disabled={lagrer}>{lagrer ? "Lagrer…" : "Lagre"}</button>

        {status.konfigurert && frakt.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Hvilken lapp for hvilken fraktmåte</div>
            <p className="dempet" style={{ marginTop: 0, fontSize: 13, maxWidth: "70ch" }}>
              «Print lapp» på salgsordren lager lappen for produktet fraktmåten er koblet til. Fraktmåter uten kobling
              (for eksempel de norske du kjøper på posten.no) får ingen knapp.
            </p>
            <table style={{ maxWidth: 560 }}>
              <tbody>
                {frakt.map((f) => (
                  <tr key={f.id}>
                    <td>{f.navn}<div className="dempet" style={{ fontSize: 12 }}>{(f.soner || ["NO"]).map((z) => SONENAVN[z]).join(", ")}</div></td>
                    <td>
                      <select value={f.bring_produkt || ""} onChange={(e) => kobl(f, e.target.value)}>
                        <option value="">Ingen (posten.no)</option>
                        {(status.produkter || []).map((p) => <option key={p.id} value={p.id}>{p.navn}</option>)}
                        {f.bring_produkt && !(status.produkter || []).some((p) => p.id === f.bring_produkt) && (
                          <option value={f.bring_produkt}>{f.bring_produkt}</option>
                        )}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Felt({ navn, children }) {
  return (
    <div className="rad-flex" style={{ alignItems: "baseline", gap: 12, marginBottom: 10 }}>
      <div className="dempet" style={{ width: 210, flex: "none", fontSize: 13 }}>{navn}</div>
      {children}
    </div>
  );
}

function Fraktalternativer({ onFeil, onMelding }) {
  const [alternativer, setAlternativer] = useState(null);
  const [ny, setNy] = useState(TOM);
  const [redigerer, setRedigerer] = useState(null);
  const [jobber, setJobber] = useState(false);

  async function last() {
    try {
      const r = await api.frakt();
      setAlternativer(r.alternativer || []);
    } catch (e) {
      onFeil(e);
    }
  }
  useEffect(() => {
    last();
  }, []);

  async function leggTil() {
    if (!ny.navn.trim()) return;
    setJobber(true);
    try {
      await api.leggTilFrakt({
        navn: ny.navn,
        pris_ore: tilØre(ny.pris_kr),
        // Tomt felt betyr uten sporing og forsikring. Det er noe annet enn
        // «forsikret for null kroner», og skillet må overleve helt til kassen.
        forsikret_ore: String(ny.forsikret_kr).trim() === "" ? null : tilØre(ny.forsikret_kr),
        maks_ore: String(ny.maks_kr ?? "").trim() === "" ? null : tilØre(ny.maks_kr),
        beskrivelse: ny.beskrivelse,
        sortering: Number(ny.sortering) || 0,
        soner: ny.soner,
      });
      setNy(TOM);
      await last();
      onMelding("Fraktalternativet er lagt til.");
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  async function lagre(f) {
    setJobber(true);
    try {
      await api.endreFrakt(f.id, {
        navn: f.navn,
        pris_ore: tilØre(f.pris_kr),
        forsikret_ore: String(f.forsikret_kr).trim() === "" ? null : tilØre(f.forsikret_kr),
        maks_ore: String(f.maks_kr ?? "").trim() === "" ? null : tilØre(f.maks_kr),
        beskrivelse: f.beskrivelse,
        sortering: Number(f.sortering) || 0,
        aktiv: f.aktiv !== 0,
        soner: f.soner,
      });
      setRedigerer(null);
      await last();
      onMelding("Lagret.");
    } catch (e) {
      onFeil(e);
    } finally {
      setJobber(false);
    }
  }

  async function slåAv(f) {
    if (!confirm(`Slå av «${f.navn}»? Den forsvinner fra kassen, men blir stående her.`)) return;
    try {
      await api.slåAvFrakt(f.id);
      await last();
    } catch (e) {
      onFeil(e);
    }
  }

  if (!alternativer) return <p className="dempet">Henter fraktalternativer…</p>;

  return (
    <>
      <div className="panel">
        <header><h3>Fraktalternativer</h3></header>
        <div className="krop">
          <p className="dempet" style={{ margin: "0 0 4px" }}>
            Dette er det kunden velger mellom i kassen, i rekkefølgen under.
            Kunden velger fritt — vi tvinger ingen over på sporing — men
            forsikringsgrensen vises, så valget er opplyst.
          </p>
          <p className="dempet" style={{ margin: "0 0 4px" }}>
            Prisen er <b>inkludert 25 % mva</b>. Momsen regnes ut av seg selv —
            en femtedel av prisen — og føres på frakten i salgsrapportene.
            Kortene selges etter avansemetoden og har ingen mva på kvitteringen.
          </p>
          <p className="dempet" style={{ margin: "0 0 4px" }}>
            «Maks ordre» skjuler alternativet når kortene er verdt mer — for eksempel brev
            over 1 000 kr, så kunden må velge pakke. «Gjelder for» styrer hvilke land alternativet vises for. Til utlandet er
            frakten eksport og uten norsk mva; rapportene fører den slik av seg selv.
          </p>
          <p className="dempet" style={{ margin: 0 }}>
            Tomt forsikringsfelt betyr uten sporing og forsikring. Det er noe
            annet enn null kroner, og kassen sier det ulikt.
          </p>
        </div>

        <table>
          <thead>
            <tr>
              <th style={{ width: 60 }}>Rekke</th>
              <th>Navn</th>
              <th className="h" style={{ width: 90 }}>Pris</th>
              <th className="h" style={{ width: 110 }}>Herav mva</th>
              <th className="h" style={{ width: 130 }}>Forsikret til</th>
              <th className="h" style={{ width: 110 }}>Maks ordre</th>
              <th>Merknad</th>
              <th>Gjelder for</th>
              <th style={{ width: 150 }}></th>
            </tr>
          </thead>
          <tbody>
            {alternativer.map((f) =>
              redigerer?.id === f.id ? (
                <tr key={f.id}>
                  <td>
                    <input
                      type="number" value={redigerer.sortering}
                      onChange={(e) => setRedigerer({ ...redigerer, sortering: e.target.value })}
                      style={{ width: 54 }}
                    />
                  </td>
                  <td>
                    <input
                      type="text" value={redigerer.navn}
                      onChange={(e) => setRedigerer({ ...redigerer, navn: e.target.value })}
                      style={{ width: "100%" }}
                    />
                  </td>
                  <td className="h">
                    <input
                      type="text" inputMode="decimal" value={redigerer.pris_kr}
                      onChange={(e) => setRedigerer({ ...redigerer, pris_kr: e.target.value })}
                      style={{ width: 78, textAlign: "right" }}
                    />
                  </td>
                  <td className="h tall dempet"><MvaCelle ore={tilØre(redigerer.pris_kr)} soner={redigerer.soner} /></td>
                  <td className="h">
                    <input
                      type="text" inputMode="decimal" value={redigerer.forsikret_kr}
                      placeholder="ingen"
                      onChange={(e) => setRedigerer({ ...redigerer, forsikret_kr: e.target.value })}
                      style={{ width: 96, textAlign: "right" }}
                    />
                  </td>
                  <td className="h">
                    <input
                      type="text" inputMode="decimal" value={redigerer.maks_kr ?? ""}
                      placeholder="ingen"
                      onChange={(e) => setRedigerer({ ...redigerer, maks_kr: e.target.value })}
                      style={{ width: 86, textAlign: "right" }}
                    />
                  </td>
                  <td>
                    <input
                      type="text" value={redigerer.beskrivelse || ""}
                      onChange={(e) => setRedigerer({ ...redigerer, beskrivelse: e.target.value })}
                      style={{ width: "100%" }}
                    />
                  </td>
                  <td><SoneValg verdi={redigerer.soner} onEndre={(v) => setRedigerer({ ...redigerer, soner: v })} /></td>
                  <td>
                    <button className="knapp liten primar" disabled={jobber} onClick={() => lagre(redigerer)}>
                      Lagre
                    </button>
                    <button className="knapp liten" onClick={() => setRedigerer(null)} style={{ marginLeft: 6 }}>
                      Avbryt
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={f.id} style={{ opacity: f.aktiv ? 1 : 0.5 }}>
                  <td className="dempet">{f.sortering}</td>
                  <td>
                    {f.navn}
                    {!f.aktiv && <span className="merkelapp m-av" style={{ marginLeft: 8 }}>av</span>}
                  </td>
                  <td className="h tall">{kroner(f.pris_ore)}</td>
                  <td className="h tall dempet"><MvaCelle ore={f.pris_ore} soner={f.soner} /></td>
                  <td className="h tall">
                    {f.forsikret_ore === null
                      ? <span className="dempet">ingen</span>
                      : kroner(f.forsikret_ore)}
                  </td>
                  <td className="h tall">
                    {f.maks_ore == null ? <span className="dempet">ingen</span> : kroner(f.maks_ore)}
                  </td>
                  <td className="dempet">{f.beskrivelse || "—"}</td>
                  <td className="dempet" style={{ fontSize: 12.5 }}>{(f.soner || ["NO"]).map((z) => SONENAVN[z]).join(", ")}</td>
                  <td>
                    <button
                      className="knapp handling"
                      style={{ marginLeft: 0 }}
                      onClick={() =>
                        setRedigerer({
                          ...f,
                          pris_kr: tilKr(f.pris_ore),
                          forsikret_kr: tilKr(f.forsikret_ore),
                          maks_kr: tilKr(f.maks_ore),
                        })
                      }
                    >
                      Endre
                    </button>
                    {f.aktiv === 1 && (
                      <button className="knapp handling" onClick={() => slåAv(f)}>
                        Slå av
                      </button>
                    )}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>

        {!alternativer.length && (
          <div className="tom">
            <b>Ingen fraktalternativer ennå</b>
            Legg inn de du bruker under, så står de klare når kassen bygges.
          </div>
        )}
      </div>

      <div className="panel">
        <header><h3>Nytt alternativ</h3></header>
        <div className="krop">
          <div className="rad-flex" style={{ alignItems: "flex-end", gap: 14 }}>
            <label>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Navn</div>
              <input
                type="text" value={ny.navn} placeholder="Liten norgespakke"
                onChange={(e) => setNy({ ...ny, navn: e.target.value })}
                style={{ width: 200 }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Pris kr</div>
              <input
                type="text" inputMode="decimal" value={ny.pris_kr} placeholder="80"
                onChange={(e) => setNy({ ...ny, pris_kr: e.target.value })}
                style={{ width: 80, textAlign: "right" }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Forsikret til kr</div>
              <input
                type="text" inputMode="decimal" value={ny.forsikret_kr} placeholder="ingen"
                onChange={(e) => setNy({ ...ny, forsikret_kr: e.target.value })}
                style={{ width: 110, textAlign: "right" }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Maks ordre kr</div>
              <input
                type="text" inputMode="decimal" value={ny.maks_kr} placeholder="ingen"
                onChange={(e) => setNy({ ...ny, maks_kr: e.target.value })}
                style={{ width: 100, textAlign: "right" }}
              />
            </label>
            <label style={{ flex: 1, minWidth: 160 }}>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Merknad</div>
              <input
                type="text" value={ny.beskrivelse} placeholder="Uten sporing"
                onChange={(e) => setNy({ ...ny, beskrivelse: e.target.value })}
                style={{ width: "100%" }}
              />
            </label>
            <label>
              <div className="dempet" style={{ fontSize: 12, marginBottom: 3 }}>Rekke</div>
              <input
                type="number" value={ny.sortering}
                onChange={(e) => setNy({ ...ny, sortering: e.target.value })}
                style={{ width: 60 }}
              />
            </label>
            <button className="knapp primar" disabled={jobber || !ny.navn.trim()} onClick={leggTil}>
              Legg til
            </button>
          </div>
          <div className="rad-flex" style={{ gap: 10, marginTop: 10, alignItems: "center" }}>
            <span className="dempet" style={{ fontSize: 12 }}>Gjelder for</span>
            <SoneValg verdi={ny.soner} onEndre={(v) => setNy({ ...ny, soner: v })} />
          </div>
        </div>
      </div>
    </>
  );
}

// Prisen på MTGO-tix, i butikkreditt. Står på «Selg MTGO-tix» i butikken.
function TixPris({ onFeil, onMelding }) {
  const [kr, setKr] = useState(null);
  const [lagrer, setLagrer] = useState(false);
  useEffect(() => {
    api.innstillinger().then((s) => setKr(tilKr(s.tix_kreditt_ore ?? 1000))).catch(onFeil);
  }, []);
  async function lagre() {
    setLagrer(true);
    try {
      const s = await api.lagreInnstillinger({ tix_kreditt_ore: tilØre(kr) });
      setKr(tilKr(s.tix_kreditt_ore));
      onMelding("Prisen på tix er lagret.");
    } catch (e) {
      onFeil(e);
    } finally {
      setLagrer(false);
    }
  }
  if (kr === null) return null;
  return (
    <div className="panel">
      <header><h3>MTGO-tix</h3></header>
      <div className="krop">
        <Felt navn="Butikkreditt per tix (kr)">
          <input type="text" inputMode="decimal" value={kr} onChange={(e) => setKr(e.target.value)} style={{ width: 90, textAlign: "right" }} />
          <button className="knapp primar" onClick={lagre} disabled={lagrer}>{lagrer ? "Lagrer…" : "Lagre"}</button>
        </Felt>
        <p className="dempet" style={{ marginBottom: 0 }}>
          Vises på «Selg MTGO-tix» i butikken, som også regner ut kreditten. Henvendelsene kommer
          på e-post. Når tix er byttet, legger du kreditten på kunden under Admin → Kreditt.
        </p>
      </div>
    </div>
  );
}
