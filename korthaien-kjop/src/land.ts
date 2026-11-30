// Land kunden kan få varer sendt til, og hvilken fraktsone de hører til.
// Samme liste finnes i admin/src/land.js for kassen; endres den ene, endre
// den andre.
export type Sone = "NO" | "NORDEN" | "EUROPA" | "VERDEN";
export const SONER: Sone[] = ["NO", "NORDEN", "EUROPA", "VERDEN"];

const NORDEN = ["SE", "DK", "FI", "IS", "AX", "FO", "GL"];
const EUROPA = [
  "AT", "BE", "BG", "CH", "CY", "CZ", "EE", "ES", "FR", "GR", "HR", "HU", "IE", "IT",
  "LI", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SI", "SK",
];
// Tyskland er utelatt: fra 1. november 2026 må avsender betale tysk moms og
// toll på forhånd (DDP), og det kan bare bestilles manuelt på posten.no.
// USA er utelatt: Brevpakke Utland går ikke dit, og reglene for småpakker er
// uklare. Målet er at alle land i lista kan sendes med «Print lapp».
// Storbritannia er utelatt med vilje: selger du til britiske forbrukere for
// £135 eller mindre, må du registrere deg for britisk mva fra første salg.
const VERDEN = ["CA", "AU", "NZ", "JP", "KR", "SG", "HK", "TW", "IL", "AE", "MX", "BR", "ZA"];

export const LAND = ["NO", ...NORDEN, ...EUROPA, ...VERDEN];

export function soneFor(land: string | null | undefined): Sone {
  const l = String(land || "NO").toUpperCase();
  if (l === "NO") return "NO";
  if (NORDEN.includes(l)) return "NORDEN";
  if (EUROPA.includes(l)) return "EUROPA";
  return "VERDEN";
}

// Vipps tar bare norske kroner fra norske kunder her. MobilePay i Danmark og
// Finland går i deres egen valuta, og er ikke satt opp.
export const vippsFor = (land: string | null | undefined) => soneFor(land) === "NO";
