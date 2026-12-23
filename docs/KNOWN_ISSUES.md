# Známá omezení

| Dopad | Jak jej omezit |
| --- | --- |
| Souběžné ukládání celého projektu nemá precondition pro očekávanou revizi; poslední přijatý zápis může nahradit práci kolegy. | Koordinovat editaci, před předáním exportovat kopii. ETag při čtení ani atomický SQL zápis nejsou ochrana před ztracenou aktualizací. |
| Čekající debounce a změny neodeslané kvůli výpadku nejsou trvalá fronta. | Před odchodem vyčkat na save, při chybě exportovat. |
| Úspěšný import neznamená úplnou podporu formátu ani všech verzí EAGLE. | Udržet originály, [ověřit význam dat](DATA_COMPATIBILITY.md), zkontrolovat výrobní výstupy nezávislým viewerem. |
| Test API nenahrazuje test reálného storage nebo více DB spojení. | Nacvičit upgrade i obnovu na odděleném PostgreSQL. |
| Velký vstupní JS bundle; Git polling může mít až desítky sekund zpoždění. | Profily měřit odděleně od velikosti sítě a latence providera. |
