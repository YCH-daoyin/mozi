#!/usr/bin/env python3
"""把 Neo4j 里已有 embedding 的原话回填进 Chroma。

用在哪：`chromaCollection()` 曾经把"连不上"缓存成 null，导致一段时间里
图在写、向量没写（实测 675 条 / 两小时）。这一版修好之后，用这个脚本补齐。

幂等：id 跟图里的节点同一个，重复跑只会覆盖。
用法：python3 backfill-chroma.py [起始时间戳毫秒]
"""
import json
import sys
import urllib.request
from base64 import b64encode
from pathlib import Path

NEO4J = 'http://127.0.0.1:7474/db/neo4j/tx/commit'
CHROMA = 'http://127.0.0.1:8000/api/v2'
TENANT = 'default_tenant'
DB = 'default_database'
COLLECTION = 'mozhi_utterance'


def neo4j_auth():
    env = Path.home() / '.dsh/ui-copilot/neo4j.env'
    cfg = {}
    for line in env.read_text().splitlines():
        if '=' in line:
            k, v = line.split('=', 1)
            cfg[k.strip()] = v.strip()
    token = b64encode(f"{cfg['NEO4J_USER']}:{cfg['NEO4J_PASSWORD']}".encode()).decode()
    return {'content-type': 'application/json', 'authorization': f'Basic {token}'}


def neo4j(statement):
    body = json.dumps({'statements': [{'statement': statement}]}).encode()
    req = urllib.request.Request(NEO4J, data=body, headers=neo4j_auth())
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
    if data.get('errors'):
        raise RuntimeError(data['errors'][0]['message'])
    return data['results'][0]['data']


def chroma_collection_id():
    url = f'{CHROMA}/tenants/{TENANT}/databases/{DB}/collections/{COLLECTION}'
    with urllib.request.urlopen(url, timeout=10) as resp:
        return json.load(resp)['id']


def upsert(cid, rows):
    url = f'{CHROMA}/tenants/{TENANT}/databases/{DB}/collections/{cid}/upsert'
    body = json.dumps({
        'ids': [r['id'] for r in rows],
        'embeddings': [r['embedding'] for r in rows],
        'documents': [r['text'] for r in rows],
        'metadatas': [{'agent': r['agent'], 'role': r['role'], 'at': r['at']} for r in rows],
    }).encode()
    req = urllib.request.Request(url, data=body, headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.status


def main():
    since = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    cid = chroma_collection_id()
    # 只取带向量的（embed 失败的那些本来也进不了 Chroma）
    rows = neo4j(
        'MATCH (u:MozhiUtterance) '
        'WHERE u.at > %d AND u.embedding IS NOT NULL AND size(u.embedding) > 0 '
        'RETURN u.id AS id, u.role AS role, u.text AS text, u.at AS at, u.embedding AS embedding '
        'ORDER BY u.at' % since
    )
    print(f'待回填 {len(rows)} 条（since={since}）')
    done = 0
    for start in range(0, len(rows), 100):
        batch = []
        for item in rows[start:start + 100]:
            rid, role, text, at, emb = item['row']
            # id 形如 ns:agent:at:role
            parts = str(rid).split(':')
            agent = parts[1] if len(parts) >= 4 else ''
            batch.append({'id': rid, 'role': role, 'text': text, 'at': at,
                          'embedding': emb, 'agent': agent})
        status = upsert(cid, batch)
        done += len(batch)
        print(f'  {done}/{len(rows)}  http={status}')
    print(f'完成：{done} 条')


if __name__ == '__main__':
    main()
