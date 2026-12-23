# Bezpečnost

Nálezy neposílejte do veřejného Issue. Je-li v repozitáři zapnuté **Security → Report a vulnerability**, použijte soukromé hlášení; jinak kontaktujte vlastníka přes předem ověřený soukromý kanál. Uveďte verzi, dotčenou funkci, možné dopady a bezpečný způsob ověření s fiktivními daty. Nepřikládejte klíče, produkční konfiguraci ani zákaznické projekty.

Při zveřejnění údaje nejdříve zrušte nebo vyměňte příslušné přihlašovací údaje, zkontrolujte přístupy a zálohy a kontaktujte vlastníka. Samotné smazání souboru ani přepsání historie nezneplatní kopie. Změny historie, administrace a produkce jsou samostatné schvalované kroky.

Hranice důvěry a očekávané kontroly jsou v [bezpečnostní specifikaci](security_spec.md); nálezy výchozího auditu v [SDLC auditu](docs/SDLC_AUDIT.md). Zelený sken neznamená absenci vad. Před vydáním posuďte runtime/build dosah zjištění, opravu ověřte testy; nepouštějte automatické vynucené major aktualizace.

## Evidence zneplatněných historických nálezů

Dne 23. 12. 2026 vlastník potvrdil zneplatnění dřívějších přístupových údajů SFTP a rotaci starého Google/Firebase API klíče, který již aktuální aplikace nepoužívá. Gitleaks identifikoval jediný historický nález `gcp-api-key` v souboru `firebase-applet-config.json` z commitu `bbad119cf0f1ebf1d3f5c9efea14873392c6fb95`. Je evidován jedním úplným fingerprintem v `.gitleaksignore`; nevylučuje se soubor, pravidlo ani celý commit. Nový výskyt v jiném commitu nadále blokuje CI. Hodnota klíče není v evidenci uvedena.

Historie nebyla přepsána a starý soubor může zůstat v historických objektech nebo starší větvi `desktop-migration`. Neobnovujte zneplatněné klíče ani starou konfiguraci; případné koordinované vyčištění historie je samostatná operace, po které se tato evidence aktualizuje. Potvrzení rotace pochází od vlastníka, nikoliv z přímého ověření v Google Cloud nebo SFTP službě.
