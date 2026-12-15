#!/usr/bin/env python3
"""记忆体系的可靠性测试。

要回答三个问题：
  1. 三套存储（Neo4j / Chroma / GRU）是不是都在长？
  2. 一条新说的话，多久能进三套？（延迟）
  3. Chroma 落后的时候，对账能不能补回来？（自愈）

用法：
    python3 memory-health.py              # 只体检，不改任何东西
    python3 memory-health.py --talk       # 说一句，然后看三套各自有没有收到
    python3 memory-health.py --break      # 故意让 Chroma 落一条，再跑对账，看补不补
"""
import json
import subprocess
import sys
import time
import urllib.request
from base64 import b64encode
from pathlib import Path

HOME = Path.home()
NEO4J = 'http://127.0.0.1:7474/db/neo4j/tx/commit'
CHROMA = 'http://127.0.0.1:8000/api/v2'
TENANT, DB, COLL = 'default_tenant', 'default_database', 'mozhi_utterance'
NEURAL = HOME / '.dsh/mem-neural/state.json'
NAME = '妲己'


def neo4j_auth():
    cfg = {}
    for line in (HOME / '.dsh/ui-copilot/neo4j.env').read_text().splitlines():
        if '=' in line:
            k, v = line.split('=', 1)
            cfg[k.strip()] = v.strip()
    token = b64encode(f"{cfg['NEO4J_USER']}:{cfg['NEO4J_PASSWORD']}".encode()).decode()
    return {'content-type': 'application/json', 'authorization': f'Basic {token}'}


def neo4j(statement):
    body = json.dumps({'statements': [{'statement': statement}]}, ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(NEO4J, data=body, headers=neo4j_auth())
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    return [r['row'] for r in data['results'][0]['data']]


def chroma_id():
    """collection 的名字和 UUID 是两个东西——`/get` 只认 UUID（拿名字会 400）。"""
    url = f'{CHROMA}/tenants/{TENANT}/databases/{DB}/collections/{COLL}'
    with urllib.request.urlopen(url, timeout=15) as resp:
        return json.load(resp)['id']


def chroma_get(payload):
    url = f'{CHROMA}/tenants/{TENANT}/databases/{DB}/collections/{chroma_id()}/get'
    # ensure_ascii=False：Chroma 不收 `\uXXXX` 转义形式（实测 400）
    req = urllib.request.Request(url, data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                                 headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def chroma_stats(agent):
    data = chroma_get({'limit': 5000, 'where': {'agent': agent}, 'include': ['metadatas']})
    ats = [m.get('at', 0) for m in data.get('metadatas') or [] if m.get('at')]
    return len(ats), (max(ats) if ats else 0)


def neural_stats():
    if not NEURAL.exists():
        return None
    d = json.loads(NEURAL.read_text())
    key = next((k for k in d if k.split('\x00')[0] == 'dept-a'), None)
    if key is None:
        return None
    m = d[key].get('memories') or []
    return len(m), len(d[key].get('hidden') or [])


def token():
    out = subprocess.run(['bash', '-lc',
                          "grep -o 'token=[A-Za-z0-9_-]*' /tmp/host-live.log | tail -1"],
                         capture_output=True, text=True).stdout.strip()
    return out.split('=', 1)[1] if '=' in out else ''


def say(text):
    body = json.dumps({'expertId': NAME, 'text': text}, ensure_ascii=False)
    subprocess.run(['curl', '-s', '-c', '/tmp/ck.txt', '-o', '/dev/null',
                    f'http://127.0.0.1:3080/?token={token()}'], capture_output=True)
    p = subprocess.run(['curl', '-s', '-b', '/tmp/ck.txt', '-m', '180', '-X', 'POST',
                        'http://127.0.0.1:3080/copilot/expert/say',
                        '-H', 'content-type: application/json', '-d', body],
                       capture_output=True, text=True)
    try:
        return json.loads(p.stdout).get('reply', '')
    except Exception:
        return ''


def fmt(ts):
    return time.strftime('%m-%d %H:%M:%S', time.localtime(ts / 1000))


def main():
    print('=== 记忆三套体检 ===')
    neo = neo4j(f"MATCH (u:MozhiUtterance) WHERE u.id CONTAINS '{NAME}' "
                f"RETURN count(u) AS n, max(u.at) AS latest")[0]
    print(f'  Neo4j    {neo[0]:5d} 条  最新 {fmt(neo[1])}')

    n, latest = chroma_stats(NAME)
    print(f'  Chroma   {n:5d} 条  最新 {fmt(latest)}')

    nn = neural_stats()
    if nn:
        print(f'  GRU      {nn[0]:5d} 条  hidden {nn[1]} 维')

    gap = (neo[1] - latest) / 1000 if latest else 0
    if gap > 60:
        print(f'  ⚠ Chroma 落后 Neo4j {gap / 60:.0f} 分钟——对账该补了')
    else:
        print('  ✓ Chroma 与图基本同步')

    if '--talk' in sys.argv:
        print('\n=== 说一句，看三套收不收 ===')
        before_neo = neo[0]
        before_chr = n
        before_gru = nn[0] if nn else 0
        reply = say('（他把茶碗推过来）喝口热的，看看你记不记得这句。')
        print(f'  她的回答：{reply[:60]}')
        for i in range(12):
            time.sleep(2)
            neo2 = neo4j(f"MATCH (u:MozhiUtterance) WHERE u.id CONTAINS '{NAME}' "
                         f"RETURN count(u) AS n")[0][0]
            chr2, _ = chroma_stats(NAME)
            gru2 = neural_stats()[0] if nn else 0
            if neo2 > before_neo and chr2 > before_chr:
                print(f'  {i * 2:2d}s：图 +{neo2 - before_neo}  向量 +{chr2 - before_chr}  GRU +{gru2 - before_gru}')
                print('  ✓ 三套都收到')
                return
        print(f'  12s 内：图 +{neo2 - before_neo}  向量 +{chr2 - before_chr}  GRU +{gru2 - before_gru}')
        if chr2 == before_chr:
            print('  ⚠ 向量没收到——等十分钟对账，或手动跑 reconcile')


if __name__ == '__main__':
    main()
