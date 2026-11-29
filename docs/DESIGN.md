# DSH 海龟汤社区 — 系统架构与技术设计文档 (DESIGN)

> 本文档对应 [PRD.md](./PRD.md)，详细定义单仓库结构、案例数据 Schema、汤面安全样式 DSL、DSH Cordis 插件实现方案以及 GitHub Actions 社区自治流水线。

---

## 1. 总体架构

系统采用 **单仓库（Monorepo）+ 零自建后端** 架构：GitHub 充当存储层、审核层与静态 CDN，DSH 插件在本地运行时完成 AI 主持、状态持久化与极简 UI 渲染。

```mermaid
flowchart TB
    subgraph GitHub["GitHub 单仓库 (ZGCA-soup)"]
        Cases["cases/**/*.yaml\n(人类 PR 案例库)"]
        CI["GitHub Actions\n1. validate-pr.yml\n2. auto-merge.yml\n3. publish-index.yml"]
        Pages["GitHub Pages / jsDelivr\ndist/index.json + cases/*.json"]
        Disc["GitHub Discussions\n(每汤一帖 / Reactions)"]
        Cases --> CI
        CI --> Pages
        CI --> Disc
    end

    subgraph DSH["DSH 本地运行时 (@deepseek-ai/dsh)"]
        subgraph Backend["Cordis 后端插件 (plugin/src/index.ts)"]
            Store["CaseCache & SessionStore\n(本地缓存 & 断点续玩)"]
            Host["HostEngine\n(独立轻量主持循环)"]
            Playtest["PlaytestEngine\n(作者 AI 盲猜压测)"]
            PRBot["GitHubPRService\n(可选一键提 PR)"]
            LLM["DSH 默认模型服务\n(复用默认 Token)"]
            Host --> LLM
            Playtest --> LLM
        end

        subgraph Frontend["DSH Web UI 窄侧栏/悬浮小窗 (plugin/src/client.ts)"]
            Widget["340px 极简游玩小窗"]
            Renderer["SurfaceRenderer\n(安全样式 DSL 渲染器)"]
            AuthorUI["创作预览 & 试玩弹窗"]
        end

        Frontend <-->|"插件 RPC / HTTP API"| Backend
    end

    Pages -->|"ETag 缓存拉取"| Store
    PRBot -->|"GitHub REST API"| Cases
    Backend -.->|"通关表情 Reaction"| Disc
```

---

## 2. 单仓库（Monorepo）目录结构

```text
ZGCA-soup/
├── docs/
│   ├── PRD.md                      # 产品需求文档
│   └── DESIGN.md                   # 技术设计文档（本文档）
├── cases/                          # 社区案例库（人类投稿主目录）
│   ├── quick/                      # 快汤（2~3 条核心线索，适合 3 分钟内破案）
│   ├── standard/                   # 标准汤（3~5 条核心线索）
│   └── deep/                       # 大汤（复杂设定/多反转，支持跨多次等待续玩）
├── schema/
│   └── case.schema.json            # JSON Schema (Draft 2020-12)
├── scripts/
│   ├── validate-cases.ts           # CI 校验：Schema + 样式 DSL + ID 去重
│   ├── build-index.ts              # 生成 dist/index.json 与各案例 JSON
│   └── render-pr-preview.ts        # 生成 PR 盲玩预览 Markdown 评论
├── plugin/                         # DSH Cordis 插件包
│   ├── package.json                # 含 dsh 引擎声明与 cordis 入口
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                # Cordis 后端插件入口（注册路由/服务）
│       ├── types.ts                # 共享类型定义
│       ├── case-store.ts           # 案例拉取、ETag 缓存与本地对局持久化
│       ├── host-engine.ts          # AI 主持人状态机与结构化判定 Prompt
│       ├── playtest-engine.ts      # 作者创作协写与 AI 盲猜压测引擎
│       ├── markup-parser.ts        # 汤面安全样式 DSL 解析器（前后端共享校验）
│       ├── github-pr.ts            # GitHub API 一键提 PR 与 Discussion 互动
│       └── client.ts               # DSH Web UI 小窗组件、主题 CSS 与创作预览
├── .github/
│   ├── PULL_REQUEST_TEMPLATE.md    # 人类投稿 PR 模板
│   └── workflows/
│       ├── validate-pr.yml         # PR 校验 + 盲玩预览评论
│       ├── auto-merge.yml          # 社区自治自动合并
│       ├── publish-index.yml       # Merge 后构建索引 + 自动建 Discussion
│       └── sync-stats.yml          # 每日汇总 Discussions 热度榜
├── package.json                    # Monorepo Workspace 根配置
└── README.md                       # 社区主页、安装方式与投稿指南
```

