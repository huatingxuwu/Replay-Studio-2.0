# Project Replay Studio 2.0

把完成的项目拆成可逐轮查看的开发练习。每一轮都能对照用户提问、AI 答复、源码变化和测试输出，适合课堂演示、代码讲解和调试练习。

例如，读取日志时，为什么同一个 `ERROR` 会被统计成两项？示例从一个简单的分行函数开始，用七轮对话追踪跨块读取、空行和 Windows 换行符，保留修复前后的代码供复测。

![离线审阅页，展示日志分行器第五轮排查过程](docs/review.png)

## 快速开始

需要 Node.js 22+ 和 Git。示例无需安装 npm 依赖、配置模型或提供 API 密钥。

```sh
git clone https://github.com/huatingxuwu/-skill.git replay-studio
cd replay-studio
npm run demo
```

双击终端最后一行给出的 review.html。切到「只读用户发言」，看用户怎样从分块读文件、自己尝试 yield*，走到排查两个看起来一样的 ERROR。点 R05 展开失败现场，R06 用同一个驱动重新检查。此例使用七轮模拟对话，测试驱动实际检查九组输入。每次运行生成新目录。

## 选择使用方式

| 目标 | 入口 |
| --- | --- |
| 体验完整示例 | `npm run demo` |
| 从自己的小型项目生成回放 | 按下方步骤准备源码和 JSON 剧本 |
| 在 Codex 中逐轮开发或续写 | [Skill 安装与使用](#逐轮模式与开发) |
| 了解各轮提问的设计思路 | [对话写作规范](project-replay/dialogue.md) |

> 问答和角色分工属于教学模拟。只有实际运行的命令才有测试输出。需要原始开发记录时，请另存真实对话和提交历史。

## 制作自己的案例

### 1. 准备

将允许分享的源码复制到单独的 source 目录。仅选必要的 UTF-8 文本，排除密钥、个人数据、依赖、版本库和链接。工具不自动判断哪些源码可分享。独立批量模式限制总量 120 KB，实际还需适配模型上下文和输出长度。

```powershell
npm start -- prepare ./source prompt.txt "使用者会写生成器，重点讨论分块边界，安排 6 到 8 轮"
```

每次准备提示会从 24 个方向中抽出 8 个候选，涵盖不同意见、局部返工、用户动手和日常交流。命令末尾可追加整数种子，例如 `42`，复用同一组写作方向。实际措辞和轮数仍取决于项目和模型。

检查 prompt.txt，它包含选中的源码全文。将其交给你选择的模型，把纯 JSON 回复保存为 story.json。也可以直接照着 [示例](examples/story.json) 编写。已安装 Ollama 且有本地模型时，可用以下命令代替手工传递。只有 generate 会请求本机 127.0.0.1:11434。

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

同一 issue 按“引入、复现、修复”推进。驱动在复现轮、修复轮和末轮运行。复现期待非零退出码，修复期待 0。要核对失败是否来自预定断言。绝对路径、测试输出和补丁会出现在材料中，分享前请检查。失败时保留已构建轮，修改剧本后换新目录重建。

### 3. 审阅和交付

- review.html 内嵌问答、差异和测试输出，可独立打开。检索覆盖提问、答复、讲解点、文件名和问题编号。重复和空泛措辞提示仅供参考。
- 校订后先点「应用校订」，然后另存审阅页或重新导出 Markdown。编辑只影响当前页面和新下载的文件，原始剧本、历史快照和执行证据保持不变。需要重建时把文字同步回 story.json。
- 01-dialogue.md、02-rounds.md 与 rounds/ 保持相对位置，源码和补丁链接才能打开。每轮 src 是完整快照，磁盘使用量随轮数增长。
- 对已归档的回放，可运行 `npm start -- review ./lesson` 从原记录重新生成审阅页。不要覆盖单独校订过的页面。

### 逐轮模式与开发

较大工程用 [Skill](project-replay/SKILL.md) 或在独立空目录逐轮运行 project-replay/scripts/replay.mjs。支持 init、save、status、fork、verify。将 project-replay 子目录复制到 ~/.codex/skills/ 后可在新会话调用 $project-replay。审阅界面在完整项目中。

[需求](需求文档-v2.md) · [对话写作规范](project-replay/dialogue.md) · [测试驱动](examples/check.cjs)

运行 `npm test` 检查回放、写作上下文、模型接口模拟响应、路径校验与输出。
