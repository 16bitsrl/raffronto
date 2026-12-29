# Raffronto

Confronta due versioni di un documento Word o PDF e mostra affiancate tutte le differenze, pagina per pagina, anche quando le revisioni non erano attive. Il confronto avviene nel browser: i documenti restano sul computer di chi li apre, a meno che non scelga di condividerli con un link cifrato.

- Sito: https://raffronto.app
- App per Mac, Windows e Linux: https://raffronto.app/scarica

*In English: Raffronto compares two versions of a Word or PDF document side by side, in your browser. Try it at https://raffronto.app/en.*

## Sviluppo

Serve Node.js.

```sh
npm ci
npm run build
```

Il sito viene generato in `site/`. I sorgenti sono in `src/`: la pagina è `src/index.html`, con i testi in inglese e le traduzioni in `src/strings.it.json`.

Per provarlo in locale, compresi i link condivisi:

```sh
cd cloudflare
npm ci
npm run dev
```

- `cloudflare/`: pubblicazione su Cloudflare Workers e archivio dei link condivisi.
- `desktop/`: app per computer, fatta con Tauri ([istruzioni](desktop/README.md)).
- `brand/`: marchio e materiali grafici ([indicazioni](brand/README.md)).
- `tests/`: test in un browser reale, su documenti inventati (`tests/e2e.sh`).

## Licenza

[MIT](LICENSE), © 2026 16bit Srl.

I componenti di terzi mantengono la loro licenza, distribuita insieme ai file:

- [pdf.js](https://github.com/mozilla/pdf.js): Apache License 2.0
- [Instrument Sans](https://github.com/Instrument/instrument-sans) e [Instrument Serif](https://github.com/Instrument/instrument-serif): SIL Open Font License 1.1
