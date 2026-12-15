#!/usr/bin/env bash
# 组装要发布的站点：用 7z 密码解开 cards/dreamword.7z，
# 按牌包把牌面摊成 _site/cards/<包id>/001.jpg … 并生成 cards/manifest.json。
# GitHub Actions 里由 .github/workflows/deploy.yml 调用；本地预览/测试也用它。
set -euo pipefail
cd "$(dirname "$0")/.."

find_7z() {
  if [ -n "${SEVENZIP:-}" ]; then echo "$SEVENZIP"; return 0; fi
  for c in 7z 7zz 7za; do if command -v "$c" >/dev/null 2>&1; then echo "$c"; return 0; fi; done
  if [ -x .tools/7zz ]; then echo "$PWD/.tools/7zz"; return 0; fi
  return 1
}
SEVENZIP="$(find_7z)" || { echo '找不到 7-Zip（7z/7zz），请安装后重试：brew install sevenzip' >&2; exit 1; }

PASS="${CARDS_PASSWORD:-}"
if [ -z "$PASS" ] && [ -f .cards-password ]; then PASS="$(tr -d '\r\n' < .cards-password)"; fi
[ -n "$PASS" ] || { echo '缺少 CARDS_PASSWORD（线上来自 GitHub Secret CARDS_PASSWORD）' >&2; exit 1; }
[ -f cards/dreamword.7z ] || { echo '找不到 cards/dreamword.7z' >&2; exit 1; }

OUT="${SITE_DIR:-_site}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if ! "$SEVENZIP" x -y "-p$PASS" "-o$TMP" cards/dreamword.7z >/dev/null 2>&1; then
  echo '解密失败：CARDS_PASSWORD 不对，或 cards/dreamword.7z 损坏' >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT/cards"
OUT_CARDS="$(cd "$OUT/cards" && pwd)"

SUMMARY="$(python3 - "$TMP" "$OUT_CARDS" <<'PY'
import json, os, re, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
exts = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'}
nat = lambda s: [int(t) if t.isdigit() else t.lower() for t in re.split(r'(\d+)', s)]

def list_images(d):
    out = []
    for root, dirs, names in os.walk(d):
        dirs.sort(key=nat)
        for n in names:
            if n.startswith('.') or os.path.splitext(n)[1].lower() not in exts:
                continue
            out.append(os.path.relpath(os.path.join(root, n), d))
    return sorted(out, key=nat)

meta = None
packs_json = os.path.join(src, 'packs.json')
if os.path.isfile(packs_json):
    with open(packs_json, encoding='utf-8') as f:
        meta = json.load(f)

packs = []  # (id, name, base_dir, files)
if isinstance(meta, dict) and isinstance(meta.get('packs'), list) and meta['packs']:
    for p in meta['packs']:
        pid = str(p.get('id') or '')
        name = str(p.get('name') or pid)
        if not re.fullmatch(r'[A-Za-z0-9_-]+', pid):
            sys.stderr.write(f'牌包 id 不合法：{pid!r}\n')
            sys.exit(1)
        base = os.path.join(src, pid)
        if not os.path.isdir(base):
            sys.stderr.write(f'牌包 {name}（{pid}）找不到目录 {pid}/\n')
            sys.exit(1)
        files = list_images(base)
        if len(files) < 36:
            sys.stderr.write(f'牌包 {name} 只有 {len(files)} 张图片，至少需要 36 张\n')
            sys.exit(1)
        packs.append((pid, name, base, files))
else:
    files = list_images(src)
    if len(files) < 36:
        sys.stderr.write(f'只有 {len(files)} 张图片，至少需要 36 张\n')
        sys.exit(1)
    packs.append(('all', '全部牌面', src, files))

manifest = {'packs': []}
total = 0
for pid, name, base, files in packs:
    outdir = os.path.join(dst, pid)
    os.makedirs(outdir, exist_ok=True)
    mfiles = []
    for i, rel in enumerate(files, 1):
        out_name = f"{i:03d}{os.path.splitext(rel)[1].lower()}"
        shutil.copyfile(os.path.join(base, rel), os.path.join(outdir, out_name))
        mfiles.append(out_name)
    manifest['packs'].append({'id': pid, 'name': name, 'files': mfiles})
    total += len(mfiles)

with open(os.path.join(dst, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False)
print(f'{len(packs)} 个牌包，共 {total} 张牌')
PY
)"

cp index.html gallery.html "$OUT"/
cp -R css js "$OUT"/
cp .nojekyll "$OUT"/

echo "站点已生成到 $OUT/（$SUMMARY，按牌包按需加载）"
