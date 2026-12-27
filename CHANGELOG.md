# Changelog

## Unreleased

- Net Classes: volitelné přímé, kapkové, zaoblené a lineární napojení vodiče na pad nebo via; odvozená měď v plátně, Gerberu a polygonových izolacích. Nedostatek prostoru oznámí DRC a zachová přímý spoj. Nastavení se ukládá v XML komentáři PCBCraft.

- V dialogu AUTO je dostupná správa DRU včetně profilů, importu, exportu a matice rozestupů. Změna pravidel zruší vypočtené varianty a spustí novou kontrolu. Uložení pravidel bez změny rozměrů zachová původní obrys desky.

- Autorouter (#23) má v dialogu AUTO předvolbu pro sběrnice a volitelné jemné trasování dvouvrstvých desek. BigBoard v11-2-2 zvládne z prázdného vstupu všech 587 spojů, 692 prokovů a žádné nové nálezy DRC po načtení exportu s polygony. Původní nález JP1 zůstává. Postup a regresní test popisuje [benchmark](benchmarks/README.md#automatické-trasování-od-nuly).

- Autorouter (#23) má v benchmarku BigBoard volitelné doroutování přes celý obrys. Když po místních pokusech zbývá nejvýše 12 spojů na dvou vrstvách, může hledat průchod i mimo dosavadní okna na mřížce 0,05 mm. Výchozí režim zůstává stejný. Ověření a obnovení desky teď kontroluje také přiřazení tříd sítí včetně napájení.

- Autorouter (#23, rozpracováno): respektuje explicitní výchozí třídu 0, skutečnou velikost 10mil mřížky v paměťovém rozpočtu, geometrii dlouhých padů a oddělené měděné ostrůvky na různých vrstvách. Import rozlišuje stejně pojmenované spravované a místní knihovny, DRC identifikuje konkrétní kolidující objekty a benchmark BigBoard sleduje propojenost i znovu načtený export. Plošný offset polygonů se zpracovává po dlaždicích. Předchozí EXRAM 48/48 nebylo legální (36 podlimitních šířek a 115 podlimitních vrtání); u EXRAM zůstává otevřené úplné doroutování a u obou desek redukce prokovů.

- Autorouter (#23): závěrečná grafová optimalizace zkracuje běžné dvouvrstvé trasy a odstraňuje přechody mezi vrstvami pouze po kontrole propojenosti a DRC. EXRAM Medium Omni bus při mřížce 0,254 mm: 48/48, 119 → 115 prokovů, 2425,15 → 2422,84 mm, bez nových DRC i po exportu/importu. Referenčních 26 prokovů zatím nedosaženo.

- Autorouter (#23): jemné doroutování používá skutečné elektrické měděné ostrůvky a jejich vrstvy, zachovává přechody mezi vrstvami a přijímá pouze opravy, které zlepší propojenost bez nového DRC nálezu. Nový test ověřuje i souběžné konce spojů na opačných vrstvách. EXRAM: 47/48 při mřížce 0,254 mm; vysoký počet prokovů zůstává otevřený.

- Autorouter (#23): korekce lattice mřížky již nepřekračuje zvolený krok, pokud to nevyžaduje paměťový rozpočet. Editor odmítne použít nedokončené varianty nebo varianty s novými DRC nálezy. Regresní test EXRAM ověřuje i export/import; úplné doroutování zůstává otevřené.

- Portainer Stack a katalog šablon, volitelný výpis instalačního kódu a publikace zkontrolovaného image na Docker Hub.

- Čistá instalace přes install.sh a průvodce pro adresu, povinné údaje GitHub OAuth a účet správce. Migrace 003 ukládá Client Secret šifrovaně.

- GHCR po kontrolách main, stabilní tagy po schválení, produkční Compose a aktualizace s kontrolou zdraví a návratem předchozího image.

- Nová hlášení se třídí pomocí štítků. Postup pro výběr oprav a regresní testy je v [návodu](docs/AI_ISSUES.md).

- Autorouter V2: konfigurace routování je tvrdě omezena pravidly DRU a fyzickým stackupem; výběr variant nejprve odmítá nové DRC konflikty a UI již neuvádí neověřenou 100% DRC shodu.
- Jednotná resolution net-class, per-net a differential-pair pravidel nyní respektuje minimální šířku, vrtání, annular ring, clearance a dostupné měděné vrstvy.
- Doporučení na další routingové vrstvy je omezeno na vrstvy existující v aktuálním DRU stackupu.
- P1 geometrie sdílí Restring, rotované/zrcadlené pady a SMD rozměry mezi routingem a DRC; adaptivní krok pokrývá jemné i běžné rozteče; bus-aware pořadí respektuje length groups.
- Variantní report nyní zaznamenává skutečné routingové průchody a zobrazuje je jako strojově čitelný i uživatelský seznam.
- Benchmark route výstup nyní ukládá propojenost, airwires, prokovy, délku, Rip-Up iterace a DRC nálezy do JSON i Markdown reportu.
- P0 DRU resolver nyní sjednocuje Restring, RL/RV limity, blind-via poměr, via-in-SMD počet vrstev a fyzické layerSetup pro routing i net rules.
- P1A geometrické helpery rozlišují round/square/octagon/long pady a přidávají rotaci/mirror do spatialních kolizních objektů.
- Produkční Docker image aktualizuje systémové balíčky Alpine a neobsahuje nepotřebné npm, Corepack ani Yarn; build stage zůstává beze změny.
- Ukončení odběrů projektů a Git konfigurace ruší probíhající HTTP požadavky; zrušená odpověď již neukončí novou relaci.
- Security CI vypisuje identifikátory a verze balíčků zjištěných Trivy přímo do logu, bez oslabení skenu.

- Přidána infrastruktura SDLC, automatické kontroly, referenční testy a postup vydávání a obnovy. Číslo verze na přihlašovací obrazovce pochází z `package.json`.
- Odebrána verzovaná lokální konfigurace automatického přenosu souborů. Provozovatel musí samostatně řešit rotaci dříve sledovaných údajů.

## 1.0.0 – výchozí stav

Verze převzatá z manifestu před zavedením tohoto changelogu; neoznačuje nově publikovaný tag ani dodatečně ověřené historické vydání.
