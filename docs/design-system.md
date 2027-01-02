# Involute Web 设计指南

> **历史基线**：规范 v1，2026-10-21。来源：对 `packages/web/src` 全量 UI 审计（45 个路由、71 个组件、7326 行样式）。
> 2026-07-23 的 "Align web UI with Lumen Design System"（#36）之后三个月，样式表从 3209 行 / 61 个组件族涨到 7326 行 / 186 个组件族，共享原语只有 6 个。本文记录原始设计意图、漂移的证据、以及之后所有页面必须遵守的规则。

---

## 使用这份指南

先按下表选择页面结构。视觉变量见第一节，组件与术语见第三、四节。第二节保留历史审计，不能用来判断当前缺陷。各入口和数字的检查记录见[页面审计](ui-review.md)。

| 使用场景 | 第一屏回答 | 组件与信息层次 |
|---|---|---|
| 找到下一件事 | 哪些需要我处理，处理后会怎样 | 顶部放需要你、动态、我的工单和视图。工作区分看板、候选与评审。先给对象和决定，再给依据。多选时才显示批量操作 |
| 浏览与搜索 | 当前范围内有哪些工作 | PageHeader 显示范围，PageToolbar 先项目后条件。ListRow 放标识、标题、状态，次要字段允许换行。筛选无匹配仍保留清除和翻页 |
| 审阅单项 | 目标、结果、证据能否对上 | 抽屉保留列表上下文，整页承载长文。决定按钮靠近证据。协议和原始日志留在详情 |
| 质量与分析 | 有多少、哪些需要干预 | 首屏保留范围、关键数字、逾期和列表。用原生 details / summary 收起分布、历史和部署比较。禁止折叠唯一的风险提示或错误恢复操作 |
| 修改配置 | 影响谁，谁能改 | SettingsShell 导航，标题右侧放区块主操作，Field 描述作用范围。个人、团队、工作区的同名操作都保留上下文 |

### 设置归属与命名

先看变更影响的对象，再看执行者。能查看连接状态不等于能修改配置。深链保持原有 tab、section 参数，导航切换支持返回。权限判断沿用服务端和各入口已有检查。

| 路径 | 内容 | 放置原则 |
|---|---|---|
| 工作区设置 → 个人 | 个人资料、偏好、浏览器扩展 | 只影响当前用户。扩展连接属于个人授权 |
| 工作区设置 → 集成 | GitHub、GitLab | 入口使用服务名称。工作区管理员配置应用，团队负责人连接团队使用的服务 |
| 工作区设置 → 管理 | 成员、团队、安全 | 工作区身份和访问范围 |
| 工作区设置 → 工作流程 | 字段、标签、自主策略 | 工作区规则 |
| 工作区设置 → 高级 | 服务账号、速率限制、服务器功能 | 运行环境与容量控制 |
| 团队设置 → 团队 / 工作流程 / 自动化 | 常规 / 状态、缺陷分诊、字段 / 智能体凭据、自主策略 | 先选团队。MCP 接入地址和令牌与签发、吊销操作同处。智能体目录用于查找身份 |

### 视觉和交互验收

- 浅色用暖白工作面，深色复用语义变量。强调色只标识当前选择或主操作。选中项同时使用字重和 aria-current，风险同时用文字和颜色。正文与背景对比度目标至少 4.5 比 1。
- 分组标题 12–13 px，导航正文 14 px。组间距离大于组内距离。用分隔线表达层级，避免叠加卡片。计数用等宽数字。图表的零值不画正高度。
- 设置在 720 px 及以下是一张分区列表，点开一个分区是一页（见第三节第 18 条），每一行至少 44 px 高。两种模式共用同一份可见项。检查 375、720、1280 px，验证中文、英文、暗色、键盘和返回路径。
- 新数字必须定义范围、单位、时间窗、去重键、状态和空值。部分加载明确标出，分页按稳定 ID 合并。加载失败提供重试，未取得数据时不要把 0 当作真实值。

## 一、设计意图（原始 Lumen 契约）

`styles/app.css` 头部写明的 Lumen "quiet utility" 原则：

| 维度 | 规则 | Token |
|---|---|---|
| 字体 | IBM Plex Sans / Sans SC 正文，IBM Plex Mono 工单号与代码 | `--font-sans` `--font-mono` |
| 背景 | 平面、暖色纸张；无渐变、无模糊、无 emoji | `--bg` `--bg-raised` `--bg-sunken` `--bg-hover` |
| 结构 | 1px 线承担全部结构：分隔用发丝线，卡片与浮层用较清楚的 `--border-strong`，能按能输入的控件用 `--border-control`（规则 13）；行内卡片无阴影；阴影只给外壳与浮层 | `--border` `--border-subtle` `--border-strong` `--border-control` `--shadow-md/lg` |
| 圆角 | 控件 10 / 面板 12 / 卡片 16 / 外壳 20 / 胶囊 999；微元素 6–8 | `--r-1`…`--r-6` |
| 颜色 | 一个强调色（陶土 / 深蓝），四个语义色；`--accent` 是文字色，承载 `--accent-fg` 的填充用 `--accent-solid`（暗色下更深，INV-1385）；浅底用 `--*-weak`，不在徽章上写 `color-mix` 底色 | `--accent` `--accent-solid` `--danger` `--success` `--warn` `--info` `--accent-weak` `--danger-weak` `--success-weak` `--warn-weak` |
| 动效 | 120–180ms，只动颜色 / 透明度 / 宽度；hover 是着色不是位移 | `--dur-1..3` `--ease` |
| 密度 | 三档密度通过 token 切换，页面不自己定行高 | `--row-h` `--pad-x` `--pad-y` `--content-gutter` |

---

## 二、漂移的证据（2026-10-21 审计）

