# Hemekonomi

Ett litet webbverktyg för att hålla koll på hemekonomin: klistra in
kontotransaktioner från Swedbank, lägg in kvitton från Kivra, och få en
automatisk kategoriserad översikt över inkomster och utgifter.

**Allt körs lokalt i din webbläsare.** Det finns ingen server och ingen
inloggning — transaktioner, kvitton och kategorier sparas i webbläsarens
`localStorage`/`IndexedDB` på din egen dator. Ingen finansiell data skickas
någonstans. Det betyder också att datan är knuten till just den
webbläsaren/datorn du använder — se avsnittet om säkerhetskopior nedan om du
vill flytta den eller ha en backup.

## Komma igång

Det behövs ingen installation:

1. Öppna `index.html` genom att dubbelklicka på filen (öppnas i din
   standardwebbläsare), eller lägg upp filerna på valfri webbhotell/GitHub
   Pages om du vill kunna nå den från flera enheter.
2. Klart. Börja i fliken **Transaktioner** eller **Kvitton**.

Filerna `index.html`, `style.css` och `app.js` hör ihop och måste ligga i
samma mapp.

## Transaktioner från Swedbank

1. Logga in på Swedbanks internetbank och öppna kontots transaktionslista.
2. Markera raderna du vill importera (datum, text och belopp) och kopiera
   (Ctrl/Cmd+C).
3. Klistra in i rutan under **Transaktioner → Klistra in från Swedbank**
   (Ctrl/Cmd+V) och klicka **Tolka data**.
4. Verktyget gissar automatiskt vilken kolumn som är datum, beskrivning,
   belopp och saldo. Kontrollera förhandsgranskningen — byt kolumntyp i
   rullistorna om något blivit fel — och klicka sedan **Importera
   transaktioner**.
5. Varje transaktion kategoriseras automatiskt utifrån nyckelord (t.ex.
   "ICA" → Mat & livsmedel). Du kan alltid ändra kategori direkt i tabellen
   efteråt, och dubbletter (samma datum + text + belopp) importeras aldrig
   två gånger.

Fungerar även med text kopierad från andra banker eller ett exporterat
kontoutdrag (CSV/Excel) — klistra bara in innehållet, verktyget känner av
tab, semikolon eller flera mellanslag som kolumnavskiljare.

## Kvitton från Kivra

Kivra har inget öppet API för privatpersoner, så automatisk hämtning av
kvitton är tyvärr inte möjlig i ett verktyg som detta. Så här gör du istället:

1. Öppna kvittot i Kivra-appen eller på kivra.com.
2. Markera och kopiera kvittotexten (butik, datum, totalbelopp), eller ladda
   ner kvittot som fil.
3. Gå till fliken **Kvitton**, klistra in texten i **Snabbinmatning** och
   klicka **Tolka text** — verktyget föreslår datum, butik och belopp utifrån
   texten. Kontrollera/justera fälten.
4. Bifoga gärna själva filen (PDF/bild) om du sparat en, så finns den kvar
   ihop med kvittot i verktyget.
5. Klicka **Spara kvitto**. Du kan också länka ett kvitto till en matchande
   banktransaktion i listan, så syns kopplingen tydligt.

## Kategorier

Under fliken **Kategorier** ser du alla kategorier och deras nyckelord.
Lägg till egna kategorier eller redigera nyckelorden så att autokategoriseringen
passar just dina vanor (t.ex. dina lokala butiker). Ändringar gäller direkt
för nya importer — gamla transaktioner behåller sin kategori tills du ändrar
den manuellt.

## Översikt

Fliken **Översikt** visar, för vald månad (eller hela perioden):

- Totala inkomster, utgifter, sparande och sparkvot.
- Utgifter fördelat per kategori.
- Inkomster/utgifter för de senaste 12 månaderna.
- De största enskilda utgifterna.

## Export & säkerhetskopia

Under **Data & export**:

- **Exportera säkerhetskopia** — laddar ner en JSON-fil med *all* data,
  inklusive bifogade kvittofiler. Använd den för att flytta datan till en
  annan dator/webbläsare, eller som backup. **Importera säkerhetskopia**
  läser tillbaka en sådan fil (ersätter all nuvarande data).
- **Exportera till Excel** — laddar ner transaktioner respektive kvitton som
  CSV-filer som öppnas direkt i Excel eller Google Kalkylark. Samma
  CSV-export finns även direkt i flikarna Transaktioner/Kvitton, filtrerad
  efter det du valt.

Eftersom allt bara lever i webbläsaren rekommenderas att ta en
säkerhetskopia då och då — särskilt innan du rensar webbläsardata eller
byter dator.

## Tekniskt

Rent HTML/CSS/JavaScript utan byggsteg eller externa beroenden — fungerar
även offline. Diagrammen ritas som SVG direkt i koden. Filer:

- `index.html` — sidstruktur
- `style.css` — utseende (stödjer ljust/mörkt läge)
- `app.js` — all logik: inklistringstolkning, kategorisering, lagring,
  diagram och export
