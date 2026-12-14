#!/usr/bin/env bash
# 用 zip 自带的密码加密卡包，生成 cards/dreamword.zip（提交这个文件）。
# 用法：bash scripts/encrypt-cards.sh [图片文件夹 | 明文 zip]
# 默认源：cards/dreamword.plain.zip（本地保留，已被 .gitignore 忽略）
set -euo pipefail
cd "$(dirname "$0")/.."

SRC="${1:-cards/dreamword.plain.zip}"
PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
[ -n "$PASS" ] || { echo '缺少密码：export CARDS_PASSWORD=...，或写进 .cards-password' >&2; exit 1; }
[ -e "$SRC" ] || { echo "找不到源：$SRC" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
if [ -d "$SRC" ]; then
  cp -R "$SRC"/. "$TMP"/
else
  unzip -q "$SRC" -d "$TMP"
fi
find "$TMP" -name '__MACOSX' -prune -exec rm -rf {} + 2>/dev/null || true
find "$TMP" -name '.DS_Store' -delete 2>/dev/null || true

COUNT="$(find "$TMP" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.avif' \) | wc -l | tr -d ' ')"
[ "$COUNT" -ge 36 ] || { echo "只有 $COUNT 张图片，至少需要 36 张" >&2; exit 1; }

TARGET="$PWD/cards/dreamword.zip"
rm -f "$TARGET"
( cd "$TMP" && zip -q -r -X -P "$PASS" "$TARGET" . -x '.*' '*/.*' '__MACOSX/*' )

# 校验：能用同一个密码解开，且图片数量一致
CHECK="$(mktemp -d)"
trap 'rm -rf "$TMP" "$CHECK"' EXIT
unzip -q -P "$PASS" "$TARGET" -d "$CHECK"
GOT="$(find "$CHECK" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.avif' \) | wc -l | tr -d ' ')"
[ "$GOT" = "$COUNT" ] || { echo "加密后校验失败（$GOT/$COUNT）" >&2; exit 1; }

echo "已生成加密卡包 cards/dreamword.zip（$COUNT 张，zip 自带密码）"
