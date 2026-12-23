# Roadmapa podle auditu

1. **Ihned – vlastník / Security:** rotovat historické SFTP údaje, prověřit staré checkouty a sestavení. Kritérium: starý přístup nefunguje a žádný editor s tímto profilem nepublikuje změny.
2. **Před prvním vydáním – správce repozitáře:** projít reálné výsledky CI/E2E/security v soukromém repozitáři, schválit povinné kontroly, tagy a prostředí release. Provést izolovaný nácvik obnovy.
3. **Další stabilizační cyklus – CAD a Backend:** řešit nejprve ztrátu geometrie/propojení a souběžné zápisy; každá oprava má reprodukci a roundtrip nebo dvouklientový test. Viz [kompatibilita](docs/DATA_COMPATIBILITY.md).
4. **Po stabilizaci – Performance a QA:** shromáždit srovnatelné nightly vzorky, cíleně snížit velikost prvního přenosu a náklady překreslení. Teprve poté zpřísnit rozpočty a coverage.

Pořadí je prioritizace, nikoli příslib funkcí či termínů. [Technický dluh](docs/TECHNICAL_DEBT.md) uvádí měřitelná kritéria.
