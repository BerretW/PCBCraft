# ADR 0001: Node pro engine a API, skutečný prohlížeč pro DOM a editor

**Stav:** přijato pro SDLC infrastrukturu.

**Kontext:** CAD výpočty lze z velké části ověřit bez DOM. XML parser a interaktivní canvas ale závisí na browserových API; API vyžaduje PostgreSQL dialekt, transakce a migrace.

**Rozhodnutí:** zachovat `node:test` a TS loader, pro deterministické API scénáře použít izolovaný PGlite s mockem `pg`; DOM a editor ověřovat v Chromium. Žádné testovací přepínače pro obcházení přihlášení, žádné produkční adresy, účty nebo API tokeny.

**Důsledky:** rychlá lokální zpětná vazba bez výměny stacku. PGlite neprokazuje chování síťové vrstvy, souběh skutečných DB spojení ani obnovu po pádu PostgreSQL. Před rizikovou migrací navíc obnovit anonymní zálohu v samostatné instanci stejné major verze PostgreSQL. Při změně rozhodnutí přidat nové číslované ADR s alternativami, důvodem a následky.
