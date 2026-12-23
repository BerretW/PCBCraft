# Výchozí audit (d918c85, main)

Měřeno před změnami na Windows, Node 26.7.0 a npm 11.19.0, se stávající instalací závislostí. Verze produktu 1.0.0. Dockerfile používá Node 22 Alpine; úspěch lokálního buildu nenahrazuje kontejnerový test.

| Ověření | Výsledek |
| --- | --- |
| `npm run lint` (`tsc --noEmit`) | prošlo |
| `npm run build` | prošlo; hlavní JS 1 504,28 kB (402,24 kB gzip), varování velikosti a použití `__dirname` v konfiguraci Vite |
| `npm run build:server` | prošlo; ESM bundle 81,7 KiB |
| `node --experimental-test-module-mocks --import tsx --test "tests/*.test.mjs"` | 75/75, 0 přeskočeno, 9 souborů, 3,87 s. PGlite místo skutečného poolu; žádná produkční DB. |
| `npm audit --audit-level=high` | 0 známých zranitelností; nikoli důkaz bezpečnosti kódu |

**Bezprostřední riziko (P0).** Git sledoval konfiguraci SFTP s vyplněnou přístupovou frází a aktivním automatickým uploadem. Hodnoty zde nejsou uvedeny. Větev odstraňuje profil, ignoruje jeho lokální kopie a vylučuje editor z Docker kontextu. Historie tím není vyčištěna. Vlastník musí zrušit/nahradit příslušné přihlašovací údaje, prověřit přístupy a před případným koordinovaným přepisem historie schválit postup. Dokud profil není odstraněn i v ostatních checkoutech, vypnout jejich watcher.

**Riziko ztráty dat (P1).** Editor udržuje změny v paměti a odloženě ukládá XML. ETag při čtení neřeší konflikty zápisu. Ověřovat uložení po ztrátě spojení, před zavřením a při souběžných editacích. Smazání svazků nebo ztráta aplikačního tajemství může znemožnit obnovu. Obnovu nacvičit mimo produkci.

**Kompatibilita (P1).** Vstupem i výstupem je EAGLE XML, nikoliv bezeztrátový editor libovolného XML. Existují testy variant, geometrie, propojení, DRC, polygonů, restrict a routování; chyběl souhrnný příkaz a regresní brána nad oběma reálnými dvojicemi SCH/BRD. DRU a CAM soubory nebyly součástí pojmenovaných npm testů.

**Architektura a výkon (P2).** React/Vite načítá velký hlavní balík. App koordinuje editaci, historii i synchronizaci; Express v jediném vstupním souboru spojuje autentizaci, SQL a vzdálené Git služby. Nákladná analýza desky a autorouter mají vlastní workery. Oddělovat odpovědnosti až s regresním testem a profilem, nikoli přepisem.

**Proces (P2).** Ve výchozím commitu nebylo CI, proces vydání ani automatický browserový scénář. Testy používají experimentální Node module mocking; test restartu znovu používá jednu izolovanou DB, nesimuluje výpadek skutečného PostgreSQL procesu.

**Pořadí nápravy:** rotace a odpojení SFTP → reprodukovatelné testy a zálohy → referenční XML a browserové kontroly → povinné kontroly PR → schvalovaná vydání → průběžné profilování. Nastavení hostingu, ochrana větví, přepis historie a produkční aktualizace nejsou součástí automatické nápravy.
