// Land og fraktsoner for kassen. Samme liste som src/land.ts på serveren;
// endres den ene, endre den andre.
const NORDEN = ["SE", "DK", "FI", "IS", "AX", "FO", "GL"];
const EUROPA = [
  "AT", "BE", "BG", "CH", "CY", "CZ", "DE", "EE", "ES", "FR", "GB", "GR", "HR", "HU", "IE", "IT",
  "LI", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SI", "SK",
];
const VERDEN = ["US", "CA", "AU", "NZ", "JP", "KR", "SG", "HK", "TW", "IL", "AE", "MX", "BR", "ZA"];

export const SONENAVN = { NO: "Norge", NORDEN: "Norden", EUROPA: "Europa", VERDEN: "Resten av verden" };

export function soneFor(land) {
  const l = String(land || "NO").toUpperCase();
  if (l === "NO") return "NO";
  if (NORDEN.includes(l)) return "NORDEN";
  if (EUROPA.includes(l)) return "EUROPA";
  return "VERDEN";
}

let navn = null;
export function landnavn(kode) {
  try { navn ??= new Intl.DisplayNames(["nb"], { type: "region" }); return navn.of(kode); } catch { return kode; }
}

// Norge først, så Norden, så resten alfabetisk.
export function landvalg() {
  const alfa = (l) => [...l].sort((a, b) => landnavn(a).localeCompare(landnavn(b), "nb"));
  return ["NO", ...alfa(NORDEN), ...alfa([...EUROPA, ...VERDEN])];
}

export function LandVelger({ verdi, onEndre, ...rest }) {
  const valg = landvalg();
  return (
    <select value={verdi || "NO"} onChange={(e) => onEndre(e.target.value)} {...rest}>
      {valg.map((k) => (
        <option key={k} value={k}>{landnavn(k)}</option>
      ))}
    </select>
  );
}