### 2.1 坏掉的，不只是不一致
- **引用了不存在的类名**：`.btn .btn--subtle .btn--accent .btn--md`（Projects / Cycles / Views 弹窗按钮）、`.ui-action--primary`（Settings 的 Save、Contract 的 Save、Team 设置导航）——主按钮退化为无边框文本。`.truncate` `.sr-only` `.board-project-pills` `.saved-view-card` 等 20 个类也无样式。
- **引用了不存在的 token**：`--warning` `--fg-danger` `--accent-subtle` `--surface` `--text-muted` `--bg-surface` `--border-warning` `--r-full`，永远走硬编码 fallback（蓝色 `#5b8def`、琥珀 `#b45309`），暗色主题下不可读。
- **工单号折行**：`.mono` 只设字体，没有 `white-space: nowrap`；浏览器允许在 `INV-` 的连字符后断行；flex 子项默认可收缩到最小内容宽度。Bugs「Past their SLA」、Health 列表、Issue / Work 页标题、Needs you、In Review 卡片头全部受影响。
- **MarkdownRenderer 不渲染块级语法**：无标题、列表、引用、分割线；In Review 与 Candidates 甚至不调用它，`### 1. 目标` 以裸文本出现在验收卡片上。
- **Graph 节点溢出**：`.dependency-node` 188×46，无 `overflow: hidden` / `min-width: 0`，中文标题最多 13 字，其余画进相邻列。

### 2.2 同一件事的 N 种做法
| 事物 | 现存做法数 | 明细 |
|---|---|---|
| 页面头 | 5 | `.page-header`、Board 内联 header、`.inbox-page__header`、`.page-shell__header`、`.app-shell__header`（错误态）；Settings 没有 |
| 页标题 | 2 | `h1.page-header__title` vs 内联 `<span>`（My Issues / Views / Projects / Cycles / Teams / Work） |
| 筛选区 | 5 | 项目胶囊行（3 种胶囊样式）、`WorkFilterBar`、IQL 输入、Backlog 的 Search/Sort/Direction 表单、Board 290 行内联筛选条；In Review 与 Candidates 使用同一组件但顺序相反、缩进不同 |
| 批量操作条 | 4 | In Review 顶部条 + 重复的 Select all、Candidates 悬浮毛玻璃条（违反无模糊规则）、Needs you 借用、Board 内联 |
| 工单列表行 | 9 | IssueCard、backlog-table、My Issues 内联 grid、bugs-list、search-result、hygiene-item、observation-card、inbox-item、attention-row |
| 按钮 | 6 | CSS `.ui-action*`、内联 `Btn`（primary 是黑底）、未定义 `.btn*`、delivery.css 裸按钮、各页内联、`board-load-more__button` 等专用类 |
| 表单字段 | 12 | 标签大写 / 句首大写混用（`.issue-panel__label` 被定义两次，后者大写覆盖前者）；控件高度 22/24/26/28/30；圆角 5/6/8/10 |
| 原生 `<select>` | 79 处 / 6 套样式 | 无 `appearance` reset，系统箭头直接露出 |
| 对话框容器 | 3 | 1080px 侧抽屉（Report bug 用它却无内边距，表单复用评论框 `.discussion-form`）、原生 `<dialog>` 内联样式、行内卡片 |
| 空态 / 加载态 | 5 | `.observation-empty`、`padding:40` div、`.shell-notice`、`.inbox-page__empty`、`<p style>` |
| 内容宽度 | 8 | max-width 560 / 640 / 720 / 760 / 880 / 960 / 1100 / 无；内边距 5 种 |
| 分段切换 | 5 | `.inbox-page__toggle`、`.graph-tabs`、未定义 `.btn is-active`、Board 内联、胶囊冒充 |
| 统计卡 | 2 | `.bugs-stat`（Incidents 借用）vs `.hygiene-stat` |
| 内联样式 | 651 处 | CyclesPage 95、ProjectsPage 91、BoardPage 71、IssuePage 47、AdministrationTabs 40 |

---

## 三、规则（之后的每个 PR 都适用）

