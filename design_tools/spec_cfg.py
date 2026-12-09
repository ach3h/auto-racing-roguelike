# 从 docs/mvp_spec.md §12.1 读取配置 JSON（唯一数值来源；脚本里不再写死数值）
import json, os, re

DEFAULT_SPEC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'mvp_spec.md')

def load(spec_path=None):
    path = spec_path or DEFAULT_SPEC
    text = open(path, encoding='utf-8').read()
    i = text.find('### 12.1')
    if i < 0:
        raise SystemExit(f'{path} 里找不到 "### 12.1" 小节')
    m = re.search(r'```json\s*\n(.*?)\n```', text[i:], re.S)
    if not m:
        raise SystemExit(f'{path} §12.1 后面找不到 ```json 代码块')
    cfg = json.loads(m.group(1))
    ver = re.search(r'MVP 规格文档 (v[\d.]+)', text)
    cfg['_specVersion'] = ver.group(1) if ver else '?'
    cfg['_specPath'] = os.path.normpath(path)
    return cfg

def pit_loss(cfg):
    p = cfg['pit']
    return p['laneTimeSec'] + p['stationarySec']
