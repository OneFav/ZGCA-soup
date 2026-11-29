# 🐢 ZGCA-soup · DSH 海龟汤社区

> 嵌入 DeepSeek Harness (`dsh`) 的极简“摸鱼喝汤”微交互小组件 + 基于 GitHub PR 社区自治的零后端海龟汤案例库。

桌游社三次活动的 12 道题已按场次编目。6 道有可核对的汤底，和原有 12 道案例一起收进插件；另外 6 道保留汤面待补。[查看活动题单、出处和收录状态](./docs/club-cases.md)

## 特性一览

- **Phase 1 — 极简游玩闭环**
  - 340px 悬浮抽屉小窗，一键唤起/收起，与主对话完全隔离。
  - 5 种卡片氛围主题（`classic` / `crimson` / `noir` / `note` / `rule`）+ 安全行内样式 DSL（`{red:...}`、`{mono:...}`、`{shake:...}` 等，纯文本节点防 XSS）。
  - 独立 AI 主持引擎：每次提问都由 DSH 默认模型结合完整汤底和最近问答判定。可以用字体颜色或故事中的“我”指代人物。意思明确时回答「是」「不是」「无关」；有歧义时主持人先确认，补充后再判同一题。卡片显示提问次数，补充说明不另计。提示与汤底由玩家自行点开。模型调用失败时可原样重试，本局进度和提问次数保持原值。
  - 断点续玩：支持同时挂起快汤与大汤，刷新不丢进度。
- **Phase 2 — 作者创作、AI 试玩与 PR 自治**
  - 轻量化创作表单 + 实时卡片样式预览 + AI 协写润色。
  - 双角色隔离的 **AI 盲猜试玩体检**（最多 8 轮），自动评估难度、秒破风险与逻辑断层。
  - 一键导出 YAML 或通过 GitHub Token 自动 Fork & 创建 PR。
  - GitHub Actions 自动校验、发表防剧透盲玩预览卡、纯 `cases/**` 变更自治自动合并。
- **Phase 3 — 社区 Discussions、榜单与主对话状态感知**
  - 合并后自动发布静态索引并建 GitHub Discussion 帖子。
  - 每日汇总 Reactions 生成热汤榜 / 烧脑榜 / 新汤速递；通关一键表情反馈。
  - 实时监听 DSH 主会话运行状态：思考中 🐢 呼吸微光提示，主回复就绪时非打扰绿点提醒。

## 快速开始

已构建的插件包内含客户端、主持服务和 18 道可离线读取的汤。可以直接在终端安装到 Web profile，然后启动 DSH，点击右下角的 🐢。

```bash
dsh plugin --profile web add https://github.com/OneFav/ZGCA-soup/releases/download/v0.1.4/onefav-dsh-turtle-soup-0.1.4.tgz
dsh web
```

从源码开发时使用下面的步骤。

### 1. 本地校验与构建索引

```bash
git clone https://github.com/OneFav/ZGCA-soup.git
cd ZGCA-soup
pnpm install --frozen-lockfile
pnpm run validate
pnpm run build:index
pnpm test
```

### 2. 安装插件到 DSH

```bash
pnpm run build
dsh plugin --profile web add ./plugin
```

或通过 `--patch` 在不修改默认 profile 的情况下临时加载插件进行开发调试。

### 3. 社区投稿

1. 在 `cases/quick/`、`cases/standard/` 或 `cases/deep/` 下新建 `<case-id>.yaml`。
2. 运行 `pnpm run validate` 确认通过 Schema 与样式 DSL 校验。
3. 提交 PR！CI 会自动生成盲玩预览卡，社区成员 Approve 后自动合并上架。

## 文档

- [产品需求文档 (PRD)](./docs/PRD.md)
- [系统架构与技术设计 (DESIGN)](./docs/DESIGN.md)
