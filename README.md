# 🐢 ZGCA-soup · 摸鱼海龟汤馆

> 等主 AI 思考的 30 秒干坐着太无聊？点开右下角的 🐢，顺手喝一碗桌游社精选海龟汤。  
> 嵌入 DeepSeek Harness (`dsh`) 的轻量海龟汤插件 + 基于 GitHub PR 社区自治的零后端题库。

<p>
  <a href="https://github.com/OneFav/ZGCA-soup/releases"><img src="https://img.shields.io/github/v/release/OneFav/ZGCA-soup?style=flat-square&color=f59e0b&label=Release" height="18" alt="Release" /></a>
  <a href="https://github.com/OneFav/ZGCA-soup/pulls"><img src="https://img.shields.io/badge/PRs-欢迎投汤-10b981?style=flat-square" height="18" alt="PRs Welcome" /></a>
  <a href="https://github.com/OneFav/ZGCA-soup/discussions"><img src="https://img.shields.io/badge/Discussions-喝汤复盘-6366f1?style=flat-square" height="18" alt="Discussions" /></a>
</p>

---

## 🥣 怎么喝汤？（30 秒上手）

### 方式一：DSH Web（推荐，一行命令）

```bash
dsh plugin --profile web add https://github.com/OneFav/ZGCA-soup/releases/download/v0.1.4/onefav-dsh-turtle-soup-0.1.4.tgz
dsh web
```

### 方式二：DeepSeek Harness Desktop（桌面端）

打开桌面端后，在「插件管理」中粘贴下方 Release 包地址安装，或直接安装到 `desktop` profile 并按 `Cmd + R`（Windows 为 `Ctrl + R`）刷新窗口即可：

```text
https://github.com/OneFav/ZGCA-soup/releases/download/v0.1.4/onefav-dsh-turtle-soup-0.1.4.tgz
```

装好之后，页面右下角会出现一只 **🐢 小乌龟**：
- **摸鱼不打扰**：主 AI 正在干活时，🐢 会微微呼吸提醒你“可以喝口汤了”；主 AI 一答完，小窗顶栏会亮起一颗小绿点「主回复已就绪」，随时收起回去干正事，进度自动保存，下次接着问。
- **纯正海龟汤体验**：AI 主持人复用你当前的 DSH 默认模型，结合完整汤底回答「✅ 是 / ❌ 不是 / ⚪ 无关 / ⭐ 非常关键」。提问有歧义时主持人会先确认，**补充说明不另计提问次数**；用彩色台词或故事里的“我”指代人物也能听懂。
- **不剧透、不强迫**：提示和汤底全由你自己决定要不要点开；玩完可以随手点个 `👍 好喝` / `🤯 反转` / `🔥 烧脑`，或者点 `🎲 再来一碗`。

---

## 📚 题目目录 & 社团补汤悬赏

这里收录了 **ZGCA 桌游社** 历次线下活动的精选海龟汤（以及持续扩充的社区投稿）：

- 👉 **[查看完整题目目录（含活动场次、出处与收录状态）](./docs/club-cases.md)**
  - ⚠️ **防剧透提醒**：点开仓库里的 YAML 文件会直接看到汤底；想盲玩的同学请直接在 DSH 插件的「📚 汤库」里选题开局！
- 🕵️ **6 道社团活动题正在等汤底**：`drafts/club/` 里保留了 6 道仅有汤面的活动题（如《封印物 2-626》《神奇岛游客守则》《照影庙》《织梦机》等）。如果你记得完整汤底或核对到了原版答案，欢迎直接提 PR 帮大家补全！

---

## ✍️ 投稿新汤（人人都能开汤馆）

我们不设中心化后台，**GitHub PR 就是审稿台**。只要你的汤好玩、逻辑自洽，有两种投稿姿势任选：

### 姿势 A：在插件里偷懒投稿（推荐）
点开小窗里的 **「✍️ 创作」** Tab：
1. 丢进去一句话脑洞，点 **「✨ 协写」** 让 AI 帮你补全 YAML 和配色主题；
2. 实时预览 5 种氛围卡片（经典书页 / 暗红悬疑 / 冷硬侦探 / 手写便签 / 规则怪谈）；
3. 点 **「🤖 让 AI 试猜」**，让一只“零剧透”的 AI 盲猜几轮，帮你提前抓出“一问就破”或“逻辑断层”的坑；
4. 填上 GitHub Token 点 **「🚀 提 PR」**，或直接复制 YAML 手动提交。

### 姿势 B：手动新建 YAML 提 PR
在 `cases/quick/`（快汤）、`cases/standard/`（标准汤）或 `cases/deep/`（烧脑大汤）下新建 `<case-id>.yaml`，提交 PR 即可。

PR 发出后，GitHub Actions 会自动做两件事：
1. 校验 YAML 格式、ID 唯一性与样式语法；
2. 在 PR 下生成一张**隐藏汤底的盲玩预览卡**，让审核的同学先盲猜体验，再点开折叠区审汤底。

纯 `cases/**` 的投稿通过 CI 且获得社区 Approve 后，会自动合并上架并同步到所有人的 DSH 汤库！

<details>
<summary>📋 展开查看 YAML 模板与汤面安全样式语法</summary>

```yaml
id: "my-awesome-soup"              # 小写 kebab-case，与文件名一致
title: "雨夜来电"
author: "你的GitHub用户名"
size: "quick"                      # quick | standard | deep
category: "红汤"                   # 清汤 | 红汤 | 黑汤 | 变格 | 脑洞
difficulty: 2                      # 1 ~ 5
tags: ["电话", "反转"]
presentation:
  theme: "crimson"                 # classic | crimson | noir | note | rule
  font: "serif"                    # sans | serif | mono | handwriting
  accent: "red"                    # red | amber | emerald | cyan | violet | zinc
surface: |
  凌晨 {mono:02:10}，她接到一通没有来电显示的电话。
  听筒里只有呼吸声，和 {amber:雨滴打在伞面上} 的声音……
bottom: |
  当晚外面根本没下雨，那是屋里浴室花洒的水声——打电话的人就在她家里。
key_facts:
  - id: "f1"
    fact: "当晚外面并没有下雨"
    weight: 50
  - id: "f2"
    fact: "雨声其实是家中花洒水声，闯入者就在屋里"
    weight: 50
hints:
  - "先确认一下窗外的天气。"
  - "什么室内声音听起来很像下雨？"
host_opening: "夜深人静，听筒里传来了奇怪的水声……"
```

**汤面可用的行内样式标记**（禁止原生 HTML，支持 `\{` `\}` 转义）：
- 颜色强调：`{red:...}`、`{amber:...}`、`{emerald:...}`、`{cyan:...}`、`{violet:...}`、`{muted:...}`
- 局部字体：`{mono:...}`（时间/编号）、`{serif:...}`（引文/书信）、`{hand:...}`（纸条/手写）
- 氛围效果：`{strike:...}`（涂改删除线）、`{shake:...}`（轻微颤动，开启减少动效时自动降级）

</details>

---

<details>
<summary>🛠️ 开发者指南：从源码构建与本地调试</summary>

```bash
git clone https://github.com/OneFav/ZGCA-soup.git
cd ZGCA-soup
pnpm install --frozen-lockfile

# 校验所有案例、构建索引与插件包、运行测试
pnpm run validate
pnpm run build
pnpm test

# 本地链接到 DSH Web profile 调试
dsh plugin --profile web add ./plugin
dsh web
```

也可以通过 `dsh web --patch <path>` 在不改动默认 profile 的情况下临时挂载调试。

</details>
