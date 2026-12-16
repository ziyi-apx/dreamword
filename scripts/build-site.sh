#!/usr/bin/env bash
# 组装要发布的站点：按 cards/packs.json 逐个用密码解开 cards/packs/<id>.7z，
# 把牌面摊成 _site/cards/<id>/001.jpg … 并生成 cards/manifest.json。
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
[ -f cards/packs.json ] || { echo '找不到 cards/packs.json' >&2; exit 1; }

IDS="$(python3 - cards/packs.json <<'PY'
import json, re, sys
with open(sys.argv[1], encoding='utf-8') as f:
    d = json.load(f)
packs = d.get('packs') if isinstance(d, dict) else None
if not isinstance(packs, list) or not packs:
    sys.exit('cards/packs.json 里没有 packs 数组')
ids = []
for p in packs:
    pid = str(p.get('id') or '')
    if not re.fullmatch(r'[A-Za-z0-9_-]+', pid):
        sys.exit(f'牌包 id 不合法：{pid!r}')
    ids.append(pid)
print('\n'.join(ids))
PY
)"

OUT="${SITE_DIR:-_site}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/packs"

while IFS= read -r id; do
  [ -n "$id" ] || continue
  [ -f "cards/packs/$id.7z" ] || { echo "找不到牌包 cards/packs/$id.7z" >&2; exit 1; }
  mkdir -p "$TMP/packs/$id"
  if ! "$SEVENZIP" x -y "-p$PASS" "-o$TMP/packs/$id" "cards/packs/$id.7z" >/dev/null 2>&1; then
    echo "解密牌包 $id 失败：CARDS_PASSWORD 不对，或 cards/packs/$id.7z 损坏" >&2
    exit 1
  fi
done <<< "$IDS"

rm -rf "$OUT"
mkdir -p "$OUT/cards"
OUT_CARDS="$(cd "$OUT/cards" && pwd)"

SUMMARY="$(python3 - "$TMP/packs" "$OUT_CARDS" cards/packs.json <<'PY'
import json, os, re, shutil, sys
src, dst, meta_path = sys.argv[1], sys.argv[2], sys.argv[3]
exts = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'}
nat = lambda s: [int(t) if t.isdigit() else t.lower() for t in re.split(r'(\d+)', s)]

def list_images(d):
    out = []
    for root, dirs, names in os.walk(d):
        dirs.sort(key=nat)
        for n in names:
            if n.startswith('.') or n == 'preview.jpg' or os.path.splitext(n)[1].lower() not in exts:
                continue
            out.append(os.path.relpath(os.path.join(root, n), d))
    return sorted(out, key=nat)

with open(meta_path, encoding='utf-8') as f:
    meta = json.load(f)
packs = meta.get('packs') if isinstance(meta, dict) else None
if not isinstance(packs, list) or not packs:
    sys.stderr.write('cards/packs.json 里没有 packs 数组\n')
    sys.exit(1)

manifest = {'packs': []}
total = 0
for p in packs:
    pid = str(p.get('id') or '')
    name = str(p.get('name') or pid)
    d = os.path.join(src, pid)
    if not os.path.isdir(d):
        sys.stderr.write(f'牌包 {name}（{pid}）没有解出目录\n')
        sys.exit(1)
    files = list_images(d)
    if len(files) < 36:
        sys.stderr.write(f'牌包 {name} 只有 {len(files)} 张图片，至少需要 36 张\n')
        sys.exit(1)
    outdir = os.path.join(dst, pid)
    os.makedirs(outdir, exist_ok=True)
    mfiles = []
    for i, rel in enumerate(files, 1):
        out_name = f"{i:03d}{os.path.splitext(rel)[1].lower()}"
        shutil.copyfile(os.path.join(d, rel), os.path.join(outdir, out_name))
        mfiles.append(out_name)
    manifest['packs'].append({'id': pid, 'name': name, 'files': mfiles})
    preview_src = os.path.join(d, 'preview.jpg')
    preview_url = None
    if os.path.isfile(preview_src):
        previews_dir = os.path.join(os.path.dirname(dst), 'previews')
        os.makedirs(previews_dir, exist_ok=True)
        shutil.copyfile(preview_src, os.path.join(previews_dir, f'{pid}.jpg'))
        preview_url = f'previews/{pid}.jpg'
    manifest['packs'][-1]['preview'] = preview_url
    total += len(mfiles)

