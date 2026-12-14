#!/usr/bin/env bash
# 本地把 cards/dreamword.zip.enc 解密成 cards/dreamword.zip（只在本机使用，已被 .gitignore 忽略）。
# 密码来源：CARDS_PASSWORD 环境变量 → .cards-password 文件 → 交互输入。
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
if [ -z "$PASS" ]; then
  printf '卡包密码: ' >&2
  read -r -s PASS
  printf '\n' >&2
fi
[ -n "$PASS" ] || { echo '密码为空' >&2; exit 1; }
[ -f cards/dreamword.zip.enc ] || { echo '找不到 cards/dreamword.zip.enc' >&2; exit 1; }

TMP="$(mktemp "${TMPDIR:-/tmp}/dreamword-XXXXXX.zip")"
trap 'rm -f "$TMP"' EXIT

if ! CARDS_PASSWORD="$PASS" openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
    -in cards/dreamword.zip.enc -out "$TMP" -pass env:CARDS_PASSWORD; then
  echo '解密失败：密码不对，或加密文件损坏' >&2
  exit 1
fi
python3 -c 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad' "$TMP" \
  || { echo '解出来的不是有效 zip' >&2; exit 1; }

mv "$TMP" cards/dreamword.zip
trap - EXIT
echo "已解密到 cards/dreamword.zip（$(du -h cards/dreamword.zip | cut -f1)）"
