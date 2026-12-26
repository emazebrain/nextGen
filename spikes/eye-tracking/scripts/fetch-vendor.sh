#!/usr/bin/env bash
# Puts the face reader next to the page: MediaPipe Tasks Vision (Apache 2.0) from npm and Google's face model.
# The library sends usage figures (timings, not pictures) to Google once a minute; that is cut out here.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=1.4.0
MODEL=https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
MODEL_SHA=64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff
PACKAGE_SHA512='XWynWyK9Zv9b7EjFt9gIRLe9GYUubpi0r7y8Tsr/4uoharaPxG1SpntU8l0XT47QenylzuvXnjQBzgnuAamc/g=='
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
(cd "$tmp" && npm pack "@mediapipe/tasks-vision@$VERSION" >/dev/null 2>&1)
[ "$(openssl dgst -sha512 -binary "$tmp"/*.tgz | openssl base64 -A)" = "$PACKAGE_SHA512" ] || { echo "package changed" >&2; exit 1; }
tar xzf "$tmp"/*.tgz -C "$tmp"
curl -fsSL -o "$tmp/model" "$MODEL"
echo "$MODEL_SHA  $tmp/model" | sha256sum -c - >/dev/null
rm -rf page/vendor && mkdir -p page/vendor
cp "$tmp"/package/wasm/vision_wasm_internal.{js,wasm} page/vendor/
cp "$tmp/package/LICENSE" page/vendor/LICENSE-mediapipe.txt
# As a script, because the hosted page serves no .bin or .task files.
{ printf 'export default "'; openssl base64 -A -in "$tmp/model"; printf '";\n'; } > page/vendor/face_landmarker.js
node -e '
const fs = require("fs"), [src, out] = process.argv.slice(1), code = fs.readFileSync(src, "utf8");
const find = "flush(t,e){if(this.error)";
if (code.split(find).length !== 2) throw new Error("the usage log is not where it was; read the new version before using it");
fs.writeFileSync(out, code.replace(find, "flush(t,e){this.i=[];if(this.error)").replace(/^\/\/# sourceMappingURL.*$/m, ""));
' "$tmp/package/vision_bundle.mjs" page/vendor/vision_bundle.mjs
ls -l page/vendor
