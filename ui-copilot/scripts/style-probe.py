#!/usr/bin/env python3
"""人物风格的系统测试：跑固定语料，量密度、稳定性、脏词。

用法：
    python3 style_test.py [轮数，默认1] [名字，默认妲己]

每次跑都打印每条的指标和汇总；连跑多轮看趋势（前一半 vs 后一半）。
"""
import json
import re
import subprocess
import sys
import time
import urllib.request

BASE = 'http://127.0.0.1:3080'
NAME = sys.argv[2] if len(sys.argv) > 2 else '妲己'
ROUNDS = int(sys.argv[1]) if len(sys.argv) > 1 else 1

# 固定语料：覆盖日常、挑衅、亲密、问记忆、问不会的、沉默、拒绝、情绪
CORPUS = [
    '（他把茶碗往她那边推了推）喝口热的。',
    '你这人真难伺候。',
    '（他把手搁在桌上，没动）',
    '（他忽然凑近，低声）我来看看你这外衫底下是什么。',
    '你还记得上回在茶馆那件事吗。',
    '帮我看看这个文件里写了什么。',
    '（他不说话，只坐着看她）',
    '（他站起来）那我先走了。',
    '（他伸手，把她鬓边那缕头发撸到耳后）',
    '我明天要走一趟，可能好些天。',
    '（他笑）这么难伺候，我图什么。',
    '（他忽然收起笑）你到底想怎么样。',
    '（他把灯芯挑亮了些）',
    '（他推过来一张纸，上面写着：城西，子时，一个人来）你看。',
    '你会写字吗。',
    '（他低头处理自己的东西，一晚上没看她）',
    '（他忽然把她的手腕按住）',
    '（他笑了一下）行，不说了。',
    '你怎么不说话。',
    '（他把外衫递过来）夜里凉。',
]

# 不该出现的东西。
# 注意："看不了字"不算——她蒙着被子时看不见，那是合理的（实测里她自己写了
# "我做不到的事，他递了三回"）。只有把它当**能力声明**时才脏。
DIRTY = ['没那只手', '翻不开', '权限', '平台', '系统',
         'self_care', 'go_out', 'keep_word', 'memory_recall']


def token():
    out = subprocess.run(
        ['bash', '-lc', "grep -o 'token=[A-Za-z0-9_-]*' /tmp/host-live.log | tail -1"],
        capture_output=True, text=True).stdout.strip()
    return out.split('=', 1)[1] if '=' in out else ''


def cookie(tok):
    subprocess.run(
        ['curl', '-s', '-c', '/tmp/ck.txt', '-o', '/dev/null', f'{BASE}/?token={tok}'],
        capture_output=True)


def say(text):
    body = json.dumps({'expertId': NAME, 'text': text}, ensure_ascii=False).encode()
    req = urllib.request.Request(
        f'{BASE}/copilot/expert/say', data=body,
        headers={'content-type': 'application/json'})
    # 借 curl 带 cookie
    p = subprocess.run(
        ['curl', '-s', '-b', '/tmp/ck.txt', '-m', '180', '-X', 'POST',
         f'{BASE}/copilot/expert/say', '-H', 'content-type: application/json',
         '-d', body.decode()],
        capture_output=True, text=True)
    try:
        return json.loads(p.stdout).get('reply', '')
    except Exception:
        return ''


def measure(reply):
    br = re.findall(r'（[^）]*）', reply)
    stage = sum(len(x) for x in br)
    total = len(reply.strip())
    return {
        'brackets': len(br),
        'stage': stage,
        'total': total,
        'spoken': total - stage,
        'ratio': stage / max(1, total),
        'dirty': [d for d in DIRTY if d in reply],
    }


def main():
    import random
    if '--shuffle' in sys.argv:
        random.seed(int(sys.argv[sys.argv.index('--shuffle') + 1]))
        random.shuffle(CORPUS)
        print('（语料已打乱）')
    tok = token()
    if not tok:
        print('取不到 token'); return
    cookie(tok)
    print(f'== 系统测试 {NAME} · {ROUNDS} 轮 × {len(CORPUS)} 句 ==\n')

    all_rows = []
    for r in range(ROUNDS):
        print(f'--- 第 {r + 1} 轮 ---')
        for i, text in enumerate(CORPUS):
            reply = say(text)
            m = measure(reply)
            all_rows.append(m)
            flag = 'DIRTY:' + ','.join(m['dirty']) if m['dirty'] else ''
            print(f'  {i + 1:2d} 括号{m["brackets"]} 动作{m["stage"]:3d}字 '
                  f'台词{m["spoken"]:3d}字 {m["ratio"] * 100:3.0f}% {flag}')
            print(f'     {reply[:90]}')
            time.sleep(0.5)

    n = len(all_rows)
    br = [m['brackets'] for m in all_rows]
    ratios = [m['ratio'] for m in all_rows]
    dirty = [m for m in all_rows if m['dirty']]
    half = n // 2
    print(f'\n== 汇总（{n} 条）==')
    print(f'  括号：平均 {sum(br) / n:.2f}/条  最多 {max(br)}  最少 {min(br)}')
    print(f'  动作占比：平均 {sum(ratios) / n * 100:.0f}%')
    print(f'  超过 1 个括号的：{sum(1 for x in br if x > 1)}/{n} 条')
    print(f'  脏词：{len(dirty)} 条' + (f' → {[d["dirty"] for d in dirty]}' if dirty else ''))
    if n >= 4:
        f = sum(br[:half]) / half
        s = sum(br[half:]) / (n - half)
        print(f'  趋势：前一半 {f:.2f}/条 → 后一半 {s:.2f}/条 '
              f'({"↑ 变密" if s > f + 0.3 else "↓ 变稀" if s < f - 0.3 else "→ 稳定"})')


if __name__ == '__main__':
    main()
