# S06e 最终前端浏览器复验

固定工作树 /private/tmp/jellyfish-s06e，提交 20577a4603dea604bb8c35e6ca1ca20e80682a98。开始时工作树干净，磁盘可用约 40 GiB。仅用合成章、公开 API、隔离 SQLite、Worker、本地受控提供方和无头 Chrome。每个脚本或子场景新建临时目录，实际导入集成树 backend。未使用 --lost 或拦截回执的 Ownership。各脚本独立取证。

## 复跑

在集成树根目录运行。用下表每行脚本和参数替换示例，保持每轮独立 TMPDIR。允许 Chrome 与本机端口监听。

```sh
pnpm --dir front run typecheck
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
pnpm --dir front run test:unit
export CANVAS_TEST_PYTHON=/Users/extreme/Projects/github.com/jellyfish/backend/.venv/bin/python
unset JELLYFISH_BROWSER_OUTPUT
TMPDIR="$(mktemp -d /private/tmp/s06e-browser.XXXXXXXX)" node front/tests/chapterOutlineUpdate.browser.mjs --merged
```

## 原始结果

退出码 0 表示脚本通过。后三列按各轮隔离日志的公开 POST 201 统计，仅代表创建成功。分析任务和提供方实收分列，未列实收不推作零。

|脚本及参数|退出码|建章|分析任务|创意任务|
|---|---|---|---|---|
|chapterOutlineUpdate.browser.mjs --merged|0|1|5|0|
|chapterOutlineFidelity.browser.mjs|0|1|11|0|
|chapterOutlineUpdate.browser.mjs --layouts|0|1|5|0|
|chapterFactEntries.browser.mjs|0|3|18|1|
|chapterOutlineUpdate.browser.mjs|0|1|5|0|
|chapterPartialAdoption.browser.mjs|0|1|6|0|
|chapterOutlineUpdate.browser.mjs --during=outline|0|1|5|0|
|chapterOutlineUpdate.browser.mjs --during=raw|0|1|5|0|
|chapterStoryFacts.browser.mjs|0|4|27|1|
|chapterOutlineUpdate.browser.mjs --during=reason|0|1|5|0|
|chapterParticipants.browser.mjs|0|1|5|0|
|chapterOutlineViews.browser.mjs|0|8|42|0|
|chapterOutlineUpdate.browser.mjs --during=discard|0|1|5|0|
|chapterFactLayouts.browser.mjs|0|1|43|0|
|chapterBatchReferences.browser.mjs|0|1|0|0|
|chapterOutline.browser.mjs|0|4|17|0|
|chapterReviewNavigation.browser.mjs|0|1|2|0|
|chapterOwnerGap.browser.mjs|0|1|4|0|
|chapterFactReferences.browser.mjs|0|1|6|0|
|chapterOutlineDraft.browser.mjs|0|0|8|1|
|chapterBatchGaps.browser.mjs|0|0|5|0|
|chapterOutline.browser.mjs --takeover-only|0|1|5|0|
|chapterClassificationReview.browser.mjs|0|1|0|0|
|chapterDeliveries.browser.mjs|0|1|6|0|
|chapterOccurrences.browser.mjs|0|1|5|0|
|chapterHistory.browser.mjs|0|1|0|0|
|chapterStorage.browser.mjs|0|3|0|0|
|chapterLegacySummary.browser.mjs|0|11|0|0|
|chapterFactCitations.browser.mjs|0|0|5|0|
|chapterStopAnalysis.browser.mjs|0|1|1|0|
|chapterFactUses.browser.mjs|0|1|5|0|
|chapterReview.browser.mjs|0|3|2|0|

实际执行 32 次，按相同参数最后一次原脚本结果统计 32 组，通过 32 组。

## 三入口

FactEntries 逐章输出依次为入口、章 ID、当章分析任务数、累计分析实收、累计创意实收。

```
创意取用 67bb0d6b-d780-44d5-8c22-a8f4096a36cd 6 7 1
直接输入 2de32479-41ec-4431-b8f6-823f5c70e4fa 6 14 1
编辑已有 3806735e-86d7-4808-8276-c2bae8542675 6 21 1
```

