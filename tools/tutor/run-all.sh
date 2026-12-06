#!/bin/sh
# Run every tutor test. Stops at the first failure. From the repo root: sh tools/tutor/run-all.sh
set -e
cd "$(dirname "$0")/../.."
N="${1:-500}"
echo "1/6 lesson index matches the lesson pages";      node tools/tutor/build-index.js . /tmp/tef-units-check.json >/dev/null
node -e 'const a=require("/tmp/tef-units-check.json"),b=require("./js/tutor/units.json");if(JSON.stringify(a.units)!==JSON.stringify(b.units)){console.log("FAIL: js/tutor/units.json is out of date. Rebuild it: node tools/tutor/build-index.js . js/tutor/units.json");process.exit(1)}console.log("index is up to date: "+b.units.length+" lessons")'
node tools/tutor/test-index.js . js/tutor/units.json | tail -1
echo "2/6 plan engine ($N random learners)";            node tools/tutor/test-planner.js js/tutor/units.json "$N" | tail -1
echo "3/6 tutor server function";                        node tools/tutor/test-core.js | tail -1
echo "4/6 planted bugs in the server function";          node tools/tutor/mutate-core.js
echo "5/6 planted bugs in the done-today logic";         node tools/tutor/mutate-planner-done.js
echo "6/6 real browser, desktop and phone";              NODE_PATH="${NODE_PATH:-/opt/npm-tools/node_modules}" node tools/tutor/test-browser.js | tail -1
echo "ALL TUTOR TESTS PASSED"
