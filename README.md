# 数独 · 静心一刻

> 一格一数，慢慢来就好。

一个**零依赖、轻量全栈**的数独小游戏。内置 100 个渐进关卡与每日挑战，支持账号体系、云端进度、经验等级、勋章成就、排行榜与后台管理。未登录也可纯本地畅玩，登录后自动云端同步并累计经验。

线上站点：<https://sudoku.southerly.top/>

## ✨ 功能特性

### 游戏核心
- 🎯 **100 个关卡**，从易到难自动排序（线索数 51 → 25 递减），按难度分 5 档
- 📊 **10 个章节**（晨间练习、轻松起步、数字漫步、午后片刻、静心推理、思路交汇、专注时分、层层深入、终极挑战、大师之路）
- ✏️ **笔记模式**：每格可记录候选数
- ↩️ **撤销**：可回退任意一步
- 💡 **提示**：一键填入正确数字
- 🧩 **挑战模式**：关闭对错提示，纯靠推理
- ⌨️ **键盘支持**：数字 `1-9` 输入、方向键移动、`Backspace/Delete` 擦除
- 📱 **移动端适配**：触控优化与响应式布局
- ⏱ **计时优化**：进入关卡不计时，**首次填数才开始**；完成即停表；每关可「↻ 重新开始」
- 📋 **完成复盘**：显示提示次数、行列宫冲突次数和平均每格用时；冲突统计不依赖本地答案，不将普通落子误算为错误

### 账号与进阶
- 👤 **注册 / 登录**（JWT 认证，Bearer Token）
- 🧑 **个人主页 + 头像**：点击右上角头像打开个人主页（等级/经验/统计/勋章墙/最近成绩），可换 16 款 emoji 头像（云端同步，排行榜同步显示）
- ☁️ **云端进度同步**：登录后自动上传/拉取各关进度与最佳成绩；游客与账号的本地存档隔离，首次登录可选择导入游客进度
- 🏅 **经验等级**：完成关卡获得经验，`exp_needed(level)=100+(level-1)*50`，升级弹提示
- 🎖 **勋章成就**：11 枚勋章（完成数、极速、时长、高难度、连续 7 天完成每日挑战），解锁加经验
- 📅 **每日挑战**：每天全球同题（按日期种子生成，目标 34 线索、唯一解），完成 +40 经验、计连胜（连续完成天数），激活「七日之约」勋章
- ⚡ **快速对局**：一键生成随机唯一解数独（本地 34-41 线索，中等难度），纯练习不计入进度/经验，可分享成绩卡片
- 🔊 **音效**：Web Audio 合成（填数/错误/笔记/擦除/提示/胜利/勋章解锁音），顶部开关可关闭并记忆
- 🌗 **主题跟随**：深浅色三态循环（跟随系统 / 浅色 / 深色），默认跟随系统并在系统切换时实时响应
- 🏆 **排行榜**：所选关卡的时间榜（该关最佳用时，用时越短越靠前），跟随选关联动
- 📤 **成绩分享卡片**：完成关卡/每日挑战后生成 600×800 品牌卡片（关卡·用时·排名·新纪录·用户名·日期），可保存图片/复制到剪贴板/系统分享
- 🛠 **后台管理**：用户/统计/勋章管理，支持封禁、调角色、重置、删除；数据概览含近 7 天完成量/每日挑战/注册趋势/难度分布/勋章解锁榜
- 📱 **PWA 离线**：可「添加到主屏幕」当 App 用，断网也能玩（游戏核心本地可玩，登录态/每日挑战需联网）

## 🚀 快速开始（纯本地）

无需构建，直接用浏览器打开 `index.html` 即可游玩（未登录走本地 `localStorage`）：

```bash
# 方式一：直接双击打开
start index.html

# 方式二：本地静态服务器（可选）
npx serve .
```

> 题库已内置在 `sudoku-data.js`。如需重新生成题库，请安装 Node.js 后运行 `node gen-data.js`。

## 🖥 部署（完整功能：账号 / 云同步 / 等级 / 勋章 / 排行榜 / 后台）

### 环境要求
- Web 服务器：Nginx（宝塔）或 Apache，**PHP 5.4+**（含 `pdo_mysql`、`curl`、`openssl`）
- 数据库：**MySQL 5.7+**（utf8mb4）

### 部署步骤
1. 将项目文件上传到网站根目录（如 `/www/wwwroot/sudoku.southerly.top/`）。
2. 编辑 `api/config.php`，配置数据库连接、`JWT_SECRET`（改为随机长串）、初始管理员 `ADMIN_PASS`。
   > `config.php` 已在 `.gitignore`，请勿提交真实凭据。
