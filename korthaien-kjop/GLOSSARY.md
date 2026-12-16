# Ordliste

Begreper slik de brukes i koden og i samtaler om Korthaien. Nye begreper
føres inn her når vi blir enige om dem.

## Kjøpsordrer (kunden selger til Korthaien)

**Kortrekkefølge** – Rekkefølgen kunden skal legge bunken i, og som alle
lister over en kjøpsordre følger: sett, vanlige kort før foils, raritet
(mythic, rare, uncommon, common, resten), kortnavn, tilstand (NM, EX, VG, G).
Tekst sammenlignes tegn for tegn, slik databasen gjør, ikke norsk alfabetisk.
Regelen bor i `src/rekkefolge.ts`; kurven får den ferdig regnet fra serveren
som `rekkefolge` på hvert tilbud.

**Mottatt** – Konvolutten er kommet, og linjene kontrolleres. Rettinger her
ser kunden. Status `received`.

**Gjort opp** – Kunden har fått kreditten på kontoen sin. Status `stocked`
i databasen – navnet er fra tiden før overgangen, da det betydde «lagt inn i
Mystore».

**Kontroll før innlegging** – Etter oppgjøret teller du over og fordeler på
tilstander før kortene går på lager. Endringer her påvirker ikke kreditten,
og kunden ser dem ikke.

**Lagt inn** – Kortene er ført inn i lagerboken med «Legg inn i
beholdningen», og ordren slutter å holde kvoten. Ses på `kvote_frigitt_at`.

**Åpne på nytt** – En ordre som er gjort opp eller lagt inn, går tilbake til
venter. Er den lagt inn, motposteres kortene ut av lageret, og ordren holder
kvoten igjen til den legges inn på nytt.

**Lagerhull** – En kjøpsordre som ble åpnet på nytt etter innlegging før
feilen ble rettet 16. desember 2026: kortene er verken på lager eller
reservert. Finnes med `npm run lagerhull`.