## 四十种布局

事实栏为通过组的任务 ID，核对空态、处理中、受阻、分散依据、返回、暂缓、焦点和未交输入。预览与列表走独立章。纯色采用键盘 Enter，渐变使用模拟点按，文字由 fill 输入。跨宽度保留自定义内容，列表检索并验证末行和编辑入口，最后一组进入编辑。原文预览仅宽度至少 1024 检查。未逐格保存、未逐格交替两种输入，无真机。

|视口|主题|语言|事实|长概述预览|正式列表|
|---|---|---|---|---|---|
|1920x1080|solid|zh-CN|699420b3a9ae4bcdab2fe9b52b13b507|通过|通过|
|1920x1080|solid|en-US|df6887c62302475a83dd7cdca0bade25|通过|通过|
|1920x1080|mist|zh-CN|dfd466180f064423b28ebcb20c04d4d0|通过|通过|
|1920x1080|mist|en-US|9a6bd2696039471d91d77cb07ba7a1fc|通过|通过|
|1440x900|solid|zh-CN|c33cbb7313b34b5f83ca547e5c797562|通过|通过|
|1440x900|solid|en-US|da3b6fe6b0534c7da3f1a6c23c439b30|通过|通过|
|1440x900|mist|zh-CN|b6e49204df504b3ab9cc23b9ac11b367|通过|通过|
|1440x900|mist|en-US|536054f055124282bc5ed9d04fec1d64|通过|通过|
|1366x768|solid|zh-CN|ef2ea573edc04eab83ebd31f5bb8f391|通过|通过|
|1366x768|solid|en-US|42a829297bb149a3a6b82ca7677355e5|通过|通过|
|1366x768|mist|zh-CN|54b1f20a59ad481e9f576f22a963b26f|通过|通过|
|1366x768|mist|en-US|b321a82ecdf04dc4beb83fedf51aff94|通过|通过|
|1024x768|solid|zh-CN|a8379d6a0e9640a5bda82599c9b6ce28|通过|通过|
|1024x768|solid|en-US|b8f3f6cb305e4a93a8a3e3aec7bd5bdb|通过|通过|
|1024x768|mist|zh-CN|fd52574b40b64216a8cbbe8f9aa5836f|通过|通过|
|1024x768|mist|en-US|28a29862daac49f89968b560d5e31987|通过|通过|
|1024x440|solid|zh-CN|308e8c8899c84b46a956067c1aff8ede|通过|通过|
|1024x440|solid|en-US|7aacebdef9e4457f8626f3cdc03d9f43|通过|通过|
|1024x440|mist|zh-CN|224e0294c70243cca7106ac907297a4d|通过|通过|
|1024x440|mist|en-US|38652afc9f7243169f7d063aa0ad5960|通过|通过|
|390x844|solid|zh-CN|348e4789de144171b969b996daafb92f|通过|通过|
|390x844|solid|en-US|abedad43d46d440aabd74ac02283d3a3|通过|通过|
|390x844|mist|zh-CN|047222f557704305a38cbd94e5c54774|通过|通过|
|390x844|mist|en-US|2348f11c4850482397da96c7199e3e63|通过|通过|
|375x768|solid|zh-CN|06cec13f302a4a2fbba134187c703f83|通过|通过|
|375x768|solid|en-US|8eb1275af2f240dc97b16144a363a3eb|通过|通过|
|375x768|mist|zh-CN|933e65f734484014b491d509615e5445|通过|通过|
|375x768|mist|en-US|fce309ff48714654a18da58c874bf9f8|通过|通过|
|767x800|solid|zh-CN|e0eedea020bc4494beadbb0f9763e379|通过|通过|
|767x800|solid|en-US|872877c8318047a7b60e477f8e7c5f45|通过|通过|
|767x800|mist|zh-CN|53819312ca754621b71cc833a8a6f517|通过|通过|
|767x800|mist|en-US|2bb2ef27e1924463962ff6b77cae64a3|通过|通过|
|768x800|solid|zh-CN|0ad5f83f600a45d596fec054a7680450|通过|通过|
|768x800|solid|en-US|a5e8651e368f4a239efbc356104d9e5b|通过|通过|
|768x800|mist|zh-CN|4c8ce93230be4355b9ea9d797512e4ac|通过|通过|
|768x800|mist|en-US|f62238d5a0264ab5b7adffafe86016f0|通过|通过|
|683x384|solid|zh-CN|ffacb91fd9484a059c63e2ce2ff59cc4|通过|通过|
|683x384|solid|en-US|7c62ffee3e9e4d829b748691c1dd0490|通过|通过|
|683x384|mist|zh-CN|4babee37e29c46cdae7f39d4bc914ba2|通过|通过|
|683x384|mist|en-US|76eaf02c632c4220b40d9d36304169a5|通过|通过|