3. 访问一次 `https://你的域名/api/install.php` 完成初始化（建基础表、创建管理员并写入勋章种子）。然后在服务器命令行运行 `php api/migrate.php` 创建/升级附加表和字段；迁移可重复执行。完成后删除 `install.php`。
4. 路由说明：
   - **Nginx（宝塔）免伪静态**：接口走查询参数 `?r=xxx`，无需额外配置。
   - **Apache**：`api/.htaccess` 已内置重写，支持路径式 `/api/xxx`。
5. **PWA 离线**：`manifest.json` + `sw.js` 已就绪，需 HTTPS（已满足）。首次访问后 Service Worker 自动缓存应用外壳，可「添加到主屏幕」。
    > 更新资源版本号时递增 `index.html` 对应的 `?v=`，并递增 `sw.js` 的 `CACHE` 常量；资源列表会从页面自动解析。
6. **成绩分享**：完成弹窗点「📤 分享成绩」生成 canvas 卡片，纯前端（无后端依赖）；卡片含排名/新纪录自动判定，未上榜显示「已完成」。

### 升级注意事项
- 更新此版本前，先在服务器项目目录运行 `php api/migrate.php`；执行成功后再切换新版 API。日常 API 请求不再执行数据库结构变更。
- 每日挑战只返回题面，填满后由服务器校验；每日模式不再直接提示答案，也不会在服务器确认前记为完成。
- 正式闯关按服务器通关记录解锁，离线本地完成不等于服务器已确认通关。
- 提示通关同样计入账号完成与解锁状态，跨设备同步不再依赖排行榜最佳成绩；登录后的完成状态和最佳成绩以服务器为准。发布时先更新 API，再更新前端。
- 本地待同步的棋盘（含擦除、笔记删除）不会被拉取覆盖。若两端同时修改，将提示是否用本地更新云端；取消则暂停该关上传，下次登录重新确认。覆盖前的云端版本可在存档历史中恢复。
- 云进度拉取会校验账号归属和同步轮次，切换账号、退出重登或发起新同步后，不再应用旧响应。
- `PRIVATE_DATA_DIR` 应指向网站目录之外的可写目录。每日题目缓存会检查真实路径；不安全或不可写时回退系统临时目录，仍不可用则不写缓存。
- 如果旧版本曾在网站目录内生成题目缓存，新版不会继续使用这些文件，但上线前仍须清理旧缓存或配置服务器禁止访问，避免旧答案文件继续公开。
- 普通关卡现在由服务器校验完成，客户端不再保存完整答案。API 5xx 响应仅返回通用提示和错误编号（`extra.requestId` / `X-Request-ID`）；异常详情只写私有按日日志，通过 `requestId` 关联，不记录请求密码、令牌或棋盘内容。
- 普通关卡提示由服务器返回单格答案；使用提示的对局仍可获得经验，但不计入最佳成绩、全站榜或好友榜。快速对局保留本地提示，每日挑战不提供提示。
- 游客可离线按数独规则完成普通关卡并在本机解锁下一关，成绩不上传排行榜；普通关卡提示及登录账号的正式结算需要联网。游客本地通关不能代替服务器通关记录。

### 后台管理
访问 `https://你的域名/admin/`，用 `config.php` 里的管理员账号登录（`role=admin`）。

后台始终请求当前站点的 `/api/index.php`，本地或测试环境不会再自动连接生产域名。

## 🎮 玩法说明

| 操作 | 方式 |
|------|------|
| 选择格子 | 鼠标点击 / 触控点选 |
| 填入数字 | 点击下方数字面板，或按键盘 `1-9` |
| 移动格子 | 键盘方向键 `↑ ↓ ← →` |
| 擦除数字 | 键盘 `Backspace` / `Delete`，或「擦除」按钮 |
| 笔记 | 切换「笔记」模式后输入数字 |
| 撤销 | 「撤销」按钮 |
| 重新开始 | 「↻ 重新开始」按钮（清空本关进度并归零计时） |
| 提示 | 选中空格后点「提示」，填入正确数字 |
| 挑战模式 | 侧边栏开关（不提示对错） |

完成一关后自动解锁下一关，记录用时与最佳成绩；登录后云端保存并结算经验/勋章。

## 🗂 项目结构