1. **页面骨架只有一种**：`PageHeader`（icon? / title / count? / hint? / actions）+ 可选 `PageToolbar`（项目胶囊 → `WorkFilterBar` → 视图控件，顺序固定）+ `PageBody`（`width: narrow 640 | default 880 | wide 1100 | full`）。不再写 `<div className="page-header">` 散件，不再内联 padding。IQL 输入缩小列表，属于 `filters` 槽（跟在 `WorkFilterBar` 之后，与 In Review 一致，PR #259），不放 `view` 槽；`view` 槽只放排序、保存的视图与视图切换。
2. **工单号永不折行**：`.mono` 带 `white-space: nowrap`；在 flex 行里工单号 `flex: 0 0 auto`，标题 `flex: 1; min-width: 0` 并省略。固定 64px 列改 `max-content`。
3. **控件一套**：`Field`（label + hint + error，标签统一句首大写 12px `--fg-dim`）、`TextInput` / `TextArea` / `Select`（共享 `.control` 基类：高 30px、`--r-3`、`appearance: none` + 自绘箭头、焦点环同全局）。`prop-select` 是 `Select variant="ghost"`。禁止新的 `inputStyle` 常量。
4. **按钮一套**：`Btn` 改为 class-based（`.ui-action` 家族），变体 `accent | subtle | ghost | danger`，尺寸 `sm | md`。删除 `.btn*`；`--primary` 等价 `accent`。
5. **对话框一套**：`DialogShell variant="side" | "modal"`，header（标题 + Close）/ body（`--content-gutter` 内边距，可滚动）/ footer（右对齐操作，sticky）。短表单用 modal（max 520），不用 1080px 抽屉。
6. **列表行一套**：`ListRow`（leading / id / title / meta / trailing 五个槽），`DataTable`（显式 `grid-template-columns`，表头行，右对齐 actions 列，窄屏折叠）。设置页的成员 / 团队 / 标签 / 状态表全部走 `DataTable`。
7. **状态显示**：`StatTile` / `EmptyState`（icon / title / body / action）/ `InlineError` / `LoadingState` / `SegmentedControl` / `BulkActionBar` / `Badge`。
8. **Markdown**：任何展示 description / acceptance / summary 的地方都走 `MarkdownRenderer`，渲染器必须支持标题、列表、引用、分割线、代码块；长文用 `clamp` + "Show more"。
9. **颜色与数字只从 token 来**：TSX 不出现 hex / rgb（`.proj-color-*` 调色板与 Google logo 例外）；状态色 / 优先级色只在 `StatusIcon` 与 `--prio-*` 一处定义；不出现 `fontSize: 13` 一类字面量。
10. **守卫测试**（`styles/design-guard.test.ts`）：TSX 里的每个 `className` 必须在样式表中有定义；样式与 TSX 中的每个 `var(--x)` 必须在 token 块定义；TSX 中 hex 颜色只允许在白名单文件；工单号的匹配只在 `work/work-reference.ts`（INV-1536）；界面文字不出现第 12 条禁用的词（INV-2134）。新漂移在 CI 挡下。
11. **工单号与项目各只有一种显示**（INV-1536）：
    - 文字里出现的工单号（描述、评论、通知、提示、被拒原因）一律经 `WorkReferenceText`（Markdown 里由 `MarkdownRenderer` 自动处理），单个引用用 `WorkReference`。服务端确认是工单才变链接，悬浮显示卡片；**单击在当前页打开抽屉**（`?issue=`，与 ListRow 同一规则），⌘/Ctrl/Shift/中键交给浏览器开整页；显示 issue 本身的路由（`/issue/:id`、Backlog）单击进整页。卡片内容 60 秒后再次悬浮会重新取。任何显示某个工单的悬停（图上的节点、行、标签）都用同一张工单卡：`useWorkHoverCard()`，把 `anchorProps(identifier)` 挂到 HTML 或 SVG 元素上、在任意位置渲染 `card`（INV-1544）；不用原生 `title` / SVG `<title>` 显示工单。不要自写正则或拼 `/issue/` 链接；需要解析时用 `work/work-reference.ts` 的 `findWorkReferences` / `isWorkIdentifier` / `splitLeadingReference`。
    - 被拒的保存一律用 `RefusalNotice`（INV-1534 / INV-1535）：看板与 issue 整页用 `placement="floating"`（固定在视口底部，可关闭），抽屉用 `placement="panel"`（标题下方）；原因经 `WorkReferenceText` 渲染，服务端给出 `next { label path }` 时显示按钮直达（如 "Go to In Review" → `/in-review?focus=INV-972`）。服务端用 `createValidationError(message, { next })` 给出去处。
    - 工单所属项目一律用 `ProjectBadge`（短名 + 稳定配色，悬浮完整仓库；`emptyLabel` 显示 "No project"；没有仓库的项目（INV-1918）传 `name` 显示项目标题；`onSelect` 让它成为筛选控件）。工单详情（抽屉与整页）标题行、看板卡片、Backlog 表格、Projects 列表都用它。


