# Výsledek implementace SDLC

**Větev:** `feature/sdlc-infrastructure`, základ `d918c85`, verze produktu zachována na **1.0.0**. Větev byla odeslána na `origin`; `main`, tagy, produkce, migrace a volumes nebyly měněny. Issue ani PR zatím nevznikly: Git push byl autorizován, ale GitHub CLI ani integrovaný prohlížeč nebyly přihlášeny pro vytvoření PR. [Otevřít PR do main](https://github.com/BerretW/PCBCraft/compare/main...feature/sdlc-infrastructure?expand=1).

## Co bylo ověřeno

| Ověření | Výsledek |
| --- | --- |
| Výchozí checkout | 75/75 Node testů, typy, frontend i backend prošly; podrobnosti v [auditu](SDLC_AUDIT.md). |
| Čistý checkout změn, Windows, npm 11.19.0 | `npm ci --ignore-scripts` prošlo; bez použití `.env` z vývojového checkoutu. |
| `npm run check`, Node 22.24.0 | TypeScript prošel; **88/88** Node testů, žádný přeskočený; Vite i esbuild prošly. Hlavní klientský chunk zůstává přes 1,5 MB, Vite upozorňuje také na `__dirname` ve své konfiguraci. |
| `npm run test:e2e`, tentýž čistý checkout | **2/2** cest v Chromium, 9,0 s. Přihlášení, vytvoření/import páru SCH+BRD, umístění, přesun, rotace, Undo/Redo, propojení pinů, DRC, save, reload, export a odhlášení. Každá cesta má vlastní izolovanou DB. |
| Coverage, Node 22.24.0 | Řádky **70,68 %**, větve **73,13 %**, funkce **68,07 %** měřených načtených TS modulů. Brány 65/65/60 % prošly; výpočet nezahrnuje UI a kód běžící pouze v Chromium. |
| EAGLE reference (součást 88 testů) | 9 kontrol; oba páry PicoVGA a Project65, 37 vložených knihoven, tři DRU, dva CAM joby. Kontrolovány mimo jiné rozměry fyzického obrysu, přiřazení pinů/padů a geometrie tras. [Rozsah a známé ztráty](DATA_COMPATIBILITY.md). |
| `node benchmarks/run.mjs --strict` | Všech 11 metrik uvnitř lokálních mezí. Medián importu Project65 153,1 ms, PicoVGA pour 3,67 s, DRC 4,28 s. [Metodika a referenční měření](../benchmarks/README.md). |
| Závislosti a konfigurace | `npm audit --package-lock-only --audit-level=high`: 0 známých zranitelností. Kontrola licenčních metadat lockfilu, validace definic workflow a kontrola běžných markerů klíčů neprokazují bezpečnost celé historie ani obrazu. |
| Docker / hosted Actions | **Lokálně nespuštěno:** Docker CLI nebylo dostupné. Reálný PostgreSQL restart, Semgrep, Gitleaks, Trivy, GHCR a schvalování releasu nejsou vydávány za úspěšně provedené. Produkční obnova nebyla prováděna. |

## Změněné soubory

Přesný výpis s typem změny: `git diff --name-status d918c85...feature/sdlc-infrastructure`.

- **Přidáno v kořeni:** `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `ROADMAP.md`, `SECURITY.md`, `AGENTS.md`, `playwright.config.ts`.
- **Provoz, build a aplikace:** změněny `DEPLOYMENT.md`, `.gitignore`, `.dockerignore`, `package.json`, `package-lock.json`, `server.ts` a `src/components/AuthDialog.tsx`; odstraněn sledovaný `.vscode/sftp.json`. Výchozí bind serveru zůstává beze změny, testy volí loopback. Verze na přihlášení je přímo z manifestu.
- **Dokumentace:** přidány `docs/{ARCHITECTURE,DATA_COMPATIBILITY,DEVELOPMENT,KNOWN_ISSUES,RELEASE_PROCESS,SDLC,SDLC_AUDIT,SDLC_IMPLEMENTATION_REPORT,TECHNICAL_DEBT,TESTING,USER_GUIDE}.md` a `docs/adr/0001-test-boundaries.md`.
- **Node a DB:** změněny `tests/{access,backend-sync,library-variants}.test.mjs`; přidány `scripts/{tests,ci-postgres-smoke}.mjs`, `tests/eagle-roundtrip.test.mjs` a `tests/support/{memory-pool,roundtrip-browser,roundtrip-core}.mjs`.
- **Browser a výkon:** přidány `e2e/{editor.spec.ts,fixtures.ts,server.mjs}` a `benchmarks/{README.md,baseline.json,run.mjs,workloads.jsx}`. Původní EAGLE fixtures se neměnily.
- **GitHub:** přidány `.github/{copilot-instructions.md,pull_request_template.md,dependabot.yml}`, `.github/ISSUE_TEMPLATE/{bug,debt,eagle,feature,performance,regression}.md` a `.github/workflows/{ci,e2e,nightly,release,security}.yml`.

## Automatizace a předání vlastníkovi

1. **Nejdříve rotace historických SFTP údajů.** Odstranění profilu z větve neruší starý přístup ani jeho kopie. Prověřit přístupové logy a ostatní checkouty; historii nepřepisovat bez domluvy. Neukládat přístupové fráze do Issue.
2. Po přihlášení vytvořit sledovací Issue a otevřít výše uvedený PR; spojit je a vyžádat nezávislou revizi. CI spouští typy, testy, produkční buildy, Docker i test uložení po restartu PostgreSQL; oddělené workflow ověřuje browser a bezpečnost. První skutečné výsledky zkontrolovat, selhání nevypínat. Není zapnut automatický merge.
3. Po schválení vlastníka nastavit ochranu `main` a tagů, povinné kontroly, Projects board a schvalovatele prostředí `release`. GHCR zůstává opt-in. Release nikdy sám nenasazuje; nightly zveřejňuje měření s upozorněním při regresi.
4. Před prvním produkčním upgradem provést zkušební obnovu na oddělené instanci s oběma sadami tajemství podle [runbooku](../DEPLOYMENT.md). Pro nekompatibilní migraci nestačí vrátit image.
5. **Zbývající rizika:** chybí detekce ztracené aktualizace při souběžných zápisech, trvalá fronta neodeslaných editací, záruka libovolného EAGLE roundtripu i plná matice Git providerů. Lokální výkonové meze nejdřív porovnat s několika běhy hostované CI. Priority a akceptaci popisují [roadmapa](../ROADMAP.md) a [technický dluh](TECHNICAL_DEBT.md).
