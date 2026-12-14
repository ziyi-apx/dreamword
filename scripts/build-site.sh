#!/usr/bin/env bash
# 组装要发布的站点：用 zip 密码解开 cards/dreamword.zip，
# 把图片重新打成一个**明文 zip** 放进 _site/（浏览器不会解密，只认明文 zip）。
# GitHub Actions 里由 .github/workflows/deploy.yml 调用；本地预览/测试也用它。
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
[ -n "$PASS" ] || { echo '缺少 CARDS_PASSWORD（线上来自 GitHub Secret CARDS_PASSWORD）' >&2; exit 1; }
[ -f cards/dreamword.zip ] || { echo '找不到 cards/dreamword.zip' >&2; exit 1; }

OUT="${SITE_DIR:-_site}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if ! unzip -q -P "$PASS" cards/dreamword.zip -d "$TMP" 2>/dev/null; then
  echo '解密失败：CARDS_PASSWORD 不对，或 cards/dreamword.zip 损坏' >&2
  exit 1
fi
COUNT="$(find "$TMP" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.avif' \) | wc -l | tr -d ' ')"
[ "$COUNT" -ge 36 ] || { echo "解出来的图片只有 $COUNT 张，至少需要 36 张" >&2; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT/cards"
OUT_CARDS="$(cd "$OUT/cards" && pwd)"
( cd "$TMP" && zip -q -r -X "$OUT_CARDS/dreamword.zip" . -x '.*' '*/.*' '__MACOSX/*' )
python3 -c 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert len(z.namelist()) >= 36' "$OUT/cards/dreamword.zip" \
  || { echo '生成的明文卡包校验失败' >&2; exit 1; }

cp index.html gallery.html "$OUT"/
cp -R css js "$OUT"/
cp .nojekyll "$OUT"/

echo "站点已生成到 $OUT/（$COUNT 张牌，卡包在站点里是明文，仅 _site 内存在）"
