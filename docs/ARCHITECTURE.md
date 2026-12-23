# Architektura a tok dat

```mermaid
flowchart LR
  files[SCH / BRD / LBR] <--> xml[eagleXml]
  xml <--> model[EagleProject + knihovny]
  ui[React App + editory] <--> model
  model --> workers[Analýza desky / autorouter]
  workers --> ui
  ui <--> client[backend.ts / gitSync.ts]
  client <-->|session cookie + JSON| api[Express]
  api <--> db[(PostgreSQL)]
  api <--> git[Volitelný Git provider]
```

**Vstup a model.** AccessGate vybere přihlášení, inicializaci správce nebo prohlížeč veřejného odkazu. Control Panel otevírá existující projekt nebo zahájí nový. Model v `src/types/eagle.ts` sdružuje schéma (parts, instance s branou, sítě se segmenty a pinrefs) a desku (elements, signals s contactrefs, trasy, prokovy, polygony). Schematic-only součástka nemusí mít pouzdro. Varianta `device` může mít prázdný název; `resolveDeviceVariant` řeší mapování gate/pin → pad včetně starších hodnot podle názvu pouzdra. Projektové knihovny doplňují instalované knihovny.

**Editace.** SchematicCanvas a BoardCanvas zobrazují a vybírají objekty, App koordinuje nástroje a změny modelu. `eagleCadOps` synchronizuje schéma s deskou a provádí elektrické a návrhové kontroly; `copperPour`, `routingRegions` a `netRules` poskytují geometrii a pravidla. Analýza desky a autorouter běží ve Web Workers se zprávami a výsledky; neukládají přímo do databáze. Undo/Redo pracuje s historií modelu v paměti (až 30 minulých stavů), nikoli s databázovými zálohami.

**Uložení a sdílení.** Mutace navyšuje revizi a odkládá cloudový save o 1 400 ms. Klient serializuje SCH/BRD, podle podpory používá gzip a odešle obě části jedním PUT. Server ukládá snapshot v jednom SQL upsertu. Chyba přepne stav synchronizace na `error`; není to trvalá offline fronta. Před zavřením ověřte uložení. Polling (3 s) používá ETag a cache, kdykoli je endpoint podporuje. Odlišuje vlastní zápis a změnu druhého zařízení, **neslučuje souběžné editace**. Při povolené Git auto-sync následuje po cloud save push a kontrola vzdálené hlavy v intervalu 25 s. Git není nutnou součástí založení ani uložení projektu.

**Služby a hranice.** `server.ts` provozuje API, migrace a v produkci statické soubory z `dist`; ve vývoji integruje Vite. Uživatel má relaci v HttpOnly cookie. Server kontroluje oprávnění; vlastník spravuje sdílení a smazání, editor smí měnit obsah. View link neuděluje právo zápisu, edit link se přijímá po přihlášení. Knihovny jsou soukromé. Konkrétní kontroly se liší podle typu endpointu; viz [bezpečnostní model](../security_spec.md).

**Výstupy.** XML serializer zapisuje podporovanou část modelu, CAM nástroje vyrábějí výrobní výstupy, DRU konfiguruje pravidla návrhu. Kontrola EAGLE roundtripu nenahrazuje kontrolu Gerberů a vrtání. Hranice ověření jsou v [kompatibilitě](DATA_COMPATIBILITY.md).
