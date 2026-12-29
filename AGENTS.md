# Raffronto (diff tracker)

Diff tracker di documenti .docx e .pdf in una sola pagina HTML, tutto client-side. Sorgente `src/index.html` (testi in inglese, traduzioni in `src/strings.it.json`, pagine per lingua e professione in `src/pages.mjs`); `node scripts/build.mjs` genera `site/`, da non modificare a mano.

- Documentazione di progetto in `docs/` (vedi `docs/README.md`: funzioni, architettura, verifiche, limiti).
- Test end-to-end: `tests/e2e.sh` (browser reale via playwright-cli solo su documenti sintetici in `tests/fixtures`, rigenerabili con `uv run tests/fixtures/make.py`; niente file personali).
- In locale Herd serve `site/`: http://diff-tracker.test (`tests/e2e.sh` rigenera il sito da solo).
- Online: Cloudflare Workers, cartella `cloudflare/` (deploy: `cd cloudflare && npm run deploy`; API dei link condivisi in `cloudflare/src/index.ts`, archivio su R2), su https://raffronto.app (anche https://raffronto.16bit.workers.dev). Il vecchio https://tools.16bit.cloud/raffronto/ (`dep deploy`, `legacy/index.html`) rimanda a raffronto.app: vedi docs. Test sul sito online: `URL=https://raffronto.app/ tests/e2e.sh` (la condivisione si prova sempre in locale).
- App installabile (PWA): `src/manifest.webmanifest`, `src/sw.js`, `src/icons/`; test in `tests/pwa.sh` (chiamato da `e2e.sh`).
- Lingue e pagine per professione: test in `tests/pages.sh` e `tests/english.sh`; vedi docs.
- Indirizzi delle pagine sempre senza barra finale (`/avvocati`, `/en`; solo la home è `/`): su Cloudflare `htmlHandling: "drop-trailing-slash"`; test in `tests/urls.sh`.
- Pagina di download dell'app per computer: `/scarica` e `/en/download` (`src/download.mjs`), file con nomi fissi. Il Worker li prende dal servizio di release di 16bit (`RELEASES` in `cloudflare/cloudflare.config.ts`), mai dalla cache e senza inoltrare nulla del visitatore; test in `tests/download.sh`, che chiama `tests/download-service.mjs` (Worker vero, servizio finto) e `tests/release-signatures.mjs` (firme dei file per Mac).
- Marketing: anteprima dei link (`src/social.png`, `src/social-en.png`, sorgente in `brand/social/`), `robots.txt`, `sitemap.xml`, statistiche Umami (mai la parte dopo `#`); test in `tests/marketing.sh` (chiamato da `e2e.sh`); vedi docs.
- App desktop (Tauri 2) in `desktop/`: usa la home italiana generata (`site/index.html`) con pdf.js e font inclusi; vedi `desktop/README.md`. Si aggiorna da sola (prova: `npm run check-update` in `desktop/`); nuove versioni con `npm run release`, che firma e notarizza i file Mac su questo Mac, e note in `desktop/CHANGELOG.md`. Le prove dell'app non devono mai prendere il primo piano.
- Marchio in `brand/` (direzione scelta: `brand/logo/01-fogli-nastro/`, indicazioni in `brand/README.md`).
- Open source con licenza MIT (`LICENSE`, titolare 16bit Srl; i componenti di terzi mantengono la loro, elencati in `README.md`): link al codice in ogni piè di pagina e nella pagina di download; test in `tests/open-source.sh`. Avvisi delle librerie nell'app desktop: `desktop/scripts/licenses.mjs`, test in `tests/licenses.sh`.
- Repository pubblico https://github.com/16bitsrl/raffronto. La cartella `docs/` non va mai committata (decisione del 30/10/2026: resta privata, è nel `.gitignore`), e nemmeno `deploy.php`.
