#!/usr/bin/env bash
# 用 7z 的强加密（AES-256，加密文件名）生成 cards/dreamword.7z（提交这个文件）。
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

TARGET="$PWD/cards/dreamword.7z"
rm -f "$TARGET" "$PWD/cards/dreamword.zip"
( cd "$TMP" && "$SEVENZIP" a -t7z -mhe=on -mx=5 -p"$PASS" "$TARGET" . >/dev/null )

# 校验 1：密码对，能完整测试通过
"$SEVENZIP" t -p"$PASS" "$TARGET" >/dev/null || { echo '加密后校验失败（密码对但测试不通过）' >&2; exit 1; }
# 校验 2：错误密码必须打不开（确认确实加密了）
if "$SEVENZIP" t -p"__definitely_wrong__" "$TARGET" >/dev/null 2>&1; then
  echo '生成的 7z 没有加密，停止' >&2; exit 1
fi

echo "已生成强加密卡包 cards/dreamword.7z（$COUNT 张，AES-256 + 文件名加密）"