---

## 3. 案例数据模型与 Schema 规范

### 3.1 YAML 字段定义

```yaml
id: "midnight-elevator"              # 必填，kebab-case，全库唯一，需与文件名一致
title: "午夜电梯"                     # 必填，2~30 字
author: "github_username"            # 必填，GitHub 用户名
size: "quick"                        # 必填，枚举: quick | standard | deep
category: "红汤"                      # 必填，枚举: 清汤 | 红汤 | 黑汤 | 变格 | 脑洞
difficulty: 3                        # 必填，整数 1~5
tags: ["密室", "反转"]                # 可选，最多 5 个标签
content_warning: []                  # 可选，如 ["微恐", "血腥"]

presentation:                        # 可选，缺省则使用 classic 主题
  theme: "crimson"                   # classic | crimson | noir | note | rule
  font: "serif"                      # sans | serif | mono | handwriting
  accent: "red"                      # red | amber | emerald | cyan | violet | zinc

surface: |                           # 必填，汤面正文，支持安全行内样式标记
  每天凌晨 {mono:00:15}，男子都会独自乘电梯回 {amber:20楼}。
  只要窗外下着雨，他就能直达家门；
  可一旦是晴天，他总会在 {red:10楼} 停下，再一步步走上楼梯……

bottom: |                            # 必填，完整汤底真相
  男子个子很矮，平时够不到 20 楼的按钮，只能按到 10 楼；
  下雨天他带着雨伞，可以用雨伞顶到 20 楼按钮。

key_facts:                           # 必填，核心真相节点（quick 1~3条，deep 可至 8 条）
  - id: "f1"                         # 可选，省略时构建脚本自动按 f1/f2... 补全
    fact: "男子身高较矮，手够不到高层按钮"
    weight: 50                       # 可选，省略时均分 100
  - id: "f2"
    fact: "雨天携带的雨伞充当了按按钮的延长工具"
    weight: 50

misconceptions:                      # 可选，常见误区引导
  - trigger: "电梯故障或停电"
    nudge: "电梯好得很，问题不在电梯，在人身上。"

hints:                               # 可选，分级提示（由浅入深）
  - "想想雨天他出门会多带什么东西？"
  - "不是他不想按 20 楼，而是客观条件限制了他。"

host_opening: "欢迎来到午夜海龟汤馆，细节藏在电梯里……"  # 可选，自定义开场白
```

### 3.2 编译产物拆分（轻量与按需加载）
- `dist/index.json`：仅包含元数据 + `surface` + `presentation` + `discussion_url`（不含 `bottom` 与 `key_facts`，单条约 300B，1000 个汤 gzip 后仅约 60KB，客户端秒级加载列表与筛选）。
- `dist/cases/<id>.json`：包含完整案例数据，点击开局时再按需拉取并写入本地缓存。
- `dist/stats.json`：各 `id` 对应的点赞数、讨论数、热度分，用于大厅排序。

---

## 4. 汤面安全样式 DSL 与渲染器设计

### 4.1 词法与语法规范 (`markup-parser.ts`)
- **语法格式**：`{<tag>:<content>}`，其中 `<tag>` 必须在白名单集合中；支持转义 `\{` 和 `\}` 表示字面花括号；**不支持嵌套**（保持解析器 O(n) 且渲染可控）。
- **合法标签白名单**：
  - 颜色：`red` | `amber` | `emerald` | `cyan` | `violet` | `muted`
  - 字体：`mono` | `serif` | `hand`
  - 表现：`strike` | `shake`
- **AST 输出**：
  ```ts
  type MarkupNode =
    | { type: 'text'; value: string }
    | { type: 'styled'; tag: AllowedTag; value: string }
  ```
- **安全保证**：渲染器仅通过文本节点（`textContent` / React 文本子节点）挂载 `value`，绝不使用 `innerHTML` / `dangerouslySetInnerHTML`，从根源杜绝 XSS。

### 4.2 主题与深浅色自适应 CSS Token
所有颜色和字体均通过 CSS 变量映射，自动响应 DSH 宿主的深浅色模式（`[data-theme="dark"]` / `prefers-color-scheme`）：
- **字体栈**（零重型字体包依赖，优先系统高质量字体）：
  - `serif`: `"Noto Serif SC", "Songti SC", "STSong", Georgia, serif`
  - `mono`: `"JetBrains Mono", "SF Mono", ui-monospace, monospace`
  - `handwriting`: `"Kaiti SC", "STKaiti", "LXGW WenKai", cursive`
