#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SHIM_FILE="$SCRIPT_DIR/../assets/doc-html-shim.html"
DEFAULT_VERSION="4.5.0"
DEFAULT_MIRROR="https://maven.aliyun.com/repository/public"

TARGET=""
VERSION="$DEFAULT_VERSION"
MIRROR="$DEFAULT_MIRROR"
JAR=""
SPEC=""
SPEC_NAME="openapi"
GROUP_NAME=""
EXPECT_SHA256=""
FORCE=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: install-knife4j-ui.sh --target <dir> [options]

Install knife4j OpenAPI3 UI static assets, inject the JFinal swagger-config
shim, and optionally copy an OpenAPI spec + write swagger-config.json.

Required:
  --target <dir>        Destination, e.g. WebRoot/docs/knife4j

Options:
  --version <ver>       knife4j-openapi3-ui version (default: 4.5.0)
  --mirror <url>        Maven repository base (default: aliyun public)
  --jar <file>          Use a local jar instead of downloading
  --spec <file>         OpenAPI 3 JSON to copy to v3/api-docs/<spec-name>.json
  --spec-name <name>    Spec file base name (default: openapi)
  --group-name <name>   Display name in swagger-config (default: spec name)
  --sha256 <hex>        Fail if the jar SHA256 differs
  --force               Replace doc.html/webjars/img in a non-empty target
  --dry-run             Validate and print actions without writing the target
  -h, --help            Show this help

Requires: bash, node, curl (or wget), unzip (or jar).
EOF
}

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET="${2:-}"; shift 2 ;;
    --version) VERSION="${2:-}"; shift 2 ;;
    --mirror) MIRROR="${2:-}"; shift 2 ;;
    --jar) JAR="${2:-}"; shift 2 ;;
    --spec) SPEC="${2:-}"; shift 2 ;;
    --spec-name) SPEC_NAME="${2:-}"; shift 2 ;;
    --group-name) GROUP_NAME="${2:-}"; shift 2 ;;
    --sha256) EXPECT_SHA256="${2:-}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

[ -n "$TARGET" ] || die "--target is required"
[ -f "$SHIM_FILE" ] || die "shim asset not found: $SHIM_FILE"
case "$TARGET" in
  ""|"/"|"."|"..") die "refusing unsafe target: $TARGET" ;;
