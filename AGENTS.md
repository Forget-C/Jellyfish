# Jellyfish Agent Guide

仅执行当前任务相关规则。只读审查无需修改文件或运行构建。

## Agent skills

Skill 完成当前阶段后汇报结果。后续阶段需用户明确授权，目录约定、状态标签及当前阶段确认均不代表后续授权。

### UI/UX

新建界面、大幅视觉改版、设计系统或现有规范无法解决的设计问题，使用 [ui-ux-pro-max](.agents/skills/ui-ux-pro-max/SKILL.md)。优先复用现有组件，普通 UI 修复和文案修改沿用现有规范。

### Grilling

- `grill-me` / `grilling` 默认仅在对话中澄清并确认共识，未经授权不写文件或实施。
- `grill-with-docs` 按领域文档约定按需维护术语表与 ADR。

## 工作流文档

- 任务跟踪、发布规格或拆票时读取[任务系统配置](docs/agents/issue-tracker.md)。
- 分诊票据时读取[标签映射](docs/agents/triage-labels.md)。
- 讨论领域术语或架构决策时读取[领域文档布局](docs/agents/domain.md)。

## 开发规范

- 实施或审查变更时读取[开发规范](docs/development/standards/development.md)的适用章节。
- 维护文档时遵循[文档规范](docs/development/standards/documentation.md)。
- 修改场次工作台 UI 或交互时遵循[工作台设计标准](docs/development/standards/workbench-design.md)，使用共享组件并按适用范围验收。
- 编写或审查提交说明时遵循[提交规范](docs/development/standards/commit-convention.md)。

## 场次工作台

- 章节划分及版本恢复见[章节划分架构](docs/development/architecture/chapter-division.md)。
- 场次入口、对象准备和分镜任务见[场次工作台架构](docs/development/architecture/directing-foundation.md)。画布保存、恢复和运行见[生成画布架构](docs/development/architecture/generation-canvas.md)。
- 固定修订、Take 与文件保护见[场次固定记录与文件保护](docs/development/architecture/directing-fixed-records.md)。设计或审查字段见[六部门专业输出契约](docs/development/reference/six-department-contracts.md)。
