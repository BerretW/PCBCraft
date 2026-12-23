# Ověření změny

| Příkaz | Co prověřuje |
| --- | --- |
| `npm run lint` | Kontrola TypeScriptu (`tsc --noEmit`), nikoli formátovač. |
| `npm test` | Všechny soubory `tests/*.test.mjs`, včetně DRU a CAM; každý ve vlastním procesu Node s `tsx` a module mocking. |
| `npm run test:unit` | Engine, geometrie a kompatibilita bez přístupu k produkční DB. |
| `npm run test:integration` | Express, migrace, relace, projektová oprávnění, sdílení, restart a Git/polling s deterministickými náhradami externích služeb. |
| `npm run test:e2e` | Playwright/Chromium. Před prvním spuštěním nainstalujte browser; použijte sestavený frontend. |
| `npm run test:coverage` | V8 coverage načtených TS modulů enginu/služeb a serveru, nikoli procento celé aplikace nebo React UI. |
| `npm run check` | Před PR: typy, všechny Node testy, frontendový a serverový build. E2E a bezpečnostní kontroly jsou samostatné brány. |

Na Windows i Linuxu používejte npm skripty, nikoli seznam několika ručně vybraných testů. Všechna nová `tests/*.test.mjs` se objeví v centrálním příkazu; integrační soubor zařaďte také do integračního výběru v `scripts/tests.mjs`. Experimentální příznak je nutný pro mock `pg`; nesmí se nahradit skutečným přístupem k serveru. Integrační testy mají samostatnou paměťovou databázi s oběma skutečnými SQL migracemi; serializace připojení PGlite nenahrazuje zátěžový test PostgreSQL.

Výchozí lokální V8 měření: řádky 70,60 %, větve 73,80 %, funkce 66,75 %. Počáteční brány 65/65/60 % ponechávají rezervu pro odlišné verze Node; zvyšovat podle výsledků stabilní CI, nikoli vynecháváním souborů. K opravě datové ztráty přidat nejmenší fixture, která před opravou selhává. Nenahrazovat významové porovnání kontrolou velikosti souboru. U UI opravy ověřit uložení a znovuotevření, nejen vzhled plátna.