esac
case "$SPEC_NAME" in
  ""|*/*|*..*) die "--spec-name must be a simple file base name" ;;
esac
command -v node >/dev/null 2>&1 || die "node is required (JSON validation + shim injection)"
command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || die "curl or wget is required"

if [ -e "$TARGET" ] && [ ! -d "$TARGET" ]; then
  die "target exists and is not a directory: $TARGET"
fi
if [ -d "$TARGET" ] && [ -n "$(find "$TARGET" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]; then
  [ "$FORCE" -eq 1 ] || die "target is non-empty; pass --force to replace assets: $TARGET"
fi

if [ -n "$SPEC" ]; then
  [ -f "$SPEC" ] || die "spec not found: $SPEC"
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$SPEC" \
    || die "spec is not valid JSON: $SPEC"
fi

TMP_ROOT="${TMPDIR:-/tmp}"
TMP_DIR="$(mktemp -d "$TMP_ROOT/knife4j-ui.XXXXXX")"
cleanup() {
  case "$TMP_DIR" in
    "$TMP_ROOT"/knife4j-ui.*) rm -rf -- "$TMP_DIR" ;;
  esac
}
trap cleanup EXIT

JAR_PATH=""
if [ -n "$JAR" ]; then
  [ -f "$JAR" ] || die "jar not found: $JAR"
  JAR_PATH="$(cd "$(dirname "$JAR")" && pwd)/$(basename "$JAR")"
else
  JAR_PATH="$TMP_DIR/knife4j-openapi3-ui-$VERSION.jar"
  URL="${MIRROR%/}/com/github/xiaoymin/knife4j-openapi3-ui/$VERSION/knife4j-openapi3-ui-$VERSION.jar"
  printf 'Downloading %s\n' "$URL"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 2 --connect-timeout 15 -o "$JAR_PATH" "$URL"
  else
    wget -O "$JAR_PATH" "$URL"
  fi
fi
[ -s "$JAR_PATH" ] || die "jar is empty: $JAR_PATH"

SHA256="$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex"))' "$JAR_PATH")"
printf 'Jar SHA256: %s\n' "$SHA256"
if [ -n "$EXPECT_SHA256" ] && [ "$SHA256" != "$EXPECT_SHA256" ]; then
  die "SHA256 mismatch: expected $EXPECT_SHA256, got $SHA256"
fi

EXTRACT="$TMP_DIR/extract"
mkdir -p "$EXTRACT"
if command -v unzip >/dev/null 2>&1; then
  unzip -q "$JAR_PATH" -d "$EXTRACT" || die "unzip extraction failed"
elif command -v jar >/dev/null 2>&1; then
  (cd "$EXTRACT" && jar xf "$JAR_PATH") || die "jar extraction failed"
else
  die "unzip or jar is required"
fi
SRC="$EXTRACT/META-INF/resources"
[ -f "$SRC/doc.html" ] || die "doc.html not found under META-INF/resources in $JAR_PATH"
[ -d "$SRC/webjars" ] || die "webjars not found under META-INF/resources in $JAR_PATH"

printf 'Target: %s\n' "$TARGET"
printf 'Assets: %s\n' "$SRC"
if [ "$DRY_RUN" -eq 1 ]; then
  printf '[dry-run] would replace doc.html/webjars/img and copy the asset tree\n'
  [ -n "$SPEC" ] && printf '[dry-run] would copy spec to v3/api-docs/%s.json\n' "$SPEC_NAME"
  printf '[dry-run] would write v3/api-docs/swagger-config.json and inject the shim\n'
  exit 0
fi

mkdir -p "$TARGET"
if [ "$FORCE" -eq 1 ]; then
  for p in doc.html webjars img; do
    if [ -e "$TARGET/$p" ]; then
      rm -r -- "$TARGET/$p" || die "failed to remove old asset: $TARGET/$p"
    fi
  done
fi
cp -R "$SRC/." "$TARGET/" || die "failed to copy assets to $TARGET"

CONFIG_DIR="$TARGET/v3/api-docs"
mkdir -p "$CONFIG_DIR"
SPEC_PATH="$CONFIG_DIR/$SPEC_NAME.json"
if [ -n "$SPEC" ]; then
  cp -- "$SPEC" "$SPEC_PATH" || die "failed to copy spec"
fi

if [ -f "$SPEC_PATH" ]; then
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$SPEC_PATH" \
    || die "deployed spec is not valid JSON: $SPEC_PATH"
  OUT="$CONFIG_DIR/swagger-config.json"
  node -e '
    const fs = require("fs");
    const [specName, groupName, out] = process.argv.slice(1);
    const cfg = {
      configUrl: "./v3/api-docs/swagger-config",
      urls: [{ url: "./v3/api-docs/" + specName + ".json", name: groupName || specName }],
      validatorUrl: ""
    };
    fs.writeFileSync(out, JSON.stringify(cfg, null, 2) + "\n");
  ' "$SPEC_NAME" "$GROUP_NAME" "$OUT" || die "failed to write swagger-config.json"
  printf 'Config: %s\n' "$OUT"
else
  printf 'Config skipped: no spec at %s (pass --spec or place the file manually)\n' "$SPEC_PATH"
fi

node -e '
  const fs = require("fs");
  const [htmlPath, shimPath] = process.argv.slice(1);
  const start = "<!-- knife4j-static-shim:start -->";
  const end = "<!-- knife4j-static-shim:end -->";
  let html = fs.readFileSync(htmlPath, "utf8");
  while (html.indexOf(start) !== -1) {
    const a = html.indexOf(start);
    const b = html.indexOf(end, a);
    if (b === -1) throw new Error("unterminated shim marker block");
    let after = b + end.length;
    while (after < html.length && /\s/.test(html[after])) after++;
    html = html.slice(0, a) + html.slice(after);
  }
  const shim = fs.readFileSync(shimPath, "utf8").trim() + "\n";
  const appRe = /<script[^>]+src=["\x27]?webjars\/js\/app\.[^>]*>/i;
  if (appRe.test(html)) {
    html = html.replace(appRe, (m) => shim + m);
  } else if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, (m) => shim + m);
  } else {
    html += "\n" + shim;
  }
  const starts = (html.match(/<!-- knife4j-static-shim:start -->/g) || []).length;
  const ends = (html.match(/<!-- knife4j-static-shim:end -->/g) || []).length;
  if (starts !== 1 || ends !== 1) {
    throw new Error("shim marker count invalid: start=" + starts + " end=" + ends);
  }
  fs.writeFileSync(htmlPath, html);
' "$TARGET/doc.html" "$SHIM_FILE" || die "shim injection failed"

printf '\nInstalled knife4j UI %s\n' "$VERSION"
printf '  doc:  %s/doc.html\n' "$TARGET"
printf '  shim: marker=1\n'
printf 'Next: run scripts/verify-knife4j-static.sh --base <doc-dir-url>/ --spec %s.json --expect-paths <N> --context <CONTEXT_PATH>\n' "$SPEC_NAME"