- **微动效降级**：`{shake:...}` 使用轻幅度 CSS `@keyframes`（±0.6px），并在 `@media (prefers-reduced-motion: reduce)` 下自动回退为静态红色高亮。

---

## 5. DSH Cordis 插件技术设计

### 5.1 为什么不复用主对话流？
玩家的核心场景是**“在等主 AI 回复的间隙玩汤”**。此时主会话的 Agent 循环正处于 `busy` 状态。因此：
- 插件不在主对话里注册抢占会话的工具，而是在 Cordis 后端暴露独立的轻量 HTTP/RPC 端点（例如 `/api/turtle-soup/*`）。
- 后端直接调用 DSH 已注入的默认模型 Provider（复用用户默认模型与 Token），发起无状态/短上下文的轻量请求，做到**响应快、不污染主上下文、随时暂停**。

### 5.2 后端服务接口设计 (`plugin/src/index.ts`)

| 端点 / 方法 | 说明 |
| :--- | :--- |
| `GET /api/turtle-soup/catalog` | 返回缓存的 `index.json` + `stats.json` + 本地已玩状态（支持按 `size/category` 筛选） |
| `POST /api/turtle-soup/session/start` | 按 `caseId`（或 `random: true`）创建/恢复本地对局，返回汤面、样式配置与当前进度（不含汤底） |
| `POST /api/turtle-soup/session/ask` | 提交玩家是非题，调用 `HostEngine` 返回模型判定、对应的简短答案和更新后的进度 |
| `POST /api/turtle-soup/session/hint` | 消耗 1 张提示券，返回预设提示或 AI 动态生成的渐进提示 |
| `POST /api/turtle-soup/session/reveal` | 结束对局，返回完整汤底、AI 复盘评级（S/A/B）与 Discussion 链接 |
| `POST /api/turtle-soup/author/assist` | 创作模式：将作者草稿润色并生成合规 YAML + 样式建议 |
| `POST /api/turtle-soup/author/playtest` | 创作模式：运行 AI 盲猜压测循环，返回试玩对话记录与体检报告 |
| `POST /api/turtle-soup/author/submit-pr` | 使用用户配置的 GitHub PAT/OAuth，自动 Fork 并提交标准 PR |

### 5.3 AI 主持人引擎与结构化输出合约 (`host-engine.ts`)

每轮判题使用以下输入和输出约定。

- **System Prompt**：带字体标记的汤面、汤底、可选的本题角色表 `role_refs`、全部 `key_facts`（含当前已解锁 ID 列表）、`misconceptions`。
- **历史上下文裁剪**：仅保留最近 12 轮精简问答 + 已解锁线索摘要，大汤玩 40 轮也不会超出上下文或变慢。
- **强制 JSON 输出格式**：
  ```json
  {
    "verdict": "key",
    "newly_unlocked_fact_ids": ["f1"],
    "auto_solved": false
  }
  ```
- 模型遇到会改变答案的歧义可以返回 `clarify` 及 `clarification_kind`（`person`、`time`、`reference`、`outcome`、`meaning`），此时节点为空、完成标记为假。主持人询问缺失信息，玩家补充后重新判断原题。一次原始提问及其补充共计一次，可从存档继续。
- 明确问题的答案只显示「是」「不是」「无关」。`key` 对玩家显示为「是」，对应节点在后台更新还原度。玩家点击「揭晓汤底」后即可查看结局。

### 5.4 作者 AI 盲猜试玩引擎 (`playtest-engine.ts`)

帮助作者在提 PR 前发现逻辑硬伤，采用**双角色隔离循环**（最多跑 8 轮，防止 Token 浪费）：
1. **盲猜者（Guesser）**：System Prompt **只给汤面**，要求它像真实玩家一样每次提 1 个高质量是非题，逐步缩小范围并在有把握时尝试还原真相。
2. **裁判（Host）**：复用 `HostEngine` 逻辑，根据作者写的汤底与 `key_facts` 回答盲猜者。
3. **体检总结器（Reviewer）**：循环结束后，基于盲猜记录输出结构化体检报告：
   - **实测难度**：实际用了几轮破案 / 解锁了多少比例的 `key_facts`，对比作者标定的 `size` 是否合理。
   - **漏洞检查**：是否存在「1~2 问即直接暴露汤底」的过浅线索，或「盲猜者完全找不到切入点」的逻辑断层。
   - **优化建议**：给出 1~3 条可直接落地的修改建议（如增补某条 `hint` 或微调汤面措辞）。