## 复验与边界

- pnpm 类型检查通过，Node 24.22.1 下 pnpm 单测 149 项通过。保留 Vite 嵌套 CSS、动态导入、旧浏览器数据与 Node 弃用提示。
- 初验 efbbc2b79 的原始日志摘录和逐组报告保留在 [初验报告](runs.md)。该版首次沙箱端口和 Chrome 失败，授权后执行。Participants 曾出现选择老年和页面加载超时，BatchReferences 曾在接管后等待待核对超时。最终 20577a460 这两份原始脚本均首次通过。
- efbbc2b79 下 OutlineViews 第 148 行和 OutlineFidelity 第 87 行分别期望认知、共同条件错误，却收到「请核对概述与所引事实」。20577a460 保留原断言，两个脚本均全程通过。OutlineViews 逐章成功的汇总文本如下，含无接收、旁听、拒信、改信、次日取得等对照。

- 早晨阿旧误以为眼镜归林渡，收起眼镜。
- 早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。
- 早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。阿旧离开，未听见澄清。
- 早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。小周听见了澄清。
- 早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。阿旧听清后拒信。
- 早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。阿旧听清后改信。
- 早晨阿旧相信林渡是物主，午间小周转述林渡的自称。次日林渡买下眼镜。
- 早晨阿旧误认林渡是物主，午间小周转述林渡的自称。次日林渡买下眼镜。

- 新增 --merged 保留与采用预览均通过。应用后正式概述尚未改变，保存后重读概述「灯亮门开。」和单项「谁点灯开门？」。更新仅增加一次分析实收。PartialAdoption 核对已核对原句、两项逐项往返和返回总览，验证隐藏关联、暂缓、取消、403 后状态未改以及保存重开。
- FactEntries 每章分类、身份、指代、事实、首次大纲和更新各一项，另一次物主复核，三章共 18 项分析任务，分析实收 21 次，创意实收 1 次。观察范围内预览、权限切换、定位、保存和检索重开未额外调用。手改两处后删除设备重启句，保留手改行动，应用到编辑稿未提前命中新词，保存重开后「眼镜转递」命中且「设备初停」不再命中。未证实三个版本同时显示。
- StoryFacts 另库创建 4 章，含模型能力不足时仅创建标题。三入口各 9 项分析，共实收 27 次，另建 1 项创意任务。两组结果独立，不能视为同一章。

## 结论

20577a460 独立重跑初验的 31 个组合及新增 --merged，共 32 个组合首次全部通过。40 组布局各自完成事实、对照和列表检查。Outline 默认有意留白、关键缺失、次要、中断四组通过，接管另测。续写取消、历史恢复、旧摘要、指代和接管分别在独立旅程完成。未证明同一疑问从原文、事件、关系和概述四处均可往返，也未证明无模型下所有普通操作和交错的实收。第 49 票第 2、4 项保留缺证，第 50 票限脚本范围，未覆盖全部语义样本。未将受控输出折算真实模型质量。

执行后 Git 工作树干净，32 个组合对应的运行目录、隔离数据库、缓存、中间日志和临时脚本已清理。
