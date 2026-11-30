#!/usr/bin/env bash
# assert-vite-base.sh <dist-dir> <expected-base>
# 校验 Vite 产物中 HTML 的本地资源引用是否命中目标 base，并确认被引用文件存在。
set -u

usage() {
  echo "usage: $0 <dist-dir> <expected-base>" >&2
  echo "  e.g. $0 dist /            # 根路径部署" >&2
  echo "       $0 dist /exampleapp/   # 子路径部署" >&2
  exit 2
}

dist="${1:-}"
base="${2:-}"
[ -n "$dist" ] && [ -n "$base" ] || usage

[ -d "$dist" ] || { echo "FAIL: dist dir not found: $dist" >&2; exit 2; }

case "$base" in
  /*) ;;
  *) echo "FAIL: expected base must be root-absolute (start with /): $base" >&2; exit 2 ;;
esac

if [ "${base%/}" = "" ]; then
  norm="/"
else
  norm="${base%/}/"
fi
assets_prefix="${norm}assets/"

htmls="$(find "$dist" -type f -name '*.html' | sort)"
[ -n "$htmls" ] || { echo "FAIL: no .html file under $dist" >&2; exit 1; }

html_count=0
checked=0
mismatches=0
missing=0

while IFS= read -r html; do
  [ -n "$html" ] || continue
  html_count=$((html_count + 1))

  refs="$(grep -oE '(src|href)="[^"]+"' "$html" 2>/dev/null \
    | sed -E 's/^(src|href)="//; s/"$//' \
    | sort -u)"

  while IFS= read -r ref; do
    [ -n "$ref" ] || continue

    case "$ref" in
      http://*|https://*|//*|data:*|mailto:*|javascript:*|\#*) continue ;;
    esac

    # 本脚本只校验根绝对路径；相对路径无法仅凭字符串判定目标 base。
    case "$ref" in
      /*) ;;
      *) continue ;;
    esac

    path="${ref%%[?#]*}"

    is_asset=0
    case "$path" in
      */assets/*) is_asset=1 ;;
    esac

    if [ "$is_asset" -eq 1 ]; then
      checked=$((checked + 1))
      case "$path" in
        "$assets_prefix"*)
          rel="${path#"$norm"}"
          if [ ! -f "$dist/$rel" ]; then
            echo "FAIL missing file: $ref (expected $dist/$rel)" >&2
            missing=$((missing + 1))
          fi
          ;;
        *)
          echo "FAIL wrong asset base: $ref (expected prefix $assets_prefix)" >&2
          mismatches=$((mismatches + 1))
          ;;
      esac
    else
      # 非资源引用也应落在目标 base 内，例如 favicon。
      case "$path" in
        "$norm"*) ;;
        *)
          echo "FAIL ref escapes base: $ref (expected prefix $norm)" >&2
          mismatches=$((mismatches + 1))
          ;;
      esac
    fi
  done <<< "$refs"
done <<< "$htmls"

if [ "$checked" -eq 0 ]; then
  echo "FAIL: no asset reference found in $html_count html file(s) under $dist" >&2
  exit 1
fi

if [ "$mismatches" -gt 0 ] || [ "$missing" -gt 0 ]; then
  echo "FAIL: $mismatches wrong-base ref(s), $missing missing file(s) (checked $checked asset ref(s) in $html_count html)" >&2
  exit 1
fi

echo "OK: $html_count html, $checked asset ref(s) match $assets_prefix and all files exist"
