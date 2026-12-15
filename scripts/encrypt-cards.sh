#!/usr/bin/env bash
# 用 7z 强加密，把每个牌包单独打成 cards/packs/<id>.7z（并同步 cards/packs.json）。
# 用法：bash scripts/encrypt-cards.sh [图片文件夹 | 明文 zip]
# 默认源：cards/dreamword.plain.zip（本地保留，已被 .gitignore 忽略）
set -euo pipefail
cd "$(dirname "$0")/.."

find_7z() {
  if [ -n "${SEVENZIP:-}" ]; then echo "$SEVENZIP"; return 0; fi
  for c in 7z 7zz 7za; do if command -v "$c" >/dev/null 2>&1; then echo "$c"; return 0; fi; done
  if [ -x .tools/7zz ]; then echo "$PWD/.tools/7zz"; return 0; fi
  return 1
}
SEVENZIP="$(find_7z)" || { echo '找不到 7-Zip（7z/7zz），请安装后重试：brew install sevenzip' >&2; exit 1; }

SRC="${1:-cards/dreamword.plain.zip}"
PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
[ -n "$PASS" ] || { echo '缺少密码：export CARDS_PASSWORD=...，或写进 .cards-password' >&2; exit 1; }
[ -e "$SRC" ] || { echo "找不到源：$SRC" >&2; exit 1; }

TMP="$(mktemp -d)"
NEW="cards/packs.new"
cleanup() { rm -rf "$TMP" "$NEW"; }
trap cleanup EXIT

if [ -d "$SRC" ]; then
  cp -R "$SRC"/. "$TMP"/
else
  unzip -q "$SRC" -d "$TMP"
fi
find "$TMP" -name '__MACOSX' -prune -exec rm -rf {} + 2>/dev/null || true
find "$TMP" -name '.DS_Store' -delete 2>/dev/null || true
[ -f "$TMP/packs.json" ] || { echo '源里没有 packs.json（需要 {"packs":[{"id":"...","name":"..."}]}）' >&2; exit 1; }

IDS="$(python3 - "$TMP/packs.json" <<'PY'
import json, re, sys
with open(sys.argv[1], encoding='utf-8') as f:
    d = json.load(f)
packs = d.get('packs') if isinstance(d, dict) else None
if not isinstance(packs, list) or not packs:
    sys.exit('packs.json 里没有 packs 数组')
ids = []
for p in packs:
    pid = str(p.get('id') or '')
    if not re.fullmatch(r'[A-Za-z0-9_-]+', pid):
        sys.exit(f'牌包 id 不合法：{pid!r}')
    if pid in ids:
        sys.exit(f'牌包 id 重复：{pid}')
    ids.append(pid)
print('\n'.join(ids))
PY
)"
[ -n "$IDS" ] || { echo 'packs.json 里没有牌包' >&2; exit 1; }

rm -rf "$NEW"
mkdir -p "$NEW"
ROOT="$PWD"
TOTAL=0
while IFS= read -r id; do
  [ -n "$id" ] || continue
  DIR="$TMP/$id"
  [ -d "$DIR" ] || { echo "牌包 $id 没有目录 $id/" >&2; exit 1; }
  COUNT="$(find "$DIR" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.avif' \) ! -name 'preview.jpg' | wc -l | tr -d ' ')"
  [ "$COUNT" -ge 36 ] || { echo "牌包 $id 只有 $COUNT 张图片，至少需要 36 张" >&2; exit 1; }

  TARGET="$ROOT/$NEW/$id.7z"
  ( cd "$DIR" && "$SEVENZIP" a -t7z -mhe=on -mx=5 -p"$PASS" "$TARGET" . -xr!.DS_Store -xr!__MACOSX >/dev/null )
  "$SEVENZIP" t "-p$PASS" "$TARGET" >/dev/null || { echo "牌包 $id 加密后校验失败" >&2; exit 1; }
  if "$SEVENZIP" t -p"__definitely_wrong__" "$TARGET" >/dev/null 2>&1; then
    echo "牌包 $id 生成的 7z 没有加密，停止" >&2; exit 1
  fi
  TOTAL=$((TOTAL + COUNT))
done <<< "$IDS"

PACKS_N="$(printf '%s\n' "$IDS" | grep -c .)"
rm -rf cards/packs
mv "$NEW" cards/packs
cp "$TMP/packs.json" cards/packs.json
rm -f cards/dreamword.7z
echo "已生成 $PACKS_N 个单独的加密牌包 cards/packs/*.7z，共 $TOTAL 张"
