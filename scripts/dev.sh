#!/usr/bin/env bash
# 本地测试：解密卡包 → 组装 _site/ → 起一个静态服务器。
# 用法：bash scripts/dev.sh [端口，默认 8765]
# 打开 http://localhost:8765/?local 可单机多标签测试。
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${1:-${PORT:-8765}}"
bash scripts/build-site.sh
echo "打开 http://localhost:${PORT}/?local 测试（多个标签页都带 ?local）"
exec python3 -m http.server "$PORT" --directory _site
