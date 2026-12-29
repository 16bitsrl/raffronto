#!/bin/zsh
# Notices of the third-party parts of the desktop app: the file made by desktop/scripts/licenses.mjs names every Rust
# crate linked into the app (listed here by "cargo tree", not by the script), with a license text for each, and pdf.js and
# the fonts. Needs Rust and "npm ci" in the project root.
# Usage: tests/licenses.sh [path of a built app, installer folder or .app: checks that it carries the same file]
set -u
ROOT=${0:A:h:h}
FILE=$ROOT/desktop/src-tauri/gen/THIRD-PARTY-LICENSES.txt
fail=0
pass() { echo "ok   $1"; }
bad() { echo "FAIL $1: $2"; fail=1; }

rm -f $FILE
(cd $ROOT/desktop && node scripts/licenses.mjs) >/dev/null 2>&1
if [[ ! -s $FILE ]]; then bad "avvisi di licenza" "file non generato"; exit 1; fi

host=$(rustc -vV | sed -n 's/^host: //p')
crates=(${(f)"$(cd $ROOT/desktop/src-tauri && cargo tree --locked -e normal --target $host --prefix none --format '{p}' | sed 's/ (.*//; s/ v/ /' | sort -u | grep -v '^raffronto ')"})
missing=()
for c in $crates; do grep -qxF -- "- $c" <(sed 's/ (.*//' $FILE) || missing+=($c); done
(( ${#crates} > 100 && ${#missing} == 0 )) && pass "tutte le ${#crates} librerie Rust dell'app sono elencate" || bad "librerie mancanti (${#crates} in tutto)" "${missing[*]}"

bads=()
for t in 'pdf.js' 'Instrument Sans' 'Instrument Serif' 'Rust standard library' 'SIL OPEN FONT LICENSE' 'Apache License' 'Mozilla Public License' 'Permission is hereby granted'; do grep -qF -- "$t" $FILE || bads+=($t); done
(( ${#bads} == 0 )) && pass "pdf.js, caratteri, libreria standard e testi delle licenze" || bad "testi mancanti" "${bads[*]}"

if [[ -n ${1:-} ]]; then
  inside=$(find $1 -name THIRD-PARTY-LICENSES.txt | head -1)
  [[ -n $inside ]] && cmp -s $inside $FILE && pass "l'app costruita contiene lo stesso file" || bad "file nell'app" "${inside:-assente}"
fi
exit $fail