### 5.5 前端小窗与主对话状态联动 (`plugin/src/client.ts`)
- **挂载点**：注册到 DSH Client Header / Sidebar Slot，显示 🐢 图标。
- **等待状态感知**：监听 DSH 客户端主会话的运行态事件（`idle` / `running`）：
  - 主会话转为 `running` 时，🐢 图标呈现轻柔呼吸微光（用户可在插件设置中关闭）。
  - 小窗打开期间，若主会话从 `running` 变为 `idle`，小窗顶栏亮起一枚非打扰小绿点「主回复已就绪」。
- **本地状态持久化**：对局记录存储在 `localStorage`（按 `caseId` 索引，支持同时挂起 1 碗快汤 + 1 碗大汤），页面刷新不丢失。

---

## 6. GitHub Actions 社区自治流水线

### 6.1 `validate-pr.yml`（PR 校验 + 盲玩预览）
触发条件：`pull_request` 修改 `cases/**`
1. 运行 `scripts/validate-cases.ts`：
   - 校验 YAML 语法与 `schema/case.schema.json`；
   - 校验文件名与 `id` 一致、全库 `id` 无重复；
   - 校验 `surface` 中所有 `{tag:...}` 均为合法白名单标签且花括号配对；
   - 校验 `size` 与 `key_facts` 数量在合理区间。
2. 运行 `scripts/render-pr-preview.ts`，在 PR 下自动发表/更新一条 Bot 评论：
   - 展示**汤面预览**（含主题/难度/规模徽章）；
   - 将**汤底与关键线索**放入 `<details><summary>🥣 点击展开汤底（建议先盲猜再看）</summary>...</details>` 折叠块，让社区审核者可以先体验再审稿。

### 6.2 `auto-merge.yml`（社区自治合并）
触发条件：`pull_request_review` / `check_suite`
- 满足以下全部条件时，自动触发 `gh pr merge --squash --auto`：
  1. 仅修改了 `cases/**` 目录（修改插件代码或 CI 的 PR 仍需仓库维护者手动合并，确保安全！）；
  2. `validate-pr` 检查全部通过；
  3. 至少获得 `MIN_APPROVALS`（初期设为 1，社区活跃后调为 2）个非作者本人的 Approve，且无 `CHANGES_REQUESTED`。

### 6.3 `publish-index.yml`（构建上架 + 自动建讨论帖）
触发条件：`push` 到 `main` 且涉及 `cases/**`
1. 对新增案例调用 GitHub GraphQL API，在 `Cases` 分类下自动创建同名 GitHub Discussion（正文放汤面与防剧透折叠说明），拿到 `discussion_url`。
2. 运行 `scripts/build-index.ts` 编译 `dist/index.json` 与 `dist/cases/*.json`。
3. 部署 `dist/` 至 GitHub Pages（同时支持 jsDelivr CDN 加速访问）。

### 6.4 `sync-stats.yml`（社区榜单同步）
触发条件：每日定时 `cron`
- 拉取 Discussions 的 Reactions（`THUMBS_UP` / `HOORAY` / `ROCKET` 等）与评论数，计算热度分并更新 `dist/stats.json`。

---

## 7. 安全、性能与边界情况考量

| 维度 | 风险 | 防护设计 |
| :--- | :--- | :--- |
| **社区自治安全** | 恶意 PR 在改动 `cases/` 时夹带修改 `plugin/` 或 `.github/` | `auto-merge.yml` 严格校验 PR `changed_files` 白名单，**仅纯 `cases/**` 改动**允许自治自动合并。 |
| **前端安全** | 案例汤面注入恶意 HTML/JS | 严禁原生 HTML，仅解析白名单 `{tag:text}` AST 并用纯文本节点渲染；CI 拦截未知标签。 |
| **Token 与速度** | 大汤玩 50 轮导致上下文膨胀、响应变慢 | 历史问答窗口截断（保留最近 12 轮）+ 已解锁 `key_facts` 摘要；限制主持人输出 `max_tokens`（如 160）。 |
| **网络与限流** | GitHub API 未登录限流（60次/小时） | 客户端拉取汤库走 GitHub Pages / jsDelivr 静态资源 + `ETag` 本地缓存，完全不消耗 GitHub API 额度。 |
| **AI 判题漂移** | 模型输出非标准 JSON 导致解析失败 | 后端做容错 JSON 提取 + 降级回退（解析失败时仍展示模型文本回复，不中断游戏）。 |
