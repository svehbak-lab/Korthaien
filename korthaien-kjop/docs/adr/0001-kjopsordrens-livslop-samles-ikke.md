# 0001 – Kjøpsordrens livsløp samles ikke i én modul

**Status:** Avvist forslag, 16. desember 2026

## Kontekst

Arkitekturgjennomgangen 16. desember 2026 foreslo å samle kjøpsordrens
tilstander og overganger (motta, gjøre opp, legge inn, åpne på nytt) i én
modul. I dag er de spredt mellom rutene i `server.ts`, `orders.ts`,
`lager.ts`, `quota.ts` og knappene i `admin/src/views/Ordrer.jsx`.

Gjennomgangen fant én feil der: en innlagt ordre som ble åpnet på nytt, kom
aldri inn på lager igjen. Den ble rettet for seg samme dag (`bokførOrdre`
ser på nettobeholdning, `holdKvoteIgjen`, `npm run lagerhull`).

## Beslutning

Livsløpet samles ikke nå. Flyten fungerer i praksis, og gjenåpning av en
oppgjort ordre skjer nesten aldri.

## Valgt bort

Under spørsmålsrunden ble disse reglene avklart. De ble ikke bygget, men
gjelder hvis forslaget tas opp igjen:

- Åpnes en ordre på nytt etter oppgjør, rettes kreditten med differansen ved
  nytt oppgjør – aldri under null. Er kreditten brukt, er resten butikkens tap.
- Endringer under kontroll før innlegging påvirker ikke kreditten.
- Oppgjør med innlimt Mystore-kode kan fjernes; alt gjøres opp som kreditt.
- Statusverdiene i databasen beholdes; koden bruker navnene i GLOSSARY.md.
- En innlagt ordre skal låses for linjeendringer.
- «Legg inn i beholdningen» skal bare være lov etter oppgjør.

## Konsekvenser

Kjente hull som står igjen: linjene på en innlagt ordre kan fortsatt endres
i Arkiv uten at lageret følger med, og legg inn + frigi kvote er to skriv,
ikke én transaksjon.
