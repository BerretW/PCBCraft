# Známá omezení

| Dopad | Jak jej omezit |
| --- | --- |
| Souběžné ukládání celého projektu nemá precondition pro očekávanou revizi; poslední přijatý zápis může nahradit práci kolegy. | Koordinovat editaci, před předáním exportovat kopii. ETag při čtení ani atomický SQL zápis nejsou ochrana před ztracenou aktualizací. |
| Čekající debounce a změny neodeslané kvůli výpadku nejsou trvalá fronta. | Před odchodem vyčkat na save, při chybě exportovat. |
| Úspěšný import neznamená úplnou podporu formátu ani všech verzí EAGLE. | Udržet originály, [ověřit význam dat](DATA_COMPATIBILITY.md), zkontrolovat výrobní výstupy nezávislým viewerem. |
| Test API nenahrazuje test reálného storage nebo více DB spojení. | Nacvičit upgrade i obnovu na odděleném PostgreSQL. |
| Velký vstupní JS bundle; Git polling může mít až desítky sekund zpoždění. | Profily měřit odděleně od velikosti sítě a latence providera. |
| Autorouter V2 má sdílené DRU/pad/Restring/adaptive pravidla, ale některé proprietární EAGLE aliasy nebo pokročilé 3D/HDI typy via nemusí mít implementovanou plnou výrobní geometrii. | Neznámé parametry zachovat při importu/exportu, ale zobrazit jejich nepodporovanost; výsledky ověřit reálným DRC a Eagle importem. |
| Benchmark route pokrývá omezenou fixture Project65 a celou dvouvrstvou EXRAM z #23. EXRAM se podařilo doroutovat na 48/48 (Medium Omni bus, mřížka 0,254 mm) s 115 prokovy a bez nových nálezů interního DRC i po exportu/importu. Referenční deska má 26 prokovů; širší optimalizace a nezávislé ověření EAGLE zůstávají otevřené. | Viz [měření EXRAM](../benchmarks/exram-results.md). Přidat další stackupy; ověřovat propojenost, DRC, prokovy a délku společně. |
