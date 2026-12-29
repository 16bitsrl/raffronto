#!/bin/zsh
# Raffronto is open source: every kind of page says so in the footer, and the download page next to the files, with a link to the
# public repository. Drives a real browser with playwright-cli.
# Usage: tests/open-source.sh   (called by tests/e2e.sh; URL= to run it on another copy of the site)
set -u
URL=${URL:-http://diff-tracker.test/}
S="raff-oss-$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 6)"
fail=0
playwright-cli -s=$S open $URL >/dev/null
run() { # name js-returning-'ok'
  local out
  out=$(playwright-cli -s=$S run-code "async page => { $2 }" 2>&1 | awk '/^### Result/{f=1;next} /^###/{f=0} f' | tr -d '\n')
  if [[ $out == '"ok"' ]]; then echo "ok   $1"; else echo "FAIL $1: $out"; fail=1; fi
}
BASE=${URL%/}
REPO=https://github.com/16bitsrl/raffronto

run "a fondo pagina, in ogni tipo di pagina e nelle due lingue: Open source porta al codice" \
  "const bad = []; for (const p of ['/', '/avvocati', '/scarica', '/privacy', '/termini', '/en', '/en/lawyers', '/en/download', '/en/privacy', '/en/terms']) { await page.goto('$BASE' + p); const a = page.locator('footer').getByRole('link', { name: 'Open source', exact: true }); const n = await a.count(); if (n !== 1 || !(await a.isVisible()) || await a.getAttribute('href') !== '$REPO') bad.push([p, n]); } return !bad.length ? 'ok' : JSON.stringify(bad);"

run "pagina di download: dice che l'app è open source, con il collegamento al codice" \
  "const bad = []; for (const [p, text] of [['/scarica', 'Raffronto è open source'], ['/en/download', 'Raffronto is open source']]) { await page.goto('$BASE' + p); const line = page.locator('main p').filter({ hasText: text }); if (await line.count() !== 1 || !(await line.isVisible()) || await line.getByRole('link').getAttribute('href') !== '$REPO') bad.push(p); } return !bad.length ? 'ok' : JSON.stringify(bad);"

playwright-cli -s=$S close >/dev/null
exit $fail
