# Výkonnost CAD operací

Z kořene repozitáře po `npm ci --ignore-scripts` a `npx playwright install chromium`:

```sh
node benchmarks/run.mjs
node benchmarks/run.mjs --strict
```

`npm run --silent bench` je ekvivalent prvního příkazu. Na čistém Linuxu použijte `npx playwright install --with-deps chromium`. Výstup na **stdout** je JSON se všemi vzorky, mediány, identifikací CPU/OS/Node/Chromia a otisky vstupních XML (SHA-256 po normalizaci konců řádků). Průběh a upozornění jdou na **stderr**. Není třeba server, databáze, účet ani vystavování projektu na síť.
Po běhu se přehledný výsledek route také zapíše do [`report.md`](report.md); obsahuje aktuální route metriku a mediany benchmarku.

## Metodika

- Stejné soubory z `example data`, pořadí operací a rozměry plátna při každém běhu. Headless Chromium, produkční React a skutečné komponenty/editorové funkce. Sestavení bundle do paměti, start prohlížeče a načtení souborů z disku jsou mimo měřený úsek.
- Jeden zahřívací průchod, pak pět sériových měření `performance.now()`; rozhoduje medián. Paměť je jediný samostatný snímek po vynuceném GC přes Chrome DevTools Protocol. Spouštějte bez profileru a bez dalších náročných úloh; pro porovnání verzí použijte stejný stroj a browser.
- Překročení limitu v [`baseline.json`](baseline.json) vyvolá varování; `--strict` vrátí nenulový kód. **Změna výsledku CAD nebo nefunkční měření selže vždy**, i bez `--strict`. Nightly ukládá JSON jako artefakt; upozornění jsou i v logu Actions.

## Referenční měření

Lokální Windows x64, AMD Ryzen 5 9600X, Node 26.7.0, Chromium 161.0.8219.4 (Playwright 1.66.1). Časy jsou v ms, paměť v MiB. Mez je zaokrouhlená s rezervou pro rozptyl při opakování; není to příslib latence na jiném stroji.

| Operace | Co skutečně měříme | Medián | Varování nad |
| --- | --- | ---: | ---: |
| `importBig` | Import obou XML Project65 včetně vložených knihoven | 153,1 | 235 |
| `libraries` | Samostatné načtení 23 vložených knihoven Project65 s 608 pouzdry | 55,2 | 95 |
| `redrawSchematic` | Změna zvýraznění sítě na 1. listu Project65; synchronní vykreslení React/canvas | 3,3 | 12 |
| `redrawBoard` | Totéž na desce Project65, 3 694 úseků tras | 38,1 | 80 |
| `drc` | Plná synchronní analýza PicoVGA včetně přepočtu mědi a ratsnestu | 4 280,1 | 7 800 |
| `route` | Dvě skutečně rozmístěné součástky a odtrasovaný signál `N$6` z Project65; low effort, mřížka 0,635 mm | 17,1 | 50 |
| `pour` | Oba polygony GND celé PicoVGA, včetně omezení a kontaktů | 3 673,5 | 6 500 |
| `save` | Klientská práce jednoho automatického uložení Project65: XML, gzip, JSON a potvrzený PUT | 56,6 | 125 |
| `sync` | Příjem téhož uloženého payloadu, rozbalení, import a kontrola úplnosti | 139,6 | 310 |
| `retainedHeap` | Živá V8 JS halda s importovaným Project65 po GC, včetně bundle a vstupů | 9,95 | 16 |
| `pointer` | Událost pohybu myši na desce Project65 až po dvě `requestAnimationFrame` | 35,0 | 75 |

## Jak vyhodnotit regresi

1. Ověřte stejnou verzi vstupů, prohlížeče a srovnatelný hardware. Při varování opakujte bez další zátěže. Linuxový sdílený runner může mít jiné absolutní časy než lokální Windows.
2. U mědi se porovnává signál, vrstva, počet ostrůvků a výsledná plocha (0,01 mm²). U DRC počty podle kódu/závažnosti a počet vzdušných spojů. Stávajících 25 hlášení není osvědčení bezchybnosti desky. Autorouter musí propojit původně odpojené pady, nezanechat vzdušný spoj a odpovídat počtem úseků/prokovů. Neočekávanou změnu výstupu nejprve vyšetřete, **nepřepisujte baseline kvůli zelenému běhu**.
3. U záměrné změny algoritmu doložte vhodnost nového geometrického/elektrického výsledku samostatným testem, připojte naměřený JSON před/po a teprve pak upravte očekávání či limit.

Samostatná pravidla pro [pokrytí testy](../docs/TESTING.md) a [datovou kompatibilitu](../docs/DATA_COMPATIBILITY.md) nejsou součástí časových limitů.

**Omezení:** render je izolovaný a časuje zadání kreslení na plátno 960 × 600, nikoli fyzickou prezentaci pixelu GPU. Kontrolujeme neprázdný obraz a skutečné překreslení, ne vizuální shodu. Odezva myši zahrnuje rozvržení práce na dva snímky, není to systémová latence vstupu. Cloudové operace používají reálný klient a odpovědi z izolovaného Playwright transportu; nečasují debounce, polling, síť, server ani PostgreSQL. Paměť není RSS, peak, velikost GPU ani důkaz nepřítomnosti úniků. Běží synchronní omezený reroute, ne celodeskový paralelní autorouter; čas DRC nezahrnuje spuštění workeru.

