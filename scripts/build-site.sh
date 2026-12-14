#!/usr/bin/env bash
# 组装要发布的站点：解密卡包 + 只复制该公开的文件到 _site/。
# GitHub Actions 里由 .github/workflows/deploy.yml 调用；本地也可以用来预览真正的发布产物。
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${CARDS_PASSWORD:-}"
[ -n "$PASS" ] || { echo '缺少 CARDS_PASSWORD（线上来自 GitHub Secret CARDS_PASSWORD）' >&2; exit 1; }
[ -f cards/dreamword.zip.enc ] || { echo '找不到 cards/dreamword.zip.enc' >&2; exit 1; }

OUT="${SITE_DIR:-_site}"
rm -rf "$OUT"
mkdir -p "$OUT/cards"

CARDS_PASSWORD="$PASS" openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -in cards/dreamword.zip.enc -out "$OUT/cards/dreamword.zip" -pass env:CARDS_PASSWORD
python3 -c 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad' "$OUT/cards/dreamword.zip" \
  || { echo '解密出来的卡包无效（检查 CARDS_PASSWORD 是否和加密时一致）' >&2; exit 1; }

cp index.html gallery.html "$OUT"/
cp -R css js "$OUT"/
cp .nojekyll "$OUT"/

echo "站点已生成到 $OUT/（不含 README、脚本、加密文件）"
du -sh "$OUT" | cut -f1
