#!/usr/bin/env bash
set -euo pipefail

BASE=""
SPEC="openapi.json"
EXPECT_PATHS=""
CONTEXT=""
CONTROL="__no_such_knife4j_asset__.json"
CONTROL_EXPECT="404"
COOKIE_FILE=""
ALLOW_NO_SHIM=0
TIMEOUT=20
PASS=0
FAIL=0

usage() {
  cat <<'EOF'
Usage: verify-knife4j-static.sh --base <url> [options]

Fail-fast verification for a static knife4j deployment.

Required:
  --base <url>           doc directory URL, must end with /
                         e.g. http://127.0.0.1:8080/MonitorAppPro/docs/knife4j/

Options:
  --spec <file>          Spec file name in swagger-config (default: openapi.json)
  --expect-paths <n>     Assert the spec has exactly n paths
  --context <path>       Assert servers[0].url equals this contextPath
  --control <path>       Fabricated path for the negative control
                         (default: __no_such_knife4j_asset__.json)
  --control-expect <c>   Expected control status (default: 404)
  --cookie-file <file>   Netscape cookie file for authenticated environments
  --allow-no-shim        Skip the shim marker check (framework serves
                         extension-less paths natively)
  --timeout <sec>        curl max time (default: 20)
  -h, --help             Show this help

Requires: bash, node, curl.
EOF
}

die() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --spec) SPEC="${2:-}"; shift 2 ;;
    --expect-paths) EXPECT_PATHS="${2:-}"; shift 2 ;;
    --context) CONTEXT="${2:-}"; shift 2 ;;
    --control) CONTROL="${2:-}"; shift 2 ;;
    --control-expect) CONTROL_EXPECT="${2:-}"; shift 2 ;;
    --cookie-file) COOKIE_FILE="${2:-}"; shift 2 ;;
    --allow-no-shim) ALLOW_NO_SHIM=1; shift ;;
    --timeout) TIMEOUT="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

