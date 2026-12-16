# 0002 – Kortrekkefølgen eies av serveren og sammenlignes tegn for tegn

**Status:** Vedtatt, 16. desember 2026

## Kontekst

Kortrekkefølgen (se GLOSSARY.md) sto fire steder: som SQL i `orders.ts`,
som JS-sortering før lagring i `lagOrdre`, og som egen sortering i kurven i
`kunde/src/api.js`. SQL sammenligner tekst tegn for tegn; de to andre brukte
norsk alfabetisk (`localeCompare("nb")`). «Kozilek's Return» og «Kozilek,
Butcher of Truth» kom derfor i ulik rekkefølge i kurven og på kvitteringen,
og kunden sorterte bunken etter kurven.

## Beslutning

- Regelen bor i `src/rekkefolge.ts`, i to former som en test holder like:
  `KJØP_SORTERING` til ORDER BY og `rekkefølgeNøkkel` til sortering i kode.
- Hvert tilbud fra serveren har med seg `rekkefolge`. Kurven sorterer bare
  på den, og har ingen egen kopi av regelen.
- Tekst sammenlignes tegn for tegn, slik databasen gjør. Da blir lister som
  allerede er sendt til kunder (kvittering, e-post, pakkeliste) uendret; det
  er kurven som har flyttet seg.
- Tilstand (NM, EX, VG, G) er lagt til sist i ORDER BY, så to linjer for samme
  kort alltid står i samme rekkefølge.

## Valgt bort

Norsk alfabetisk sortering overalt. Turso/SQLite kan ikke sortere slik i
databasen, så alle lister måtte vært sortert i kode etter lesing, og
rekkefølgen på eksisterende kvitteringer ville endret seg.

## Konsekvenser

Kort med apostrof, komma eller tegn som Æ sorteres etter tegnkoden, ikke slik
en ordbok ville gjort. Det gjelder like mye overalt, og det er det som teller
for kunden som legger bunken.
