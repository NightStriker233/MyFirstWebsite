# MyFirstWebsite

NightStriker 的个人网站：个人主页、Markdown 博客、在线工具箱和教室座位分配器。
线上地址：[nightstriker.top](https://www.nightstriker.top/)

## 功能

- **首页**：个人简介、教育经历时间轴、随机一言和访问计数。
- **博客**：Markdown + LaTeX + 代码高亮、搜索与标签、目录、实时预览，以及通过 `/admin` 登录后使用的文章编辑。
- **工具箱**：Base64、文本 Diff、随机数生成、剪贴板分享（有效期 / 阅后即焚）、Wandbox 在线代码运行、Markdown 表格生成。
- **座位分配**：可视化编辑座位 / 空位、性别感知的随机同桌配对、翻牌动画、前后左右轮换、手动调换、文本 / CSV 导入导出和打印。

## 技术栈

- 前端：原生 HTML / CSS / JavaScript，无构建步骤
- 服务端：Vercel Functions（`api/` 目录下的 ES Modules）
- 数据库：PostgreSQL（通过 `pg` 连接）
- 外部服务：Wandbox 编译 API、AtCoder 公开历史数据
- 前端依赖：marked、KaTeX、highlight.js、CodeMirror、DOMPurify（CDN）

## 项目结构

```text
index.html / script.js          首页
blog.html / blog.js             博客
admin.html / admin.js           管理登录、会话状态与退出登录
tools.html / tools.js           工具箱界面与交互
tools-core.js                   工具箱纯函数（随机数、Markdown 表格转义）
SeatAllocation.html             座位分配页面
seat-allocation.js              座位分配逻辑
seat-allocation.test.cjs        座位分配回归测试
style.css                       全站样式
api/posts.js                    博客文章 API
api/auth.js                     登录 / 登出 / 会话状态 API
api/clips.js                    剪贴板 API
api/stats.js                    访问统计 API
api/atcoder.js                  AtCoder 评分代理（暂未被页面使用）
api/_lib/                       可测试的 API 处理逻辑与辅助模块
tests/                          其余自动化测试与测试入口
```

## 环境变量

在 Vercel 项目设置中配置：

| 变量 | 说明 |
|---|---|
| `POSTGRES_URL` | PostgreSQL 连接串 |
| `BLOG_PASSWORD` | 博客管理密码，**必须设置** |

如果缺少 `BLOG_PASSWORD`，`/api/auth` 的登录请求会返回 `503`，不会回退到任何默认密码。
可以参考 [.env.example](.env.example) 在本地创建 `.env`（不要提交真实值）。

## 管理登录

访问 `/admin`（例如 `https://www.nightstriker.top/admin`）进入管理登录页：

1. 输入 `BLOG_PASSWORD` 并提交到 `POST /api/auth`。
2. 默认勾选「记住此设备 7 天」：服务端创建 7 天有效的随机会话，并设置
   `HttpOnly; Secure; SameSite=Strict` 的 `nx_admin_session` Cookie；取消勾选则使用浏览器会话 Cookie，
   服务端最长保留 12 小时。
3. 登录成功后跳回博客页，页面通过 `GET /api/auth` 确认会话后才显示「写文章」和文章编辑按钮。
4. 在 `/admin` 可以查看会话到期时间并退出登录；退出时服务端删除会话，并让浏览器 Cookie 立即过期。

会话保存在 PostgreSQL 的 `admin_sessions` 表中（首次使用会自动建表），数据库里只存 token 的 SHA-256
哈希，不存原始 token。旧的 `blog.html?key=…` 管理链接和 `localStorage` 密码流程已经彻底移除。

## 本地开发

```bash
npm install
npx vercel dev
```

纯静态预览可以直接打开 HTML 或使用任意静态服务器，但博客、统计和剪贴板接口需要
`vercel dev`（或部署到 Vercel）才能工作。

### 静态资源缓存

页面里的本地 JS / CSS 地址带有 `?v=…` 版本号，用来避免浏览器把旧脚本和新 HTML 混用。
`vercel.json` 也为这些资源配置了 `public, max-age=0, must-revalidate`，但当前站点经
Cloudflare 代理时，线上 JS / CSS 的 `Cache-Control` 仍会被 Cloudflare 改写为
`public, max-age=14400, must-revalidate`。因此**修改本地资源时请同步更新 HTML 中的 `?v=` 版本号**；
如果希望以后不必手动改版本号，可以在 Cloudflare 控制台把 Browser Cache TTL 设为
`Respect Existing Headers`，或添加缓存规则让 `*.js` / `*.css` 遵循源站的重新验证头。

## 测试

```bash
npm test
```

等价于 `node tests/run-all.cjs`，只依赖 Node.js 自带模块，不需要数据库。
测试覆盖：座位分配（空位 / 过道配对、单人桌、轮换、整行移动保护、洗牌、HTML 注入）、
管理登录限流与 Cookie 会话、会话哈希存储 / 过期 / 撤销、文章写接口同源与登录校验、
剪贴板并发阅后即焚、访问统计、随机数与表格转义、博客渲染清洗、管理页交互及页面文案。

## 安全说明

- 管理密码只在 `/api/auth` 的登录请求体中提交；浏览器通过 `HttpOnly; Secure; SameSite=Strict` Cookie
  持有随机会话 token，页面 JavaScript 无法读取它。写接口不再接受密码字段，只认有效会话。
- 会话 token 使用 32 字节密码学随机数，数据库只存其 SHA-256 哈希；登出会删除会话，过期会话会在读取时删除，
  新登录时也会清理过期记录。`/api/posts` 的写操作和 `/api/auth` 的 POST 都会校验
  `Origin` 与 `Host` / 反向代理协议同源，降低 CSRF 风险。
- 密码比较使用 SHA-256 摘要的常量时间比较。
- 密码错误有进程内限流（默认 5 次 / 15 分钟）。Serverless 冷启动会重置计数，因此它只能减缓尝试，
  仍应使用足够复杂的 `BLOG_PASSWORD`，并用共享存储实现严格限流。
- 博客 Markdown 渲染结果写入页面前由 DOMPurify 清洗；清洗组件未加载时拒绝渲染 HTML。
- 阅后即焚的剪贴板在数据库事务中用 `SELECT ... FOR UPDATE` 行锁读取并删除，并发请求只有一个能拿到内容。
- `api/` 中的数据库连接启用了宽松 TLS（`rejectUnauthorized: false`），这是为了兼容托管 PostgreSQL；
  如果服务商提供 CA，建议改为校验证书。