[ -n "$BASE" ] || die "--base is required"
command -v node >/dev/null 2>&1 || die "node is required"
command -v curl >/dev/null 2>&1 || die "curl is required"
case "$BASE" in */) ;; *) BASE="$BASE/" ;; esac
case "$SPEC" in ""|*/*|*..*) die "--spec must be a simple file name" ;; esac
if [ -n "$EXPECT_PATHS" ]; then
  case "$EXPECT_PATHS" in *[!0-9]*) die "--expect-paths must be an integer" ;; esac
fi
case "$TIMEOUT" in ""|*[!0-9]*) die "--timeout must be an integer" ;; esac
if [ -n "$COOKIE_FILE" ] && [ ! -f "$COOKIE_FILE" ]; then
  die "cookie file not found: $COOKIE_FILE"
fi
if [ -n "$CONTEXT" ]; then
  case "$CONTEXT" in /*) ;; *) CONTEXT="/$CONTEXT" ;; esac
  if [ "$CONTEXT" != "/" ]; then CONTEXT="${CONTEXT%/}"; fi
fi
CONTROL="${CONTROL#/}"

TMP_ROOT="${TMPDIR:-/tmp}"
TMP_DIR="$(mktemp -d "$TMP_ROOT/knife4j-verify.XXXXXX")"
cleanup() {
  case "$TMP_DIR" in
    "$TMP_ROOT"/knife4j-verify.*) rm -rf -- "$TMP_DIR" ;;
  esac
}
trap cleanup EXIT

CURL_OPTS=(-sS -L --max-time "$TIMEOUT")
if [ -n "$COOKIE_FILE" ]; then
  CURL_OPTS+=(-b "$COOKIE_FILE")
fi

fetch() {
  local url="$1" out="$2" code
  code="$(curl "${CURL_OPTS[@]}" -o "$out" -w '%{http_code}' "$url" 2>/dev/null || true)"
  printf '%s' "${code:-000}"
}

pass() { PASS=$((PASS + 1)); printf 'PASS  %s\n' "$*"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL  %s\n' "$*"; }

json_ok() {
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$1" 2>/dev/null
}

json_paths() {
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.keys(j.paths||{}).length)' "$1"
}

json_server() {
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(((j.servers||[])[0]||{}).url||"")' "$1"
}

DOC_URL="${BASE}doc.html"
DOC_BODY="$TMP_DIR/doc.html"
DOC_CODE="$(fetch "$DOC_URL" "$DOC_BODY")"
if [ "$DOC_CODE" = "200" ]; then
  pass "doc.html 200"
  if grep -q 'webjars/' "$DOC_BODY"; then
    pass "doc.html references webjars"
  else
    fail "doc.html has no webjars reference"
  fi
  if [ "$ALLOW_NO_SHIM" -eq 0 ]; then
    if grep -qF 'knife4j-static-shim:start' "$DOC_BODY" && grep -qF 'knife4j-static-shim:end' "$DOC_BODY"; then
      pass "doc.html has shim markers"
    else
      fail "doc.html shim markers missing"
    fi
  else
    pass "shim marker check skipped (--allow-no-shim)"
  fi
  APP_PATH="$(grep -oE 'webjars/js/app\.[A-Za-z0-9._-]+\.js' "$DOC_BODY" | head -n 1 || true)"
  if [ -n "$APP_PATH" ]; then
    APP_CODE="$(fetch "${BASE}${APP_PATH}" "$TMP_DIR/app.js")"
    if [ "$APP_CODE" = "200" ]; then
      pass "app js 200 ($APP_PATH)"
    else
      fail "app js expected 200 got $APP_CODE ($APP_PATH)"
    fi
  else
    fail "app js reference not found in doc.html"
  fi
else
  fail "doc.html expected 200 got $DOC_CODE ($DOC_URL)"
fi

CFG_URL="${BASE}v3/api-docs/swagger-config.json"
CFG_BODY="$TMP_DIR/swagger-config.json"
CFG_CODE="$(fetch "$CFG_URL" "$CFG_BODY")"
SPEC_BODY=""
if [ "$CFG_CODE" = "200" ]; then
  pass "swagger-config.json 200"
  if json_ok "$CFG_BODY"; then
    pass "swagger-config.json valid JSON"
    URLS="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const u of (j.urls||[]))console.log(u.url||"")' "$CFG_BODY")"
    if [ -n "$URLS" ]; then
      pass "swagger-config urls non-empty"
      while IFS= read -r rel; do
        [ -n "$rel" ] || continue
        case "$rel" in
          http://*|https://*|/*)
            fail "urls[].url must be relative: $rel"
            continue
            ;;
        esac
        resolved="$(node -e 'console.log(new URL(process.argv[2], process.argv[1]).href)' "$BASE" "$rel")"
        spec_file="$TMP_DIR/spec-$(printf '%s' "$rel" | tr -cd 'A-Za-z0-9._-').json"
        spec_code="$(fetch "$resolved" "$spec_file")"
        if [ "$spec_code" = "200" ]; then
          if json_ok "$spec_file"; then
            paths="$(json_paths "$spec_file")"
            pass "spec 200 ($rel, paths=$paths)"
            case "$rel" in
              */"$SPEC"|"$SPEC") SPEC_BODY="$spec_file" ;;
            esac
          else
            fail "spec invalid JSON ($rel)"
          fi
        else
          fail "spec expected 200 got $spec_code ($rel)"
        fi
      done <<< "$URLS"
    else
      fail "swagger-config urls empty"
    fi
  else
    fail "swagger-config.json invalid JSON"
  fi
else
  fail "swagger-config.json expected 200 got $CFG_CODE ($CFG_URL)"
fi

if [ -n "$SPEC_BODY" ]; then
  if [ -n "$EXPECT_PATHS" ]; then
    actual_paths="$(json_paths "$SPEC_BODY")"
    if [ "$actual_paths" = "$EXPECT_PATHS" ]; then
      pass "paths=$actual_paths (expected $EXPECT_PATHS)"
    else
      fail "paths=$actual_paths expected $EXPECT_PATHS"
    fi
  fi
  if [ -n "$CONTEXT" ]; then
    server="$(json_server "$SPEC_BODY")"
    if [ "$server" = "$CONTEXT" ]; then
      pass "servers[0].url=$server"
    else
      fail "servers[0].url=$server expected $CONTEXT"
    fi
  fi
else
  fail "spec $SPEC not found in swagger-config urls"
fi

CONTROL_URL="${BASE}${CONTROL}"
CONTROL_CODE="$(fetch "$CONTROL_URL" "$TMP_DIR/control.body")"
if [ "$CONTROL_CODE" = "$CONTROL_EXPECT" ]; then
  pass "control path $CONTROL_CODE ($CONTROL)"
else
  fail "control path expected $CONTROL_EXPECT got $CONTROL_CODE ($CONTROL)"
  if [ "$CONTROL_EXPECT" = "404" ]; then
    printf '      hint: a login redirect means the control needs --cookie-file; use --control-expect to match the environment\n'
  fi
fi

printf '\nPASS=%d FAIL=%d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
