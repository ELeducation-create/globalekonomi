# Närvaro: PDF → Excel

Detta verktyg läser av **giltig** och **ogiltig frånvaro** per elev från en
PDF-fil (t.ex. en frånvarorapport från Skola24) och skriver in värdena på
**rätt rad** i en befintlig Excel-fil, där raden identifieras via elevens
namn.

## Installation

```bash
pip install -r attendance/requirements.txt
```

## Användning

```bash
python attendance/attendance_to_excel.py \
    --pdf narvarorapport.pdf \
    --excel elever.xlsx \
    --sheet Blad1 \
    --name-column A \
    --valid-column "Giltig frånvaro" \
    --invalid-column "Ogiltig frånvaro" \
    --dry-run
```

Kör alltid först med `--dry-run` för att kontrollera i terminalen att namn
och timmar tolkas rätt, innan du kör samma kommando utan `--dry-run` för att
faktiskt spara ändringarna i Excel-filen.

### Viktiga flaggor

| Flagga | Betydelse | Standard |
|---|---|---|
| `--pdf` | Sökväg till PDF-filen med närvarodata | *krävs* |
| `--excel` | Sökväg till Excel-filen som ska uppdateras | *krävs* |
| `--sheet` | Namn på bladet i Excel-filen | det aktiva bladet |
| `--header-row` | Radnummer där kolumnrubrikerna står | `1` |
| `--name-column` | Kolumnbokstav med elevnamn i Excel | `A` |
| `--valid-column` | Rubrik (eller bokstav) för giltig frånvaro | `Giltig frånvaro` |
| `--invalid-column` | Rubrik (eller bokstav) för ogiltig frånvaro | `Ogiltig frånvaro` |
| `--mode` | `overwrite` (ersätt) eller `add` (addera till befintligt värde) | `overwrite` |
| `--dry-run` | Visa resultat utan att spara filen | av |

Excel-filen måste redan ha kolumnerna "Giltig frånvaro" och "Ogiltig
frånvaro" (eller namn du anger via `--valid-column`/`--invalid-column`).
Om dina kolumner heter något annat, ange bara den exakta rubriktexten.

## Hur PDF:en tolkas

Skriptet försöker först hitta **tabeller** i PDF:en och läsa av kolumner
vars rubrik innehåller "giltig" respektive "ogiltig". De flesta
Skola24-liknande rapporter är uppbyggda så här och tolkas då exakt.

Om PDF:en inte innehåller några extraherbara tabeller (bara löptext)
faller skriptet tillbaka på att läsa varje textrad och leta efter mönster
som:

```
Anna Andersson   Giltig frånvaro: 3,5   Ogiltig frånvaro: 1,0
```

Tal tolkas i flera format:
- Decimaltal med komma eller punkt: `3,5` eller `3.5`
- Tid i timmar:minuter: `3:15` → tolkas som 3,25 timmar
- Streck (`-`) tolkas som `0`

## Namnmatchning

Namn jämförs oberoende av skiftläge och extra mellanslag, och hanterar
båda ordningarna:
- `Förnamn Efternamn`
- `Efternamn, Förnamn`

Om en elev i PDF:en inte hittar en exakt matchande rad i Excel-filen
provas en matchning på för- och efternamn separat. Om det fortfarande
inte går att hitta eleven rapporteras namnet som **omatchat** i
terminalen (och skriptet avslutas med felkod 2), utan att någon annan
rad påverkas.

Elever som förekommer flera gånger i PDF:en (t.ex. en rad per
lektionstillfälle) summeras automatiskt per elev innan värdena skrivs
till Excel.

## Om ditt PDF-format inte tolkas rätt

Eftersom skolsystemens rapporter kan se olika ut finns det två
tolkningsvägar inbyggda (tabell och fri text) i `attendance_to_excel.py`.
Kör med `--dry-run` och jämför utskriften mot PDF:en. Om tolkningen blir
fel, skicka ett exempel på PDF-filen (avidentifierad om det behövs) så
kan tolkningsreglerna (`parse_tables` / `parse_text` i
`attendance_to_excel.py`) justeras efter det exakta formatet.