12. **界面用词（INV-2134，ASD-STE100）**：界面文字遵守简化技术英语的几条规则，并只用下表的词。

    **写作规则**
    - 一个词只表示一个意思，一个意思只用一个词。表里没有的新概念，先加进表再用。
    - 按钮说出结果：`Return to Ready`、`Move back to In Review`，不写 `Return`、`Submit`、`OK`。会改变别的东西时写出来（"The contract goes back to its earlier text."）。
    - 指令用祈使句、主动语态：`Open the item and move it to Done.`，不写 `It can be accepted here.`
    - 指令句不超过 20 个词，说明句不超过 25 个词；名词串不超过 3 个词。
    - 标签说出数字真正数的是什么：取消的 bug 也算时写 `Closed within SLA`，不写 `Fixed`；任何附件都算时写 `Postmortem file`。
    - 缩写第一次出现时展开（`Mean time to resolve (MTTR)`）。状态名按原文大小写。
    - 界面不出现：工具 / API 名（`run_report`、`workReview`）、枚举与环境变量（`DERIVED_FROM`、`BLOCKS`、`ADMIN`、`INVOLUTE_SECRET_KEY`）、内部词（needinfo、kernel、rounds、lease、episode）、工单号（`(INV-123)` 写在代码注释里）、仓库路径（`docs/*.md`）、`IQL`（写 filter query）。`design-guard.test.ts` 在 CI 检查 JSX 文本与 `title` / `aria-label` / `placeholder` / `hint` / `label` / `body` / `alt`；`WORDING_ALLOWLIST` 已清空（INV-2135），不要再加条目——改文字。

    **受控词汇表**

    | 概念 | 用这个词 | 不用 |
    |---|---|---|
    | 人对已完成工作说是 / 否 | **Accept** / **Return**（结果写全：Return to Ready） | Reject、Approve、Done（动词） |
    | 人对候选说是 / 否 | **Commit** / **Decline** | Approve、Accept、Reject、close |
    | 人对合同修改、交付变更说是 / 否 | **Approve** / **Decline** | Accept、Reject、authorize |
    | 撤销系统自动做的决定 | **Undo …**（写出撤销的是什么） | Return to me |
    | 外部服务入口 | **Integrations / 集成**。具体条目用服务名 | 把所有外部能力统称为插件 |
    | 连接实现或实例 | **Connector / 连接器** 指适配器，**Connection / 连接** 指已授权的实例 | 把同一实例混称为账号、应用和插件 |
    | 智能体协议 | **Model Context Protocol (MCP) / 模型上下文协议（MCP）**，首次在说明中展开 | 用协议名代替智能体凭据 |
    | 可复用的操作说明 | **Skill / 技能**，将来有实际管理功能时归入对应作用域的自动化 | 把凭据或服务连接称作技能 |
    | 用户浏览器附加程序 | **Browser extensions / 浏览器扩展** | 集成、技能 |
    | 项目下一层已承诺工作 | **Direct items / 直属工作** | 全部工单、子任务总数 |
    | 候选队列 | **Candidates** | triage queue、candidate queue、proposals |
    | 在 agent 的机器上唤醒它已关闭会话的程序 | **Runner**；它做的事写 wake / **could not be woken** | daemon、waker、unreachable、offline |
    | 工作状态 | **Backlog / Ready / In Progress / In Review / Done / Canceled** | Todo、Unstarted、Started、Active、in flight、Completed、Review |
    | 不做就关闭工作 | **Cancel**（对话框的放弃按钮写 Keep open / Back） | Close without doing it |
    | 工作的上级 / 下级 | **Parent** / **Sub-issues** | Contains ancestors、children、tasks |
    | agent 领走工作 | **Claim** / **Release**（只指这件事） | lease、take it back；决策记录不说 claimed，写 stated |
    | agent 问人 | **Question** / **Ask for information** | needinfo |
    | 通知列表 | **Activity** | Inbox |
    | 等你决定的列表 | **Needs you** | todo、What needs you |
    | 团队角色 EDITOR | **Editor** | Member（Member 只指工作区角色 USER） |
    | 自治级别与 agent 信任级别 | **L0–L3** 同一刻度：信任 L*n* 的 agent 在允许 L*n* 的项目里才自动通过；首次出现附名称 | 不用另一套编号 |
    | 工作的负责人 | **Assignee** | Owner（Owner 只指团队 Owner 与 Human owner） |
    | 工作的种类 | **Kind**（Issue / Epic / Decision …） | Type（Type 只指 Bug / Feature / Improvement / Research / Incident） |
    | 优先级 | **Urgent / High / Medium / Low**；没有优先级写 No priority | P0–P3、Important |
    | 严重度 | **SEV1 Critical / SEV2 Major / SEV3 Minor** | severity level 1 |
    | 复现频率 | **Always / Sometimes / Once** | reproducible、intermittent |
    | 不做就关闭的原因 | **Won't do / Invalid / Duplicate / Cannot reproduce / Obsolete / Already done elsewhere** | close reason |
    | 工作之间的关系 | **Blocked by / Blocking / Related to / Duplicate of / Regressed by / Derived from / Discovered during** | linked to、dependency |
    | 新工作放在哪里 | **Project / Location**（No milestone、Directly in the project） | parent picker |

    **中文受控词汇表（INV-3475）**　中文与上表逐条对应：上表换一个词，这里跟着换。改词只改这张表和语言包，不改代码。

    | 概念 | 用这个词 | 不用 |
    |---|---|---|
    | 人对已完成工作说是 / 否 | **接受** / **退回** | 批准、通过、驳回 |
    | 人对候选说是 / 否 | **承诺** / **拒绝** | 批准、提交、通过 |
    | 人对合同修改、交付变更说是 / 否 | **批准** / **拒绝** | 同意、审核通过 |
    | 撤销系统自动做的决定 | **撤销……**（写出撤销的是什么） | 退回给我、回退 |
    | 外部服务入口 | **Integrations / 集成**。具体条目用服务名 | 把所有外部能力统称为插件 |
    | 连接实现或实例 | **Connector / 连接器** 指适配器，**Connection / 连接** 指已授权的实例 | 把同一实例混称为账号、应用和插件 |
    | 智能体协议 | **Model Context Protocol (MCP) / 模型上下文协议（MCP）**，首次在说明中展开 | 用协议名代替智能体凭据 |
    | 可复用的操作说明 | **Skill / 技能**，将来有实际管理功能时归入对应作用域的自动化 | 把凭据或服务连接称作技能 |
    | 用户浏览器附加程序 | **Browser extensions / 浏览器扩展** | 集成、技能 |
    | 项目下一层已承诺工作 | **Direct items / 直属工作** | 全部工单、子任务总数 |
    | 候选队列 | **候选** | 待审队列、提案 |
    | 通知列表 | **动态** | 收件箱、消息、通知中心 |
    | 等你决定的列表 | **需要你** | 待处理、待办（待办只指 Backlog） |
    | 工作状态 | **待办 / 就绪 / 进行中 / 评审中 / 已完成 / 已取消** | 未开始、处理中、审核中、关闭 |
    | 不做就关闭工作 | **取消**（对话框的放弃按钮写保持打开 / 返回） | 不做就关 |
    | 工作的种类 | **工单 / 史诗 / 里程碑 / 项目 / 决策** | 问题、任务、Issue |
    | 类型 | **缺陷 / 功能 / 改进 / 调研 / 事故** | Bug、故障 |
    | 工作的上级 / 下级 | **上级** / **子工单** | 父级、子任务、包含 |
    | agent 领走工作 | **认领** / **释放** | 租约、占用、领取 |
    | agent 问人 | **提问** / **请求信息** | 需要信息、needinfo |
    | 工作的负责人 | **经办人** | 负责人、所有者（负责人只指团队 Owner） |
    | 团队角色 | **负责人（Owner）/ 编辑者（Editor）/ 查看者（Viewer）** | 成员（成员只指工作区角色 USER） |
    | Agent | **智能体** | 代理、助手、bot |
    | 凭据与令牌 | **凭据**（credential）/ **令牌**（token） | 证书、密钥（密钥只指应用的 key / secret） |
    | 暂缓候选 | **暂缓** | 延后、推迟、snooze |
    | 优先级 | **紧急 / 高 / 中 / 低**；没有优先级写无优先级 | 重要、P0–P3 |
    | 严重度 | **SEV1 严重 / SEV2 主要 / SEV3 轻微** | 严重性、致命 |
    | 复现频率 | **总是 / 有时 / 仅一次** | 必现、偶现 |
    | 不做就关闭的原因 | **不做 / 无效 / 重复 / 无法复现 / 已过时 / 已在别处完成** | 关闭原因 |
    | 工作之间的关系 | **阻塞它的 / 被它阻塞的 / 相关 / 重复于 / 派生自 / 发现于**（回归：引入此回归的 / 由此引入的回归） | 父级、依赖、关联 |
    | 新工作放在哪里 | **项目 / 位置**（无里程碑、直接放在项目下） | 父级选择器 |
    | 共用的失败提示 | **会话已结束 / 可看不可改 / 请求过多 / 请先登录 / 登录失败**（INV-3524：语言包 `common.load.*`、`common.readOnly.*`、`common.rateLimit.*`、`board.bootstrap.*`） | 会话过期、无权限、请求太频繁、认证失败 |
    | 其它 | 看板、设置、团队、工作区、标签、证据、运行、评审、后续事项、复盘、时限（SLA）、工作健康度 | 卫生、清理 |