```
sudoku/
├── index.html            # 页面骨架：棋盘、面板、侧边栏、登录弹窗、完成弹窗
├── sudoku.js             # 全部前端逻辑（游戏 + 认证 + 云同步 + 排行榜 + 计时）
├── sudoku.css            # 样式（含移动端适配、勋章墙、排行榜）
├── sudoku-data.js        # 自动生成的题库（100 关）
├── gen-data.js           # 题库生成工具（一次性脚本）
├── manifest.json         # PWA 应用清单（名称/图标/standalone）
├── sw.js                 # Service Worker（离线缓存应用外壳）
├── icons/                # PWA 图标（192/512 + apple-touch-icon）
├── admin/                # 后台管理前端
│   ├── index.html
│   └── admin.js
├── api/                  # 后端 API（PHP + MySQL）
│   ├── index.php         # 路由入口（?r= 查询参数式）
│   ├── config.php        # DB / JWT / 管理员配置（gitignore）
│   ├── db.php            # PDO 单例
│   ├── jwt.php           # JWT HS256 手写实现
│   ├── auth.php          # requireAuth / requireAdmin / bearer_token
│   ├── compat.php        # PHP 5.4 兼容层（password_hash 等价、ph_verify）
│   ├── resp.php          # JSON 响应助手（ok/fail/body）
│   ├── install.php       # 首次初始化（建表 + 管理员 + 勋章种子）
│   ├── migrate.php       # 部署时运行的命令行数据库迁移
│   ├── schema.sql        # 数据库结构
│   ├── .htaccess         # Apache 路径式重写
│   └── handlers/         # auth.php / progress.php / game.php / daily.php / profile.php / admin.php
├── docs/UPGRADE_PLAN.md  # 升级规划（阶段一~五）
└── README.md             # 本文档
```

## 🗄 数据库设计

| 表 | 说明 |
|----|------|
| `users` | 用户（username/password_hash/nickname/avatar/role/status/exp/level） |
| `game_progress` | 云端进度（每关一份：cells 81 字符、notes、seconds） |
| `game_records` | 通关记录（level、seconds、is_record、played_at） |
| `achievements` | 勋章定义（code/category/cond_type/cond_value/points/active） |
| `user_achievements` | 用户已解锁勋章 |
| `daily_records` | 每日挑战完成记录（user_id/date/seconds，每日每用户唯一） |

## 🔌 API 接口

通用响应：`{ok: true, data: {...}}` 或 `{ok: false, error: "..."}`。认证接口请求头带 `Authorization: Bearer <jwt>`。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `?r=auth/register` | 注册 `{username,password,nickname}` → `{token,user,expNext,levelExp}` |
| POST | `?r=auth/login` | 登录 → `{token,user,expNext,levelExp}` |
| GET  | `?r=auth/me` | 当前用户信息 + 经验/等级 |
| GET  | `?r=progress` | 拉取全部云端进度 |
| PUT  | `?r=progress/{level}` | 上传单关进度 `{cells,notes,seconds}` |
| POST | `?r=game/complete` | 结算 `{level,seconds}` → `{expGain,level,levelUp,isRecord,newAchievements}` |
| GET  | `?r=achievements` | 勋章列表 + 用户解锁状态 + 进度 |
| GET  | `?r=me/stats` | 统计 + `completedLevels`（含提示通关）+ `unlocked` + `bestByLevel`（仅无提示最佳） |
| GET  | `?r=profile` | 个人主页聚合（用户/统计/各关最佳/最近成绩/每日/勋章） |
| PUT  | `?r=me/avatar` | 设置头像 `{avatar}`（emoji 或图片 URL，≤64 字符） |
| GET  | `?r=leaderboard&level=X` | 某关卡时间榜（该关最佳用时，用时短靠前） |
| GET  | `?r=friends` | 当前用户的好友列表 |
| POST | `?r=friends/add` | 按用户名添加好友 `{username}` |
| POST | `?r=friends/remove` | 移除好友 `{id}` |
| GET  | `?r=leaderboard/friends&level=X` | 好友（含本人）该关最佳时间榜 |
| GET  | `?r=me/export` | 导出 JSON（version 2，含进度历史和尝试记录） |
| GET  | `?r=daily` | 今日挑战（题面+完成状态+连胜+近60天记录） |
| POST | `?r=daily/complete` | 每日完成结算 `{seconds}` → `{expGain,streak,firstToday}` |

### 后台（需 `role=admin`）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET  | `?r=admin/overview` | 总览统计 |
| GET  | `?r=admin/users` | 用户列表（分页/搜索/排序） |
| GET  | `?r=admin/users/{id}` | 用户详情（统计/勋章/最佳各关） |
| POST | `?r=admin/users/{id}/status` | 封禁/解封 |
| POST | `?r=admin/users/{id}/role` | 调整角色（user/admin） |
| POST | `?r=admin/users/{id}/reset` | 重置用户进度 |
| POST | `?r=admin/users/{id}/delete` | 删除用户 |
| GET  | `?r=admin/achievements` | 勋章列表 |
| POST | `?r=admin/achievements/{id}/toggle` | 启用/停用勋章 |
| GET  | `?r=admin/logs` | 操作日志 |

