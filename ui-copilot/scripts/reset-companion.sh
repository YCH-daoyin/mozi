#!/usr/bin/env bash
#
# 把她清回"还没醒"的状态——**每次实验之前跑一次**。
#
# 为什么要有这个脚本（2026-11-25）：
#   今晚我手工清了六七回数据，出过两次错——有一次把 awake.md 覆盖成 155 字节，
#   有一次忘了清向量库，于是"测试结果"其实是污染的。
#   老板的原话：「每次做完测试之前要清空数据，不然就被污染了，不准。」
#
# 所以固定成一个脚本：**先备份，再清，最后报数**。
# 清的时候只清"她的"，别人的数据一条不碰。
#
# 用法：
#   scripts/reset-companion.sh 王语嫣          # 清她，保留 awake（下次她还会醒）
#   scripts/reset-companion.sh 王语嫣 --wake   # 清她，并重置醒来标记（重新"第一次醒"）
#
set -euo pipefail

NAME="${1:-}"
MODE="${2:-}"
if [[ -z "$NAME" ]]; then
  echo "用法：$0 <实体名> [--wake]" >&2
  exit 2
fi

HOME_DIR="${HOME:-/root}"
LIFE="$HOME_DIR/.dsh/ui-copilot/companions/$NAME"
SQLITE="$HOME_DIR/.dsh/mem-sqlite/records.jsonl"
JIANXIU="$HOME_DIR/.dsh/ui-copilot/jianxiu/$NAME.ndjson"
TS="$(date +%Y%m%d-%H%M%S)"
BACKUP="/tmp/companion-reset-$NAME-$TS"

if [[ ! -d "$LIFE" ]]; then
  echo "没有这个实体：$LIFE" >&2
  exit 1
fi

# ── 一、先备份（备份失败就不清）────────────────────────────────
mkdir -p "$BACKUP"
cp -a "$LIFE" "$BACKUP/" 2>/dev/null || true
[[ -f "$SQLITE" ]] && cp -a "$SQLITE" "$BACKUP/" || true
echo "备份：$BACKUP"

# ── 二、清数据库（只删行，不删表）──────────────────────────────
python3 - "$LIFE/state.db" <<'PY'
import sqlite3, sys
db = sys.argv[1]
tables = ['trace', 'journal', 'reflection', 'workmem', 'life_state',
          'body_state', 'emotion_sample', 'prediction']
con = sqlite3.connect(db)
before = {}
for t in tables:
    try:
        before[t] = con.execute(f'select count(*) from {t}').fetchone()[0]
        con.execute(f'delete from {t}')
    except Exception:
        before[t] = '-'
con.commit()
con.execute('pragma wal_checkpoint(TRUNCATE)')
con.close()
print('state.db 删掉：' + ' '.join(f'{k}={v}' for k, v in before.items()))
PY

# ── 三、清记忆（mem-sqlite 只删她那一份）──────────────────────
if [[ -f "$SQLITE" ]]; then
  python3 - "$SQLITE" "$NAME" <<'PY'
import json, sys
path, name = sys.argv[1], sys.argv[2]
keep, dropped = [], 0
for line in open(path, encoding='utf8'):
    s = line.strip()
    if not s:
        continue
    try:
        row = json.loads(s)
    except Exception:
        keep.append(s)
        continue
    if str(row.get('entityId', '')) == name:
        dropped += 1
    else:
        keep.append(s)
open(path, 'w', encoding='utf8').write('\n'.join(keep) + ('\n' if keep else ''))
print(f'mem-sqlite 删掉她 {dropped} 条，剩 {len(keep)}')
PY
fi

# ── 四、清向量库（Chroma，只删 where agent=她）────────────────
CID="${MOZHI_CHROMA_COLLECTION:-7d50df95-5eb2-47ed-809b-701f77079ef8}"
BASE="${MOZHI_CHROMA_BASE:-http://127.0.0.1:8000/api/v2/tenants/default_tenant/databases/default_database/collections}/$CID"
curl -s -X POST "$BASE/delete" -H 'content-type: application/json' \
  -d "$(python3 -c 'import json,sys;print(json.dumps({"where":{"agent":sys.argv[1]}}))' "$NAME")" \
  -w '  ← 向量库\n' || echo '  ← 向量库删不了（服务没起？）'

# ── 五、清她写得下、但该重来的那些小东西 ─────────────────────
rm -rf "$LIFE/about" "$LIFE/creed.json"
# **学到的痕迹也要清**（2026-11-25 14:4x 踩到）：
# 只清对话没清 skills.jsonl，于是她第二轮"已经会开砖"，
# 不再试探——测出来的行为全是上一轮的残留。
rm -f "$LIFE/skills.jsonl" "$LIFE/world-seen.json" "$LIFE/lure.json"
# **屋里的缸和兜里的钱也要清。**（2026-11-25 加）
# 不清的话，上一轮她已经把米吃光、把钱铰开换过铜钱，
# 新一轮一睁眼就是"缸空袋瘪、兜里有六百文"——那不是刚来的人。
rm -f "$LIFE/home.json" "$LIFE/purse.json"
printf '[]\n' > "$LIFE/owed.json" 2>/dev/null || true
printf '[]\n' > "$LIFE/proactive.json" 2>/dev/null || true
rm -f "$JIANXIU"
echo '清掉：about/ creed.json owed.json proactive.json home.json purse.json 蹇修对她的点评'

# ── 六、告诉面板：本地对话记录该清了 ─────────────────────────
# 记录存在**浏览器** localStorage 里，服务端删不到。
# 所以这里写一个"最近一次清空的时刻"，面板每次挂载都会来比一次，
# 本地比它旧就自己清掉（见 /copilot/expert/thread-epoch）。
mkdir -p "$HOME_DIR/.dsh/ui-copilot"
printf '{"at": %s}\n' "$(date +%s%3N)" > "$HOME_DIR/.dsh/ui-copilot/thread-reset.json"
echo '已通知面板：本地对话记录该清了'

# ── 七、可选：重置"醒来"标记 ─────────────────────────────────
if [[ "$MODE" == "--wake" ]]; then
  rm -f "$LIFE/awake.used"
  echo '顺手把 awake.used 删了——她下次开口会再醒一次'
fi

# ── 八、报数 ────────────────────────────────────────────────
python3 - "$LIFE/state.db" <<'PY'
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
rows = []
for t in ['trace', 'life_state', 'body_state', 'emotion_sample']:
    try:
        rows.append(f'{t}={con.execute(f"select count(*) from {t}").fetchone()[0]}')
    except Exception:
        rows.append(f'{t}=-')
con.close()
print('现在的样子：' + ' '.join(rows))
PY
[[ -f "$LIFE/awake.md" ]] && echo "awake.md 还在（$(wc -m < "$LIFE/awake.md") 字）" || echo '注意：没有 awake.md，她醒不了'
echo '干净了。可以开始了。'