13. **界面文字进语言包（INV-3475）**：人读的文字（JSX 文本、`title` / `aria-label` / `placeholder`、提示与对话框里拼出的句子、浏览器对话框（`window.prompt` / `confirm` / `alert`）里的文字、事件处理函数里存起来再显示的提示）写在 `src/i18n/locales/<语言>/` 的语言包里，组件用 `useT()` 取词；组件不直接 `import { t }`（这样切换语言时不会重渲染，`i18n-guard.test.ts` 挡下）。
    - 英文语言包定键（`area.group.name`），其它语言按键逐条对齐，漏一条不编译；每条消息都要被用到。句子里的元素用 `<Message id values />`，整句留在语言包里；带复数的消息英文写 `one` / `other`，中文只写 `other`。
    - 日期、数字、列表用 `i18n/format.ts` 的 `format*`（跟随应用语言，不是浏览器语言）。常量表（快捷键表、设置分区表）存消息键（`PlainMessageKey`），渲染时再取词。
    - 中文用全角标点；中文与字母、数字之间留一个空格。每种语言用自己的名字显示（English / 简体中文），当前语言下也找得到。
    - 新组件不写内联英文：`untranslated-baseline.json` 记录各文件现存的内联文本数，只降不升；三元表达式和 `&&` 里的字面量也算（`{busy ? 'Saving…' : 'Save'}` 是两条），浏览器对话框（`window.prompt` / `confirm` / `alert`）的文字也算。迁完一个文件，在同一个改动里用 `UPDATE_I18N_BASELINE=1` 调低基线。第 10 条的用词检查同时查两份语言包。
    - 棘轮看不见事件处理函数里的字面量（`setErrorMessage('Could not save.')`、`return 'Unassigned'`、默认参数 `placeholder = 'Filter…'`）。迁移一个文件时把它们一起找出来过一遍（检查方法：在文件里搜引号之间有两个以上英文单词的字符串），不要因为棘轮报 0 就以为迁完了。
    - 出错时存消息键，渲染时再取词；不要在出错那一刻就翻译好存起来，否则之后切换语言，这条提示还是旧语言。服务端返回的原话照存（服务端按 `x-involute-locale` 用请求的语言生成文案，INV-3478；不带该头的调用仍是英文）。`lib/failure.ts` 把这两种情况放在一起：`refusal(message, key)` 存下「服务端的原话，或一条语言包消息」，`failureText(failure)` 渲染时取词（需要你、候选、评审中共用）。
    - 服务端带稳定 `code` 的句子（候选的提交阻碍，`work/commit-blockers.ts`）和结构化的通知正文（`work/notification-text.ts`）：缺少上级时两种语言都给出选择位置的指引。其他情况英文照服务端的句子显示，中文按 `code` 或字段用语言包说，不解析英文原句（只有必填字段名是从原句里取出来的）；不认识的 `code` 回落到服务端原话。只带英文原话的通知（智能体自己的总结、运维告警）照原样显示。
    - 页面之外也要用的取词函数（需要你的等待时长与分组计数 `work/attention-text.ts`）放在 `.ts` 模块里，可以用模块级的 `t`；按类别从表里取的复数消息，表的类型是 `CountPluralMessageKey`（只有 `{{count}}` 要填）。
    - `DialogShell` 的关闭按钮和遮罩名称默认取语言包（`common.close` / `common.closeNamed`），各页不必再传；只有在含义不同时才传自己的 `closeLabel`。`BulkActionBar` 的已选数量、「全选」「清除」和分组名同样默认取语言包（`common.selectedCount` / `common.selectAll` / `common.clear` / `common.bulkActions`）。
    - 界面发出的请求都带 `x-involute-locale`（`localeHeaders()`），服务端按它决定生成的文案用什么语言。Web 直接请求、自己应答预检的路由（`/auth/*` 这类）要放行这个头，否则浏览器在预检时就拒绝整个请求。
    - 人读的文字进语言包，开发者看的日志不进：`console.error` / `console.warn` 的诊断文字、类组件里的 `console.error`（组件读不到模块级 `t`）、前端按前缀匹配的服务端报错前缀（如 `Invalid IQL query:`）。它们不出现在界面上，保留英文。

13. **控件看得见、按得到**（INV-1385，守卫：`styles/control-outline.test.ts`）：
    - 能按、能输入的东西，外框一律 `--border-control`，在每种底色上对比度不低于 3 比 1；悬停加深到 `--fg-dim`，聚焦、选中用 `--accent`，不用更淡的 `--accent-border`。没有类名的输入框自动得到同样的外框。
    - 手机尺寸只写在 `styles/phone.css`（宽度 ≤ 720 px，或横放的手机）：按钮和输入框至少高 44 px（`--tap`），输入文字 16 px（再小 iOS 聚焦时会放大页面）。卡片里的小标签不按 44 px，但字号仍不小于 13 px。平板和电脑不变。
    - 小于 13 px 的字写成 `font-size: max(12px, var(--text-min))`，手机上自动不小于 13 px。
    - 手指或触控笔滑动用来滚动，按住卡片约四分之一秒才拿起它；鼠标和只发鼠标事件的数位板笔照旧直接拖。可拖动的元素不写 `touch-action: none`。