## 🏅 等级与勋章

**经验来源（`game/complete` 结算）**

| 行为 | 经验 |
|------|------|
| 完成关卡（按难度档） | 入门 20 / 简单 30 / 中等 40 / 困难 50 / 挑战 60 |
| 首次完成该关 | 额外 ×1.5（向下取整） |
| 刷新本关最佳 | 额外 +20 |
| 解锁勋章 | 勋章 `points` 值 |

**升级公式**：`exp_needed(level) = 100 + (level - 1) * 50`；等级由累计经验推算。

**勋章（11 枚）**：完成数（1/10/25/50/100 关）、极速（单关 <60s / <30s）、累计时长（1h/10h）、高难度（第 81 关及以上）、连续 7 天完成每日挑战（`daily_7` 七日之约）。

### 每日挑战

- **题面**：按日期（`Asia/Shanghai`）做种子确定性生成（LCG + 随机变换 + 挖空保持唯一解），目标 34 线索，全球每天同题，无需缓存。
- **独立**：不占用 100 关闯关进度（不写 `saved.boards`、不占 `completed`）。
- **结算**：完成 +40 经验（一天一次计经验），连胜 = 连续完成每日挑战的天数（含今天）。
- **接口**：`GET ?r=daily`（今日题+完成状态+连胜）、`POST ?r=daily/complete`（`{seconds}`）。

## 🔧 题库生成（gen-data.js）

题库由 Node.js 脚本离线生成，核心流程：

1. **构造合法解**：由 `(r*3 + r/3 + c) % 9 + 1` 生成基础完整解
2. **随机变换**：数字置换 + 行列/块交换 + 转置，扩充题目变体
3. **唯一解挖空**：逐步挖掉数字，每次用回溯求解器保证解唯一
4. **难度排序**：以 MRV 回溯的**分支数**作为难度指标，从易到难输出

每关数据为 81 字符的 clue 串（`0` 表示空格）与 81 字符的 answer 串。

## 🛠 技术栈

- **前端**：原生 HTML / CSS / JavaScript（IIFE，无框架、无构建、`fetch`）
- **后端**：PHP 5.4+（PDO 预处理、手写 JWT HS256、crypt 兼容层）
- **数据库**：MySQL（utf8mb4）
- **生成脚本**：Node.js（仅用于生成题库，运行时不依赖）
- **存储**：未登录用独立游客 `localStorage`；登录后按用户 ID 隔离本地兜底并同步云端（MySQL）

## 🔒 安全要点

- 密码 `crypt()` Blowfish 哈希（PHP 5.4 兼容），绝不明文存储
- PDO **预处理语句**，杜绝 SQL 注入
- JWT **签名 + 过期校验**，密钥在 `config.php`（不提交 git）
- 管理端点强制 `role=admin` 校验
- 服务端输入校验：`level ∈ [1,100]`、`seconds ∈ [0,1e5]`、`cells` 长度 81
- 响应统一 `{ok, data|error}`

## 🧪 本地测试

使用支持 `node:test` 的 Node.js 运行：

```bash
node --test tests/*.test.js
```

测试覆盖存档隔离、同步竞争、提示通关解锁、复盘冲突统计、模式切换和后台同源请求等场景。

`tests/api-behavior.test.js` 还会使用 PHP 执行真实处理函数，验证备份笔记恢复、统计响应和 5xx 信息隐藏；数据库使用内存替身，**不读取 `config.php`，不连接实际数据库**。默认使用 PATH 中的 `php`，也可通过 `PHP_BINARY` 环境变量指定解释器。未安装 PHP 时，这部分测试会明确显示为跳过，不能视为后端验证通过。

这些测试不能代替真实 MySQL 环境中的 API 联调和并发事务测试。

## 🧰 数据备份与保留

- 个人导出 JSON 含棋盘、每日记录和账号统计，视为敏感数据；下载后由用户自行存入加密盘或密码管理器。恢复会覆盖同关云棋盘，但先自动创建历史快照；奖励、比赛成绩和勋章不会从客户端备份恢复。
- `game_progress_history` 每关最多保留最近 10 个快照。
- `game_attempts` 清理策略为仅删除 180 天前已完成的尝试；未完成尝试保留。手工执行 `php api/maintenance.php` 只做 dry-run，确认数量后才执行 `php api/maintenance.php --apply`。不要直接挂定时任务而不先检查输出。
- 数据库定期备份由部署环境负责；恢复前先将数据库备份到站点目录之外，并在隔离环境演练恢复。
- 每日挑战侧栏显示今日完成状态与当前连胜；个人主页日历点击已完成日期可只读回顾当日题面（不计时、不计分、不返回答案）。

## 📄 许可证

本项目基于 MIT License 开源。
