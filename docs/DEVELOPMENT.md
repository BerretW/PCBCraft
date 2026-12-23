# Lokální vývoj

Použijte aktuální Node 22 LTS a verzi npm z `package.json` (shodně s Dockerfile). V kořeni spusťte `npm ci --ignore-scripts`. Lockfile měňte jen s příslušnou změnou závislostí. Jednorázově nainstalujte Chromium přes `npx playwright install chromium` (na čistém Linuxu `npx playwright install --with-deps chromium`).

Pro ruční vývoj připravte **samostatnou vývojovou PostgreSQL 17** a účet s oprávněními k jejím migracím. Nastavte `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `APP_SESSION_SECRET` a případně `PORT` v lokálním prostředí. `DATABASE_URL` má přednost před poli připojení. Nikdy nekopírujte produkční připojení, `.env` ani svazky. `npm run dev` spustí Express s Vite, před startem provede migrace; výchozí port 3004. První spuštění vyžaduje nastavení správce. Vývojový server nenechávejte veřejně dostupný.

`npm run build` vytvoří frontend v `dist`; `npm run build:server` vytvoří `server.js`. Produkční obraz nese obojí i adresář migrací. `npm run preview` je pouze Vite preview, nikoliv náhrada autentizovaného API. Pro testy použijte [testovací postup](TESTING.md), ne běžící vývojovou instalaci.
