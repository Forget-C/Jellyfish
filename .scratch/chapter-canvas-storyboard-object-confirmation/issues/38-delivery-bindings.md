# 38: 交付镜头与图片连线

**What to build:** 保留逐镜修正、分段、不同图片及明确排除，重开不串图。

**Blocked by:** 34、36

**Status:** ready-for-agent

Resolution: completed

- [x] 沿用描述卡、参考卡、场次文本及镜头连线，保留交付场次实际使用的不同图片，仅同图同用途可复用。
- [x] 逐镜修正、镜头与分段、原文来源、显式指定和排除均随原关联保留，不能把所有镜头改用首图或靠卡名重建关系。
- [x] 真实浏览器交付跨场多图及同镜双形象的方案，保存并重开，逐镜核对连线和具体选图，改名后引用仍稳定。

对应本规格用户故事 83、90。

## Comments

- `dadccbf30` 已合入 `codex-object-delivery`。storyboardAppearancePlanning、storyboardReferences 和类型检查通过，验证单镜改图、重开、恢复继承及保留排除。
