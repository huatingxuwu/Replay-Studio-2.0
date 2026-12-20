# Project Replay Studio 4.0

把完成的项目拆成可逐轮查看的开发练习。每一轮都能对照用户提问、AI 答复、源码变化和测试输出，适合课堂演示、代码讲解和调试练习。

例如，读取日志时，为什么同一个 `ERROR` 会被统计成两项？示例从一个简单的分行函数开始，用七轮对话追踪跨块读取、空行和 Windows 换行符，保留修复前后的代码供复测。

![离线审阅页，展示日志分行器第五轮排查过程](docs/review.png)

## 快速开始

需要 Node.js 22+ 和 Git。示例无需安装 npm 依赖、配置模型或提供 API 密钥。

```sh
git clone https://github.com/huatingxuwu/Replay-Studio-2.0.git replay-studio
cd replay-studio
npm run demo
```

双击终端最后一行给出的 review.html。切到「只读用户发言」，看用户怎样从分块读文件、自己尝试 yield*，走到排查两个看起来一样的 ERROR。点 R05 展开失败现场，R06 用同一个驱动重新检查。此例使用七轮模拟对话，测试驱动实际检查九组输入。每次运行生成新目录。

## 选择使用方式

| 目标 | 入口 |
| --- | --- |
| 体验完整示例 | `npm run demo` |
| 让实际测试结果决定下一轮调试 | `simulate`，需要本地模型、可信驱动和预先审查的候选修改 |
| 为成品安排讲解顺序 | 安装可选解析器，运行 `npm start -- plan examples/source` |
| 核验一次完整回放 | `npm start -- verify demo-output` |
| 对比多个回放 | `npm start -- bench demo-output demo-output-2` |
| 对照同一成品的两种讲解顺序 | `npm start -- compare old-lesson new-lesson 对照.html` |
| 只保留一个离线审阅页 | `npm start -- preview examples/source examples/story.json lesson.html examples/check.cjs` |
| 从自己的小型项目生成回放 | 按下方步骤准备源码和 JSON 剧本 |
| 在 Codex 中逐轮开发或续写 | [Skill 安装与使用](#逐轮模式与开发) |
| 了解各轮提问的设计思路 | [对话写作规范](project-replay/dialogue.md) |

> 问答和角色分工属于教学模拟。只有实际运行的命令才有测试输出。需要原始开发记录时，请另存真实对话和提交历史。

### 4.0 动态调试演练

日志最后一条没换行时，分行器漏掉了 `b`。修好这个问题后，下一条断言才显示 `ERROR\r` 和 `ERROR` 不一致。用下面的命令可以观察模型怎样根据这两次输出改变排查方向。

先按下文「3.2 可选的本地模型复核」配置本机 Qwen，再运行

```sh
npm run local -- simulate examples/source examples/qwen-local.json lesson-live examples/check.cjs examples/variants.json
npm start -- verify lesson-live
```

使用本机 Ollama 时，把配置中的模型名换成已安装的模型名，第一条命令改用 `npm start -- simulate`，参数顺序不变。只想看固定示例可直接运行 `npm run demo`。

1. 从 [角色配置](examples/qwen-local.json) 读取学习目标。规划者先安排测试顺序，安装可选解析器后还能看到函数依赖。示例用同一个模型分次扮演四个角色，可分别设置 `models.user`、`assistant`、`reviewer` 和 `architect`。未指定规划者就沿用助手模型。
2. 程序先验证成品，再逐项试跑 [候选修改](examples/variants.json)。每项的 `from` 在目标文件中必须唯一，`to` 是用于练习的替换内容。只有出现预期的 AssertionError 才会入选。仍通过的候选跳过，全部通过就只做计划和起步。意外失败、入选位置重叠或组合后失败消失都会停止演练。
3. 学习者根据目标、最近四轮问答、已处理摘要和可见测试结果提问。起步和复现直接引用驱动输出。助手每次只能选一项还原，程序实际运行测试，失败未变化就退回重选。评审模型检查计划和修复解释。每轮通过后才更新对话历史。
4. 归档时在新工作区逐轮复测，核对退出码、观察值和诊断摘要。打开 `lesson-live/review.html` 查看每轮差异和评审。完整模拟对话和摘要表分别在 `01-dialogue.md`、`02-rounds.md`，另有 `story.json` 和记录筛选、重试及结果变化的 `simulation.json`。

模型中断时，保留输出目录旁的 `.json.partial` 文件。目录尚未创建时，原命令会核对输入并复测已保存轮次后继续。若归档目录已创建或输入变更，请换一个新目录。

**运行范围**　此模式从已有源码构造调试练习。需要从零搭建功能时用下文的剧本或逐轮模式。源码目录仅放筛选过的 UTF-8 文本，合计不超过 120,000 字节。请事先审查源码、候选及其组合和测试驱动。临时目录只隔离文件副本，驱动和被测代码仍拥有当前用户权限。请使用输出稳定的测试，避免在输出中写入时间、随机数或敏感数据。

### 3.7 拆分审阅与版本对照

安装下方的可选解析器后，打开「拆分审阅」查看每轮首次出现及后续修改的函数数量。点击轮号查阅补丁。对于增删合计达到 150 行的轮次，可以展开建议，按依赖组查看涉及的定义。大量修改集中在已有函数时，先核对原有行为的回归用例。

已有两份完整回放时，按旧版、新版的顺序运行以下命令。

```sh
npm start -- compare old-lesson new-lesson 对照.html
```

对照页保存在新版回放目录，内含新版回放以及旧版的统计和定义位置。展开旧轮次即可看到同一批函数在新版分布到了哪些轮次。省略最后的文件名会将 JSON 输出到终端。两份归档必须通过 `verify`、基准文件路径与内容一致，且能匹配到函数。比较过程不运行归档里的命令。

统计以成品中的文件和函数限定名为准。只移动行号不算修改。函数定义文本变化或删除后再次出现算修改，内部注释和嵌套函数的改动也可能计入外层函数。未保留到成品的临时定义、重复的同名定义和未解析代码可能不在统计中。首次出现不代表实现完成。检查覆盖包括按预期失败的轮次。

### 3.6 从函数依赖规划回放

可选的 Tree-sitter 解析器在本机读取语法树，不执行待分析的程序。首次使用时在 Studio 根目录安装锁定的依赖。以下示例使用新文件名，已有文件不会被覆盖。

```sh
npm ci --include=optional --ignore-scripts
npm start -- plan examples/source route.json
npm start -- prepare examples/source prompt.txt "讲清跨块分行的边界" 42
npm start -- review demo-output 路线.html
```

- `plan` 省略输出文件名时将 JSON 打印到终端。每项的 `id` 标识一组函数，`needs` 列出直接依赖的编号，`members` 给出相对路径和起止行。互相递归的函数一起列出。`stage` 是建议的讲解分组，优先考虑同文件和约 120 行的规模。分组可以调整，不能据此推断中间版本已经能运行。
- `prepare` 自动把路线摘要加入规划提示，最多约 4,000 个字符。已有剧本和逐轮角色提示保持不变。
- `build`、`preview` 和 `review` 生成的审阅页增加「依赖路线」。输入函数名或文件名，沿依赖或调用方浏览。点击「首次识别于」回到首次出现同文件、同限定名定义的归档轮次。这个时间点可能只有函数骨架。重命名、移动文件和无法解析的中间版本会影响定位。
- `review` 的第二个参数是回放目录内的新 HTML 文件名。省略时仍更新默认的 review.html。已生成的页面可离线浏览，不需要再安装解析器。

支持 Python、Go、JavaScript 和 TypeScript 的常见直接调用，包含部分静态导入、方法和函数变量。动态分派、回调、包重导出和复杂类型推断可能漏掉或误连。仅分析预先筛选的 UTF-8 文本目录，总大小上限 120,000 字节。无法解析的文件列入 `skipped`，不支持的扩展名直接忽略。未安装可选依赖时，原有流程仍可用，显式运行 `plan` 会提示安装。

### 3.5 校订和练习

在审阅页选择「逐轮练习」，先看当前问题、上轮最后一行输出和本轮用户提交，再揭晓答复。这里仅控制显示顺序，HTML 仍含完整答案。

用本版 `build` 或 `preview` 创建的页面支持「校订文字 → 应用校订 → 导出校订」。下载的 revisions.json 只记录改动过的文字字段、原轮次、分支和剧本摘要。将它放到项目根目录，再运行以下命令。

```sh
npm start -- revise examples/story.json revisions.json revised.json
npm start -- build examples/source revised.json revised-lesson examples/check.cjs
```

即使跳过了一个修复轮，校订也会写入原剧本对应的位置。「未复现」轮只改 onPass 分支。原剧本不匹配或目标文件已存在时会停止。旧归档和手动保存的轮次缺少对应信息，仍可另存 HTML 或导出 Markdown。

### 验收和跨项目对比

`verify` 只读核对每轮文件清单、重新生成的 Git 补丁、未归档改动、末版与基准的差异、问题状态和末轮退出码。它不会重跑历史命令，也无法证明所有归档材料的来源。复核时应保留相同的 Git 差异设置。

要复测某一轮，先审阅该版本和驱动，再明确指定测试命令。以下 PowerShell 示例在临时副本中测试第七轮，返回本次退出码，不改写归档或原有记录。

```powershell
npm start -- retest demo-output R07 node (Resolve-Path examples/check.cjs).Path
```

外部驱动请使用绝对路径。相对路径从快照副本解析，测试结束会清理副本。测试进程仍有本机权限，写入副本以外的文件不会自动撤销。

`build` 和 `preview` 验收不通过会返回非零退出码。构建完成时仍保留审阅页。未指定驱动时仅核对源码和归档，页面会标明末轮没有运行测试。遇到分支跳过时，以实际归档的最后一轮安排验收。

`bench` 输出 JSON。每份报告包含验收状态、改动轮数、运行过检查的改动轮数、复现和修复的问题数、末轮退出码、改动量最大的轮次和审阅提示。运行过检查包括预期失败。任何项目未通过验收，命令会返回非零退出码。

单轮补丁的新增和删除合计达到 150 行时，工具列出部分函数或类名，供作者判断能否拆成可独立检查的步骤。该阈值是编辑建议，包含空行和注释，不计二进制内容。它不会改变原剧本或影响验收。

### 单文件预览

试写剧本时可以把 `build` 换成 `preview`，将输出目录换成新的 HTML 文件名。末尾仍可指定已审阅的测试驱动和 `--check-changes`。已有文件不会被覆盖。

预览页内含每轮问答、补丁和测试输出，可以离线导出对话和讲解表。分享前请检查其中的源码、路径和日志。正常结束或构建报错时，程序会清理本次预览的临时目录。强制终止进程可能留下临时文件。运行时仍需要存放完整版本的临时空间。

需要逐轮源码、从中途继续或交给本地模型复核时，请使用 `build` 保留完整目录。

## 制作自己的案例

### 3.2 可选的本地模型复核

Windows 上可用 [llama.cpp b13524](https://github.com/ggml-org/llama.cpp/releases/tag/b13524) 的 Vulkan x64 版和 [Qwen3-4B-Instruct-2507](https://modelscope.cn/models/unsloth/Qwen3-4B-Instruct-2507-GGUF)。两项需单独下载。将程序和配套 DLL 解压到 `D:/ReplayStudioRuntime/llama/`，将 `Qwen3-4B-Instruct-2507-Q4_K_M.gguf` 放在上一级目录。可用环境变量 REPLAY_RUNTIME 指定其他根目录，REPLAY_DEVICE 默认为 Vulkan0。

完成上面的示例后运行以下命令。重复运行示例时，请把 demo-output 换成本次生成的目录。

```sh
npm run local -- session demo-output examples/qwen-local.json demo-output/result.json
```

命令会在 127.0.0.1 的 18081 端口临时启动推理服务，同一模型分三次独立扮演用户、助手和评审。上下文上限为 16384 个 token。任务结束后服务退出。打开 result.json.html 对照原始证据，尤其留意数字、代码引用和评审理由。模型可能误判，生成的问答仅供模拟练习。

每轮完成后保存到输出文件旁的 .partial 文件。中断后原样重跑即可续接。若修改了配置或输入材料，请换一个输出文件名。进度文件包含项目内容，请留在本地。

### 其他入口

先运行 `npm run demo`，下面用首次生成的 demo-output 目录举例。若终端提示目录名不同，请替换为实际路径。

```powershell
npm start -- audit demo-output
npm start -- probe examples/source examples/check.cjs examples/variants.json candidates.json
npm start -- session demo-output examples/profile.json edited.json
```

**audit** 离线列出重复发言、缺少测试依据、结果与答复冲突、补丁缺失和相邻失败证据变化。提示需人工判断。

**probe** 在临时副本中对每个候选做一次精确的文本替换。它先验证原版，保留同时命中目标文本和断言失败的变体，最后复测原版。可将选中的 write 放到对应轮次，expectFailure 放到复现轮。当前仅支持已审阅的 Node 测试驱动和 UTF-8 文本。候选会改变被执行的代码，务必先审阅源码、替换内容和驱动，临时目录没有权限隔离。

**session** 也可用本机 Ollama 重写已有回放的模拟问答。先在 [角色配置](examples/profile.json) 中填入三个已安装的模型名，可共用一个模型。每轮分别请求用户、助手和评审。用户看到固定背景、当前原问题、最近六轮对话和自己当轮提交的补丁。助手与评审另看本轮补丁和检查摘要。超过 8,000 字符的补丁仅保留首尾各 4,000 字符。评审退回或硬性检查失败时重写一次，再失败保留原文。模型连接中断或 JSON 格式错误会停止。每轮调用 3 至 6 次，运行前检查材料是否适合交给所选模型。

输出 edited.json 和 edited.json.html。打开后者看单轮评审依据、重写和回退情况，或导出两份 Markdown。该模式保留已有快照、顺序及测试结果，不会自动执行模型编写的代码。种子固定候选方向的抽样，不保证模型输出逐字相同。

profile 可选 student 或 developer。[数据与局限](docs/行为数据.md) 说明两种模式如何抽取提示。原始对话没有随项目分发。

### 1. 准备

将允许分享的源码复制到单独的 source 目录。仅选必要的 UTF-8 文本，排除密钥、个人数据、依赖、版本库和链接。工具不自动判断哪些源码可分享。独立批量模式限制总量 120 KB，实际还需适配模型上下文和输出长度。

```powershell
npm start -- prepare ./source prompt.txt "使用者会写生成器，重点讨论分块边界，安排 6 到 8 轮"
```

每次准备提示会从 24 个方向中抽出 8 个候选，涵盖不同意见、局部返工、用户动手和日常交流。命令末尾可追加整数种子，例如 `42`，复用同一组写作方向。实际措辞和轮数仍取决于项目和模型。

检查 prompt.txt，它包含选中的源码全文。将其交给你选择的模型，把纯 JSON 回复保存为 story.json。也可以直接照着 [示例](examples/story.json) 编写。已安装 Ollama 且有本地模型时，可用以下命令代替手工传递。此处 generate 会请求本机 127.0.0.1:11434。

```powershell
npm start -- generate prompt.txt 模型名 story.json
```

### 2. 构建

检查剧本后运行以下命令。目标目录必须尚不存在。

```powershell
npm start -- build ./source story.json ./lesson
```

每轮 write 填变更文件的相对路径和完整新内容，删除填 null。author 描述情境中的代码贡献，选用户、AI、共同或无。只讨论时 write 用 {} 且 author 填无。首轮类型固定为计划。文字推演不要填 issue 和 phase。默认不执行演练代码。生成成功仅表示归档完成，另看终端的文件差异和测试结论。

需要实测时，审阅所有中间版本并自行指定可信的 Node 测试驱动，例如下面的示例。驱动在每轮源码临时副本中运行，工作目录通过 process.cwd() 获取。它拥有本机进程权限，临时目录不提供安全隔离。每次限时 60 秒，输出应简短且不包含敏感信息。

```powershell
npm start -- build examples/source examples/story.json ./tested examples/check.cjs
```

### 根据实测结果选择分支

同一 issue 按“引入、复现、修复”推进。默认在复现轮、修复轮和末轮运行驱动。3.3 增加了逐次检查模式，适合定位哪个版本第一次出现异常。

```sh
npm start -- build examples/source examples/story.json ./checked examples/check.cjs --check-changes
```

该模式还会检查每个有文件变动的版本。中途失败会进入记录，不会自动标成已复现。只读讨论轮仍跳过检查，复现轮和末轮除外。驱动要能处理尚未写完的版本，建议按已有文件选择可运行的用例。额外检查会执行更多中间代码，启用前请逐版审阅。

Python 的失败摘要会附带 AssertionError 的具体值。Go 驱动可以直接转发 `go test -v` 的输出和退出码。若 `--- FAIL: Test… (0.00s)` 前一行带有 `_test.go:行号:`，可用该行里的稳定消息匹配 `expectFailure`。不建议用行号或单独的 FAIL 做匹配。

首次复现轮可增加两个字段，参见 [B1 样例](examples/story.json)。

- `expectFailure` 是目标失败的特征文本，应出现在标准错误、标准输出最后一行或上述 Go 测试诊断行。建议选唯一的断言或实际值。省略时只接受识别出的 AssertionError。常见的缺依赖、语法错误等会停止构建。
- `onPass` 只包含 question、process、answer、summary、note 五项替代文案。若首次复现直接通过，工具保留当轮测试和代码，登记“未复现”，按问题 ID 跳过后续关联轮次。没有替代文案则停止，避免写出假的失败。把依赖该故障的改动放在同一 issue 内，独立功能另开一轮。
- 复测会比对命令及识别出的脚本内容摘要。手动归档时可在 next.json 的 `testFiles` 里登记额外测试文件相对路径。源码依赖、环境和所有间接导入不会自动纳入，仍需核对用例语义。旧版未存摘要的故障从首次复现之前 fork 再测。

绝对路径、测试输出和补丁会出现在材料中，分享前请检查。失败时保留已构建轮，修改剧本后换新目录重建。

### 3. 审阅和交付

打开「验证记录」查看问题结果、命令与测试文件摘要、关键断言及最后一行输出。相邻失败证据变化会有提示，点击轮次可查看完整日志。提示是复核线索，不能自动证明故障原因。

![验证记录示例](docs/verification.png)

- review.html 内嵌问答、差异和测试输出，可独立打开。检索覆盖提问、答复、讲解点、文件名和问题编号。重复和空泛措辞提示仅供参考。
- 校订后点「应用校订」，再另存审阅页或导出 Markdown。需要重建时导出校订并使用 `revise` 生成新剧本。
- 01-dialogue.md、02-rounds.md 与 rounds/ 保持相对位置，源码和补丁链接才能打开。每轮 src 是完整快照，磁盘使用量随轮数增长。
- 对已归档的回放，可运行 `npm start -- review ./lesson` 从原记录重新生成审阅页。不要覆盖单独校订过的页面。

### 逐轮模式与开发

若想随时根据反馈调整下一轮，可以分别为模拟用户和编程助手生成提示。以下命令在 Studio 根目录执行。lesson 是已初始化的回放，goal.txt 写学习者背景与目标，question.txt 写选定的问题。

```powershell
npm start -- turn ./lesson user goal.txt user-prompt.txt
npm start -- turn ./lesson assistant question.txt assistant-prompt.txt
```

默认导出提示文本。末尾追加本机 Ollama 模型名时，输出改为 JSON 提案。两个角色只接收输入文本、work 中的源码、已归档问答和检查摘要，不载入 baseline、plan.md、讲解备注或完整命令。请单独检查输入中是否包含答案。当前工作区只支持总计 120 KB 以内的 UTF-8 文本。历史过长时应留意模型上下文限制。

工具不自动执行模型返回的代码。审阅后手动更新 work、填写 next.json 并运行 save，下一轮再读取结果。批量 build 负责按测试挑选已写好的分支，turn 负责单轮提案，两者可以独立使用。

较大工程用 [Skill](project-replay/SKILL.md) 或在独立空目录逐轮运行 project-replay/scripts/replay.mjs。支持 init、save、status、fork、verify。将 project-replay 子目录复制到 ~/.codex/skills/ 后可在新会话调用 $project-replay。审阅界面在完整项目中。

[需求](需求文档-v2.md) · [对话写作规范](project-replay/dialogue.md) · [测试驱动](examples/check.cjs) · [调研与对照实验设计](docs/相关研究与迭代建议.md)

运行 `npm test` 检查回放、写作上下文、模型接口模拟响应、路径校验与输出。
