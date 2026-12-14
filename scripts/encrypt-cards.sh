#!/usr/bin/env bash
# 卡包改过之后重新加密：cards/dreamword.zip → cards/dreamword.zip.enc（提交这个 .enc，明文的 zip 不提交）。
# 密码必须和 GitHub 仓库 Secret「CARDS_PASSWORD」一致。
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
[ -n "$PASS" ] || { echo '缺少密码：export CARDS_PASSWORD=...，或写进 .cards-password' >&2; exit 1; }
[ -f cards/dreamword.zip ] || { echo '找不到 cards/dreamword.zip' >&2; exit 1; }

python3 -c 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad; assert len(z.namelist()) >= 36' cards/dreamword.zip \
  || { echo 'cards/dreamword.zip 不是有效卡包（或不足 36 张）' >&2; exit 1; }

CARDS_PASSWORD="$PASS" openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt \
  -in cards/dreamword.zip -out cards/dreamword.zip.enc -pass env:CARDS_PASSWORD
echo "已生成 cards/dreamword.zip.enc（$(du -h cards/dreamword.zip.enc | cut -f1)），记得提交它"