14. **手机用底部标签，不用侧栏**（INV-1385，测试：`App.phone-tabs.test.tsx`）：
    - 手机的条件只有一份：`lib/phone-screen.ts` 的 `PHONE_SCREEN` 与 `styles/phone.css` 的媒体查询相同，由测试保证。组件里用 `usePhoneScreen()`，不另写断点。平板和电脑仍用侧栏。
    - 底部五个标签：需要你、工作、新建、动态、更多（`app/PhoneTabs.tsx`）。页面属于哪个标签由 `app/phone-tab.ts` 决定。侧栏新增一个入口时，也要加进「更多」页（`routes/MorePage.tsx`），否则手机上到不了。
    - 顶部只有页面自己的 `PageHeader`：外壳通过 `PhoneBarContext` 给它返回和搜索。页面自带返回按钮时传 `back`；只说明所在位置（团队、面包屑）时传 `crumbs`，手机才会补上返回。
    - 浮在页面底部的东西，`bottom` 加上 `var(--tabs-h)`，不要盖住标签；电脑上它是 0。

15. **手机的工作页一次只看一个状态**（INV-1385，测试：`App.phone-work.test.tsx`、`e2e/phone-work.spec.ts`）：
    - `BoardPage` 在手机上画 `components/PhoneWork.tsx`：顶部是项目，下面是「筛选、分配给我、缺陷」和一排状态，列表按优先级排。看板、待办和我的工单在手机上都是这一页：`/backlog`、`/my-issues` 由 `app/PhoneWorkRoute.tsx` 转过去。电脑和平板仍是原来的页面。
    - 改状态、选项目、筛选都从屏幕底部打开：`DialogShell variant="sheet"`。它只给手机用，里面放选项，不放长表单；打开时不聚焦输入框，免得键盘盖住选项。
    - 手机上没有开关的筛选（链接里的查询、电脑上选的种类或标签）要显示成可移除的标签：筛选不能在看不见的地方生效。
    - 选中的状态在地址里（`status`），每个团队各记住上次看的一个。
16. **手机的工单页是一整页，只有一处滚动**（INV-1385，测试：`App.phone-issue.test.tsx`、`e2e/phone-issue.spec.ts`）：
    - `IssuePage` 在手机上画 `components/PhoneIssue.tsx`：标题、一排属性、描述、验收标准、子工单、拉取请求、关系，再是收起的几段，最后是评论；写评论的输入框固定在屏幕底部。保存、撤销和草稿与电脑的页面是同一份代码。电脑和平板不变。
    - 从列表打开（`?issue=`）和直接打开（`/issue/:id`）是同一页。前者由 `components/PhoneIssueDrawer.tsx` 盖在列表上，列表留在原处；再点开子工单也在这里，返回一次退一步。
    - 属性从底部的选项列表改（`components/PhoneSheet.tsx` 的 `OptionSheet`，9 项起可以搜索）；标题、描述和合同在占满屏幕的表单里改，点到正文不会进入编辑。
    - 工单页新增一个属性或区块时，两边都要加：属性进 `railDetails`，两边共用；区块放进 `PhoneIssue` 的正文或收起的一段。
    - 这一页没有底部标签，也没有搜索按钮：顶部是返回、编号和「更多」。
17. **手机上新建工单是一整页**（INV-1385，测试：`App.phone-create.test.tsx`、`e2e/phone-create.spec.ts`）：
    - `BoardPage` 在手机上画 `components/PhoneCreate.tsx`：标题、描述，然后一行一个属性（团队、项目、位置、状态、优先级、经办人、类型），点开是底部的选项列表；最下面是一个占满宽度的「新建工单」按钮。按钮一直可以按，缺什么就在它上方说。电脑和平板仍用 `BoardCreateIssueDialog`。
    - 它是地址里的一步（`create=issue`，报告缺陷是 `create=bug`）：返回就关掉，回到打开它的那一页；建好以后工单页接替它的位置。从别的页面打开时用 `openCreateIssueSurface`，不要自己拼地址。
    - 没写完的内容、位置和属性留在草稿里，关闭、返回、刷新都不丢；从父工单新建子工单时，位置以父工单为准。
    - 选「缺陷」会带着标题和描述转到报告缺陷。事故不在类型里，从「更多」报告。
    - 新建时可选的属性多一个，工单页的选项也要一致：两边共用 `components/phone-choices.tsx`；项目和位置与电脑共用 `PlacementPicker.tsx` 的 `usePlacementOptions`。
    - 手机上 `DialogShell variant="side"` 一律占满屏幕，底部按钮平分宽度。
18. **手机上其余的页面：一行一项，点开是一页**（INV-1385，测试：`App.phone-pages.test.tsx`、各页测试里的「on a phone」、`e2e/phone-pages.spec.ts`）：
    - 列表里的一项在手机上是一行，不是盒子、树或表格：先是完整的标题，再是要说的话，最后是编号、项目和时间。`ListRow` 自己会这样排，页面不用另写；整行可以按，行里不再放第二个小按钮。一项能做的几件事放进行尾的「⋯」（`SheetMenu`）。
    - 候选、评审中和项目点开后盖在列表上（`PhoneRecord`），打开的是哪一项在地址里（`open`，用 `useOpenRecord`）：返回时列表还在原处，刷新仍停在这一项。那一项不在已加载的几页里时单独读一次，真的不在了才用 `PhoneRecordGone` 说明。
    - 筛选是列表上方的几个标签：项目一个、「筛选」一个，点开从底部选（`components/phone-filters.tsx`）。`ProjectFilterCombobox` 和 `WorkFilterBar` 在手机上自己会这样画。每点一下就生效，不多留一步返回。
    - 手机上不勾选多项、不排序、不输入查询。电脑上输入过、仍在生效的查询要显示成可移除的标签。
    - 设置是一张分区列表，点开一个分区是一页，返回回到打开它的地方（从列表点开就回列表，直接打开地址也回列表）；`SettingsShell` 要求页面用 `phoneSection` 说明现在是哪一种。顶部写分区的名字，团队设置还在前面写团队（`phoneScope`），正文不再重复。
    - 带表单的 `DialogShell variant="modal"` 在手机上占满屏幕；只问一句话的仍在中间。从一行或一条栏里打开的底部面板放进 `OverScreen`，才会盖住整个屏幕。
    - 图谱、交付时延和运维仍是可以左右拖动的宽页面。

