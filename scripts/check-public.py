#!/usr/bin/env python3
"""发布前隐私与密钥检查。发现命中即返回非零退出码。"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SKIP_DIRS = {'.git', 'node_modules', 'lib'}

RULES = {
    '私有路径': re.compile(r'/home/ych\b|/home/ycx_share\b'),
    '个人标识': re.compile(r'姚崇华|姚|YCH-daoyin|yaochonghua'),
    '密钥': re.compile(r'sk-(?!test\b)[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}'),
    'Bearer/Authorization': re.compile(r'(?i)authorization\s*[:=]\s*["\']?bearer\s+[A-Za-z0-9._-]{12,}'),
    '邮箱': re.compile(r'[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}'),
    '手机号': re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)'),
    '私网地址': re.compile(r'\b(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+\b'),
    '凭据赋值': re.compile(r'(?i)(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*[\'"][^\'"]{8,}[\'"]'),
}

BLOCKED_NAMES = re.compile(
    r'(^|/)(orders\.json|life_state|state\.db|voice-engine\.json|experts\.json|'
    r'\.env|.*\.pem|.*\.key|.*\.log|.*\.(?:png|jpe?g|gif|webp|svg|ico)|'
    r'events\.jsonl|gossip\.ndjson|presence\.json|ledger\.json)$',
    re.IGNORECASE,
)


def main() -> int:
    findings = []
    for path in sorted(ROOT.rglob('*')):
        rel = path.relative_to(ROOT).as_posix()
        if not path.is_file() or any(part in SKIP_DIRS for part in path.parts):
            continue
        if rel == 'scripts/check-public.py':
            continue
        if BLOCKED_NAMES.search(rel):
            findings.append((rel, 0, '禁止文件名'))
            continue
        if path.suffix.lower() in {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.gz'}:
            continue
        text = path.read_text(errors='ignore')
        for line_no, line in enumerate(text.splitlines(), 1):
            for name, rule in RULES.items():
                if rule.search(line):
                    findings.append((rel, line_no, name))
    if findings:
        for rel, line_no, name in findings[:200]:
            print(f'{rel}:{line_no}: {name}')
        print(f'共 {len(findings)} 处命中，禁止发布。', file=sys.stderr)
        return 1
    print('OK: 未发现隐私或密钥命中。')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