with open(os.path.join(dst, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False)
print(f'{len(packs)} 个牌包，共 {total} 张牌')
PY
)"

cp index.html gallery.html "$OUT"/
cp -R css js "$OUT"/
cp .nojekyll "$OUT"/

# 生成联机网络配置：可用 TURN_* / PEER_* 环境变量注入 TURN 或自定义 PeerServer；
# 都没设置时使用仓库里的 js/net-config.js 默认值（STUN）。
if [ -n "${TURN_URL:-}" ] || [ -n "${PEER_HOST:-}" ]; then
OUT_JS="$(cd "$OUT/js" && pwd)"
python3 - "$OUT_JS/net-config.js" <<'PY'
import json, os, sys
path = sys.argv[1]
stun = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478']
ice = [{'urls': stun}]
turn_urls = [u.strip() for u in os.environ.get('TURN_URL', '').split(',') if u.strip()]
if turn_urls:
    turn = {'urls': turn_urls}
    user = os.environ.get('TURN_USERNAME', '').strip()
    cred = os.environ.get('TURN_PASSWORD', '').strip()
    if user:
        turn['username'] = user
    if cred:
        turn['credential'] = cred
    ice.append(turn)
cfg = {'iceServers': ice}
host = os.environ.get('PEER_HOST', '').strip()
if host:
    po = {'host': host}
    port = os.environ.get('PEER_PORT', '').strip()
    if port:
        try:
            po['port'] = int(port)
        except ValueError:
            sys.exit('PEER_PORT 必须是数字')
    p = os.environ.get('PEER_PATH', '').strip()
    if p:
        po['path'] = p
    key = os.environ.get('PEER_KEY', '').strip()
    if key:
        po['key'] = key
    secure = os.environ.get('PEER_SECURE', '').strip().lower()
    if secure in ('1', 'true', 'yes'):
        po['secure'] = True
    elif secure in ('0', 'false', 'no'):
        po['secure'] = False
    cfg['peerOptions'] = po
with open(path, 'w', encoding='utf-8') as f:
    f.write('window.DW_NET = ' + json.dumps(cfg, ensure_ascii=False) + ';\n')
print('网络配置：TURN=' + ('是' if turn_urls else '否') + '，自定义信令=' + ('是' if host else '否'))
PY
elif [ -f .rtc-config-snippet ]; then
  # 本地放 Metered 等给出的 RTC 配置片段（已被 .gitignore 忽略，不会上传）
  OUT_JS="$(cd "$OUT/js" && pwd)"
  command -v node >/dev/null 2>&1 || { echo '找到了 .rtc-config-snippet，但本机没有 node，无法解析' >&2; exit 1; }
  node - .rtc-config-snippet "$OUT_JS/net-config.js" <<'NODE'
const fs = require('fs');
const vm = require('vm');
const [srcPath, outPath] = process.argv.slice(2);
const src = fs.readFileSync(srcPath, 'utf8');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(src + '\n;globalThis.__iceServers = (typeof iceServers !== "undefined") ? iceServers : (globalThis.__iceServers || []);', ctx);
const ice = ctx.__iceServers;
if (!Array.isArray(ice) || !ice.length) {
  console.error('snippet 里没有 iceServers 数组');
  process.exit(1);
}
fs.writeFileSync(outPath, 'window.DW_NET = ' + JSON.stringify({ iceServers: ice }) + ';\n');
console.log('网络配置：来自本地 .rtc-config-snippet（' + ice.length + ' 个 ICE 条目）');
NODE
else
  echo "网络配置：使用 js/net-config.js 默认值（STUN）"
fi

echo "站点已生成到 $OUT/（$SUMMARY，按牌包按需加载）"