---

## 四、原语目录与归属

| 原语 | 文件 | 替代的旧做法 |
|---|---|---|
| `PageHeader` `PageToolbar` `PageBody` | `components/layout/Page.tsx`（`components/layout/index.ts`）+ `styles/layout.css` | 5 种 header、8 种宽度 |
| `Field` `TextInput` `TextArea` `Select` `Checkbox` | `components/controls/*.tsx` + `styles/controls.css` | 12 种字段、79 个裸 select、5 个 `inputStyle` |
| `Btn`（重写） | `components/Primitives.tsx` | `.btn*` `.ui-action--primary` 内联按钮 |
| `DialogShell` | `components/DialogShell.tsx` | `.issue-panel` 复用、`<dialog>` 内联 |
| `OptionSheet` `SheetOption` | `components/PhoneSheet.tsx` + `styles/phone.css`（`.phone-sheet__*`） | 手机上从屏幕底部打开的选项列表：改一个属性、筛选、页面菜单；9 项起自带搜索。表单不用它，用 `DialogShell variant="side"`（INV-1385） |
| `SheetMenu` `OverScreen` | `components/PhoneSheet.tsx` | 手机上一行或一条栏的「⋯」和它打开的菜单；`OverScreen` 让从行里打开的面板盖住整个屏幕（INV-1385） |
| `FilterSheetChip` `ChipGroup` `ChoiceGroup` `PhoneChip` `ProjectSheet` `PhoneProjectFilter` | `components/phone-filters.tsx` + `styles/phone.css`（`.phone-chip*`） | 手机上的筛选：列表上方的标签和它们打开的面板（INV-1385） |
| `PhoneRecord` `PhoneRecordGone` `PhoneFrame` `useOpenRecord` | `components/PhoneRecord.tsx` | 手机上盖在列表上的一项：打开的是哪一项在地址里，返回时列表留在原处；工单的抽屉也用 `PhoneFrame`（INV-1385） |
| `stateChoices` `priorityChoices` `assigneeChoices` `typeLabels` | `components/phone-choices.tsx` | 手机上状态、优先级、经办人、类型各有哪些选项：工单页与新建页共用（INV-1385） |
| `SettingsShell` | `components/SettingsShell.tsx` | 工作区和团队设置共用分组导航；手机上是一张分区列表，点开一个分区是一页（INV-1385） |
| `MoreResults` 与 `mergeRows` | `components/MoreResults.tsx` | 分页提示、重试与跨页去重。用 `usePageScope` 忽略切换团队前的响应。放在过滤后的列表之外 |
| `SettingsSectionHeader`（`actions` 槽） | `components/SettingsShell.tsx` + `styles/controls.css`（`.settings-section__*`） | 设置区块的「新建」入口排在整个区块之后，被长表格推出视口；区块自己的动作放标题右侧（INV-3419） |
| `SessionEndedNotice` | `components/SessionEndedNotice.tsx` + `styles/layout.css` | 会话结束时在页面及打开的对话框中显示登录提示 |
| `useCloseReason` `useBatchCloseReason` | `components/CloseReasonDialog.tsx` | 单条 / 多条取消确认；每条保留自己的替代项预填（INV-1930） |
| `DataTable` | `components/DataTable.tsx` | 设置页表格、`rowStyle` |
| `ListRow` `IssueRow` | `components/list/ListRow.tsx`（`components/list/index.ts`）+ `styles/content.css` | 9 种行：My Issues grid、`bugs-list`、`search-result`、`hygiene-item`、`inbox-item`、`attention-row` 已迁移；保留 `IssueCard`（Board）、`.observation-card`（In Review / Candidates 的卡片）与 Backlog 表格 |
| `StatTile` `StatRow` `EmptyState` `InlineError` `LoadingState` `SegmentedControl` `BulkActionBar` `Badge` | `components/status/Status.tsx`（`components/status/index.ts`）+ `styles/layout.css`（`Badge`：`styles/content.css`） | 见 §2.2；`Badge` 替代 `.observation-card__status`、`.views-card__kind`、`.context-chip`、`attention-row__flag` |
| `QueryErrorState` | `components/status/Status.tsx` | 列表读取失败（不是空结果），在原页重试当前查询 |
| `FilterChip` `FilterMenu` `FilterSearch` `SortControl` `SavedViewControl` | `components/filters/Filters.tsx`（`components/filters/index.ts`）+ `styles/layout.css` | 5 种筛选区 |
| `MarkdownRenderer`（块级 + `clamp`） | `components/MarkdownRenderer.tsx` + `styles/content.css` | 裸文本；标题 / 列表 / 任务列表 / 引用 / 分割线 / 表格 / 代码块 |
| `.card`（样式类，不是组件） | `styles/content.css` | Projects / Cycles / Views 各自的卡片外壳 |
| `WorkReference` `WorkReferenceText` `useWorkHoverCard`（+ `WorkReferenceProvider`，App 根部挂一次） | `components/WorkReference.tsx` + `work/work-reference.ts` + `styles/content.css` | 自写 `IDENTIFIER` 正则、手拼 `/issue/` 链接、纯文本工单号 |
| `RefusalNotice`（`IssueUpdateRefused` / `nextFor`） | `components/RefusalNotice.tsx` + `styles/layout.css`（`.page-notice--floating`）/ `styles/app.css`（`.issue-panel__error`） | 被拒保存的纯文本错误条、页面顶部或右栏底部看不到的错误 |
| `PullRequestList` / `PullRequestBadge` | `components/PullRequestLinks.tsx` + `styles/app.css`（`.pull-requests*`、`.pull-request-badge*`） | 在属性栏、卡片里各自拼 PR 链接和状态（INV-1703；数据用 `Issue.pullRequests`） |
| `AttachmentChips` | `components/AttachmentChips.tsx` + `styles/app.css`（`.attachment-chip*`、`.attachment-reader__text`） | 卡片上的纯文本文件行；文本 / Markdown 附件在页内抽屉里阅读，其余新标签打开（INV-2489） |
| `FinishedWorkReview` | `components/FinishedWorkReview.tsx` + `styles/app.css`（`.finished-review*`） | 「需要你」里评审完成的工作要在三个页面之间来回；验收、报告、证据、评论和决定放在一页，接受 / 退回始终可见，退回必须写原因，决定后留在原处并可撤销（INV-1092） |
| `DecisionFrame`（`DecisionArticle`、`DecisionBar`、`DecisionComments`、`useDecisionKeys`） | `components/DecisionFrame.tsx` + `styles/app.css`（`.finished-review*`、`.decision-*`） | 「需要你」里每一种决定的共用外壳：问题在最上，阻碍、内容、评论在中间，按钮始终可见。`FinishedWorkReview`、`CandidateDecision`、`ContractChangeDecision`、`QuestionDecision` 都用它。规则只有一条：能撤销的决定按一次，并给出撤销；不能撤销的先说明，再按一次确认；回答发送前说明无法撤回（INV-1092） |
| `DecisionLink`（地址用 `work/decision-address.ts`） | `components/DecisionLink.tsx` | 工单页、抽屉和工作上下文上通往「需要你」的入口；每个决定有自己的地址 `/todo/<工单号>`，邮件、动态和铃铛都指向它，不要各自拼路径（INV-1092） |
| `ReviewDeliveryIcons`（+ `reviewDeliveryMissing`） | `components/ReviewDeliveryIcons.tsx` + `styles/app.css`（`.review-delivery*`、`.issue-card--review-missing`） | In Review 卡片上 commit / run 是否齐全只能点开看；文字放 tooltip 与 aria-label（INV-2813） |
| `WorkLinks` | `components/WorkLinks.tsx` + `styles/app.css`（`.work-links__*`） | 在工单页 / 抽屉里各自拼 commit、PR、证据链接（INV-1673） |
| `SafeImage` / `ImageViewer` | `components/SafeImage.tsx` + `components/ImageViewer.tsx` + `styles/content.css`（`.safe-image`、`.image-viewer*`） | 正文里的裸 `<img>`；只把本站上传和允许的对象存储地址渲染成图片。点击后在当前页放大，可左右旋转 90 度并缩放；不允许的地址仍是链接 |
| `IssuePeek` | `components/IssuePeek.tsx` + `board/issue-peek-edit.ts` + `styles/app.css`（`.issue-peek__*`） | 看板速览卡片。描述用显式 Save / Cancel，冲突时并列服务器正文和草稿，切换或关闭保留未保存的草稿（INV-271） |
| `WorkFiles` | `components/WorkFiles.tsx` + `styles/content.css`（`.work-files__*`） | 工单页只在有文件时列出文件名链接 |
| `ProjectBadge`（`getProjectColorClass`） | `components/ProjectBadge.tsx` + `styles/app.css`（`.project-badge`、`.proj-color-*`） | `IssueCard` 内联徽章、各页复制的 `issue-card__repo-badge` |
| `TriageSuggestions` | `components/TriageSuggestions.tsx` + `styles/content.css`（`.triage-suggestions*`） | Candidates 与 Bug 分诊共用的建议、明确曝光确认与人工纠正；引用只按纯文本显示 |
| 状态色 | `components/StatusIcon.tsx`（`getStatusColorVar` / `statusKindForStateType`） | `graph-colors.ts` 与时间线 CSS 里的重复 hex |
| `Message`（+ `useT` / `useLocale`、`t`、`format*`、`stateLabel`） | `i18n/Message.tsx` + `i18n/messages.ts` + `i18n/use-locale.ts` + `i18n/format.ts` + `i18n/locales/<语言>/*.ts` | 组件里内联的英文、模板字符串拼出的句子、`toLocaleDateString` 一类跟随浏览器语言的格式化（INV-3475） |
| `LanguageControl` | `components/LanguageControl.tsx`（基于 `SegmentedControl`） | 各页自写语言切换；偏好、Tweaks 面板、命令面板、登录页与向导页共用 |
| `NeighbourhoodOmissionNote`（`neighbourhoodOmissionSentence`，看板芯片经 `NeighbourhoodTruncationHint`） | `components/graph/IssueNeighbourhood.tsx` | 工单抽屉 / 整页邻域 / 看板芯片各自写的笼统截断句（INV-1767：写明每一类少了多少，留下的是未结束且最近更新的项；无省略时不出现） |

ListRow 打开规则：列表行（My Issues / Bugs / Search / Incidents / Health）用 `IssueRow open="drawer"`：单击在当前路由加 `?issue=<identifier>`，由 App 壳里的 `IssueDrawerHost` 打开抽屉（Board / Backlog 自带抽屉）；链接 href 仍是 `/issue/:identifier`，⌘/Ctrl/中键交给浏览器打开整页；关闭只去掉 `issue` 参数（INV-1387）。Needs you 与 In Review 不变；In Review 卡片的工单号仍进入 `/work/:id`（上下文页）。

迁移进度见 `IMPLEMENTATION_PLAN.md` 的「UI 一致性」章节；每个阶段对应一张 Involute 工单。
