# Project Replay

把 project-replay 目录复制到 ~/.codex/skills/，开启新会话。需要 Node.js 22+ 和 Git。本机验证环境为 Windows、Node.js 24。示例请求如下。

> 用 $project-replay 为当前项目制作教学回放。先给计划，安排一个可复现的边界问题，按本科生水平讲解。保留每轮代码和测试结果。

[执行说明](project-replay/SKILL.md) · [需求文档](需求文档-v0.3.md)

回放包含模拟问答、真实生成的源码差异和本次演练的测试输出。工具会运行指定的测试程序，需要先审阅代码。只分享经过检查的内容。

开发时运行 `node --test tests/replay.test.mjs`。发布时运行 `git archive -o project-replay.zip HEAD project-replay`。