## Celodeskový benchmark EXRAM (#23)

`npm run bench:exram -- low 0 0.35` měří první variantu; další volitelné argumenty jsou effort, index varianty (od nuly), krok mřížky v mm a váha prokovu (výchozí 14). Např. `npm run bench:exram -- medium 2 0.35` měří otočenou V/H variantu; `npm run bench:exram -- medium 2 0.254 14` měří stejnou variantu s jemnější mřížkou. Potřebuje Chromium jako ostatní browserové testy; lze použít `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Používaný vstup je příloha desky z #23; routování se před měřením odstraní, pravidla a geometrie zůstanou. Výstup JSON obsahuje referenční desku, airwires před/po, nové DRC nálezy, délku, prokovy a kontrolu po opětovném importu XML. Nejde o měření EAGLE samotného.

Automatický regresní test `tests/exram-routing.test.mjs` ověřuje první Low variantu, Medium V/H a plně propojenou Medium Omni bus při mřížce 0,254 mm v Chromium (spouští jej `npm test`). Výsledky před a po jsou v [exram-results.md](exram-results.md).


## Záměrná změna geometrické reference — Project65 N$6

Po závěrečné optimalizaci prokovů (#23) se geometrická reference `route` změnila. `LED5:A` je průchozí pad na (51,435; 47,625) mm, `R12:1` top SMD na (51,435; 53,325) mm. Nový výsledek je jediný přímý spoj na vrstvě Top, šířka 0,1524 mm, bez prokovu. Samostatný test `tests/autorouter-benchmark.test.mjs` ověřuje skutečné vrstvy padů, propojenost, nulové DRC a EAGLE XML reimport.

Před (main `0e4f9db`):
```json
{"routed":1,"airwires":0,"wires":2,"vias":1,"totalLengthMm":5.73,"ripupIterations":0,"drcViolations":0}
```

Po:
```json
{"routed":1,"airwires":0,"wires":1,"vias":0,"totalLengthMm":5.7,"ripupIterations":0,"drcViolations":0}
```

Upravena je pouze záměrně změněná geometrie `wires`, `vias`, `totalLengthMm`. Časové limity a všechny ostatní reference zůstávají nezměněny.

## BigBoard (#23): měření realistické dvouvrstvé desky

```sh
npm run bench:bigboard -- low 0 0.254 70 /tmp/bigboard-pass1.brd trace-only
npm run bench:bigboard -- medium 3 0.254 14 /tmp/bigboard-pass2.brd trace-only /tmp/bigboard-pass1.brd
npm run bench:bigboard -- --verify /tmp/bigboard-pass2.brd
```

Vstup: `example data/SBC_65C02_IRQ_BigBoard_v11-2-2.brd`, 77 součástek, 151 sítí, 587 spojení padů bez polygonů. Z referenční desky se odstraní všechny vodiče a prokovy; umístění, pravidla a netlist zůstanou zachovány. Volitelný poslední argument obnoví dříve vygenerovanou variantu PCBCraftu. Nepoužívejte původní trasovanou desku jako vstup obnovení. Režim `trace-only` dočasně vypíná polygonovou měď; export obnovuje původní definice polygonů. **Teprve `--verify` bez trace-only kontroluje plnou desku s polygony**. Otevřené spoje nejsou akceptovatelný výrobní výsledek, ani když nevzniknou nové DRC nálezy.

Skutečný požadovaný a použitý krok jsou zaznamenány v `routingGrid`. Na této desce bylo 0,254 mm (10 mil), 469 515 buněk na vrstvu. Původní referenční směrování má 282 prokovů, 17 910,16 mm vodičů. Porovnání kvality zůstává otevřené; první plně překontrolovaná varianta bez polygonů má 70 otevřených spojů a po rozlití mědi 67 (výchozí deska po samotných polygonech 513). 491 prokovů, 14 571,35 mm; nula nových DRC měděných chyb a nula podlimitních šířek/vrtání. Existující nález `DRC-DIMENSION JP1` není opravou umístění komponent skryt. Lepší varianty vyžadují plnou kontrolu po rozlití mědi.

### Změna geometrické reference — PicoVGA

Opravy rozlišení spravovaných a místních knihoven, explicitních tříd a geometrie dlouhých průchozích padů mění skutečnou měď i DRC. Původní plochy: 6204,39 / 6126,52 mm² (26 / 13 ostrůvků), nově 6199,53 / 6094,96 mm² (stejný počet ostrůvků). Původních 47 DRC nálezů (22 WP, 2 WS, 4 copper-dimension, 19 drill); nově 36 (13 WS, 4 copper-dimension, 19 drill), stále nula airwires. Regresní testy kontrolují přesnou geometrii dlouhých padů, třídy a import duplicitních knihoven i kontinuitu mědi při dlaždicovém offsetu. Změna samotného počtu nálezů není důkazem bezchybnosti referenční DPS a vyžaduje review. Časové limity ani referenční N$6 se nemění.
