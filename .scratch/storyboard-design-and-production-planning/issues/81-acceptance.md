# 81: 同版验收与历史结论

**What to build:** 逐项核对 130 条故事、76 个场景、40 组布局与全部前置票，保留原失败和待验状态。（S09a 用户故事 120、128、129、130）

**Blocked by:** 41, 70, 71, 72, 73, 74, 75, 76, 77, 78, 80

**Status:** ready-for-agent

**验收边界**　汇总同一目标版本前 80 票的有效证据。按已有业务入口定向复核缺口，保持各阶段原始结论和分母，不追加真实模型或媒体调用。

**规格对照**　J-01、J-02、J-03、J-04

- [ ] 按同一目标版本逐票回查前 80 票，覆盖 130 条用户故事和 76 个编号场景，逐条件列预期、实际、依据、最早偏离、修复和复验，缺证与未进入单列。
- [ ] 核对十种视口双主题双语言的四十组真实操作、两种编写对照、生成与审查及修正分项结果、独立有效成果全部保留和各段视频请求为零的证据。
- [ ] 分别报告 V1、受控 V2、真实浏览器、隔离 MySQL、S08 实际上游与 S05b 双来源。41 缺证时保留待联验，不宣称全部通过，不用受控结果判定真实语义。
- [ ] 保留 S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮和第 81～84 票未验证等原记录与分母。实际交付、媒体实收和历史释放移交各自阶段。
- [ ] 只复用条件相同且未受变更影响的证据，区分通过、部分通过、失败、受阻、未执行、未进入、缺证、待联验与未验证。保留最少合成证据，不含密钥、私有链接、真实项目内容或模型内部推理。

## Comments

### 06fbcc431 可证范围汇总

1. 部分通过。[逐项清单](../81-evidence.md)按本次集成树固定 80 票原记录、325 项条件（含本票五项）、168 条边、130 故事、76 场景。首次核对只计空框会漏掉 28 的四项，复核两种框共 320 + 5。按原票版本查阅，未取得同一目标版本全部业务回放，缺证不转通过。
2. 部分通过。J-01 两版各二十组，断点八组另补，未执行同版全矩阵，真机未验。J-02 见 30、61，J-03 见 79，保留、文本与视频分别计数。受控漏报、误报、未修复和新阻断保留。未见每一票每段独立视频计数，不用正控推断未测段。
3. 待联验。41 的直接前置 40 已有手工样本。核对 S05b 60、61，候选建档与跨项目副本仍缺真实选定链路，0/2，未进入双来源运行时核对。独立专项见清单，不能签收全部。
4. 通过记录核对。原记录不变。S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮、第 81～84 票未验证均保留原始版本和分母。本期 80 的重开样本不替代历史结果。实际写入交 S09b，画布接收交 S10a，实际制作与实收交 S10b，保护和释放交 S12b。
5. 通过记录核对。仅索引合成证据，未扩大原样本。未修改产品、共享接口、迁移、测试或原验收框。无新增业务测试边界，无运行时首败或修复。仅按原票复核记录，未另跑全量，无本票进程、库或临时存储，保留票树。

从仓库根目录复核原票与清单计数、链接和条件（Python 3.13.5 通过）。此命令仅核对文档，不执行浏览器或业务测试。

```sh
python3 - <<'PY'
from pathlib import Path
from itertools import product
import re

root = Path('.scratch/storyboard-design-and-production-planning')
report = (root / '81-evidence.md').read_text()
spec = (root / 'spec.md').read_text()
for path, line in re.findall(r'\(([^()]+?\.md)#L(\d+)\)', report):
    assert (root / path).read_text().splitlines()[int(line)-1].strip()
edges = 0
for ticket in sorted((root / 'issues').glob('[0-9][0-9]-*.md')):
    n = ticket.name[:2]
    body = ticket.read_text().split('## Comments')[0]
    deps = re.findall(r'\d+', re.search(r'Blocked by:\*\* (.*)', body)[1])
    heading = report.split(f'### {n} ')[1].splitlines()[0]
    assert deps == re.findall(r'#t(\d+)', heading)
    edges += len(deps)
    for j, expected in enumerate(re.findall(r'^- \[.\] (.+)', body, re.M), 1):
        row = report.split(f'| [{n}.{j}](')[1].splitlines()[0]
        assert expected in row and '[L' in row
assert edges == 168 and len(re.findall(r'^\| \[\d\d\.\d\]', report, re.M)) == 325
assert set(map(int,re.findall(r'^\| \[(\d+)\]\(spec', report,re.M))) == set(range(1,131))
cases = set(re.findall(r'^\| ([A-J]-\d+) ', spec,re.M))
assert len(cases) == 76 and cases == set(re.findall(r'^\| \[([A-J]-\d+)\]',report,re.M))
sizes = re.findall(r'^\| (\d+)×(\d+) ', spec,re.M)
layouts = {'-'.join([w,h,l,t]) for (w,h),l,t in product(sizes,['zh-CN','en-US'],['mist','solid'])}
assert len(layouts) == 40 and layouts == set(re.findall(r'^\| (\d+-\d+-\S+) ',report,re.M))
PY
```
