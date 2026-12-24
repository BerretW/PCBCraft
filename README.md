# PCBCraft

Browserová CAD/EDA aplikace pro schémata, desky a knihovny ve formátu EAGLE XML. Editor je napsán v Reactu a TypeScriptu; Express obsluhuje aplikaci a její API, PostgreSQL uchovává projekty a přístupová práva. Git integrace je volitelná.

- **Použití:** [první projekt a kontrola exportu](docs/USER_GUIDE.md), [rozsah kompatibility](docs/DATA_COMPATIBILITY.md).
- **Vlastní instalace:** [Docker Compose, Cloudflare Tunnel a obnova](DEPLOYMENT.md). Před aktualizací si připravte ověřenou zálohu.
- **Vývoj:** [lokální prostředí](docs/DEVELOPMENT.md), [testy](docs/TESTING.md), [příspěvky](CONTRIBUTING.md).
- **Údržba:** [architektura](docs/ARCHITECTURE.md), [SDLC](docs/SDLC.md), [vydávání](docs/RELEASE_PROCESS.md), [roadmapa](ROADMAP.md), [hlášení bezpečnostních problémů](SECURITY.md).

Pro provoz bez kompilace na serveru použijte [produkční Compose a update.sh](DEPLOYMENT.md#hotový-image-z-ghcr). Tag `dev` sleduje otestovaný main, `latest` patří schváleným stabilním vydáním.

Rychlá kontrola v čistém checkoutu s Node 22 LTS (aktuální patch) a npm dle `packageManager`:

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run check
npm run test:e2e
```

Testy nepotřebují produkční databázi, účet u Git providera ani Gemini klíč.
