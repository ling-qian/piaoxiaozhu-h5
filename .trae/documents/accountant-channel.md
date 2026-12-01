# 会计渠道闭环：QuickBooks CSV + 会计多客户视图

2026-11-15。依据 `docs/competitive-matrix.md` §5「接下来 90 天」与 `docs/competitive-teardown.html` §11。

## 1. 为什么是这一块

90 天计划的前三段已经落地：

| 段落 | 状态 |
|---|---|
| 月初/月中「本月发现」邮件 | 已上线（`lib/digest.ts`、cron `0 * * * *`） |
| 邮件收票（专属地址、入账） | 已上线（`routes/email.ts`） |
| 供应商价格历史 | 已上线（`routes/price-history.ts`，版本 `75eaddc6`） |
| **QuickBooks CSV 模板 + 会计多客户视图** | **本轮做** |

报告里这块的定义是「双边关系」：会计每月打开一次链接，用久了会主动问客户要这个月的链接，留存责任从老板转到会计身上。现在只做到了「会计能看」，缺的是两件事——**他能把数据导进自己的账套**，以及**他不用逐个翻邮件找客户**。

这两个缺口的严重程度不同。CSV 模板决定「看了之后能不能用」，多客户视图决定「用一个月之后还愿不愿意继续」。按报告顺序一起做。

## 2. 目标与非目标

**目标**

1. 交付包多一个「QuickBooks CSV」下载，会计在 QBO 里能直接导入，不用手工改列。
2. 会计注册一个免费只读账号后，有一个工作台列出他名下的所有客户，每个月打开一次就能把全部客户过完。
3. 客户侧体验不变：仍然是「发一个链接」，不需要会计注册也能看。

**非目标（本轮不做）**

- 不做 QBO/Xero 的 OAuth 直连与双向同步。CSV 已经能覆盖 90% 的小会计习惯，直连要维护第三方应用审核。
- 不做双分录 Journal Entry 模板。先做银行流水式 CSV，等有会计明确要求再补。
- 不开放会计改客户数据、写备注、催资料。只读。
- 不做多会计协作、客户在会计之间转移。

## 3. 四个决策

### 3.1 会计就是一个普通账号，加一个 `role`

不新建账号体系。会计用同一个邮箱注册页注册，`users.role` 置为 `accountant`，`plan_code` 保持 `free` 且不消耗配额。

理由：注册、验证码、JWT、session 全都是现成的；单独一套会计账号意味着第二套密码策略、第二个登录页，收益为零。

### 3.2 绑定靠邀请链接，不靠人工核对

后台「合作会计」标签页给每个 partner 生成邀请链接 `/partner/join?code=XXXX`（复用现有 `/r/CODE` 的形态）。会计用链接注册或登录后，前端调 `POST /api/partner/claim`，服务端校验：

- partner 存在且 `status = 'active'`
- partner 尚未被别的账号认领（`user_id IS NULL` 或等于自己）
- 账号邮箱与 partner 预留的 `email` 一致（后台创建时可填，空则不校验）

通过则同一个 batch 里写 `partners.user_id` 并把 `users.role` 改成 `accountant`。

### 3.3 会计能看到哪些客户：只认注册归因

客户列表来自 `referrals.partner_code = 我的 code`。这条线已有现成数据，不需要新的授权流程。

**已知局限**，写进页面说明：客户如果先自己注册、后找会计，不会出现在列表里。本轮接受，因为报告里的假设就是「会计把码给客户，客户从码进来」。真要覆盖存量客户，需要客户主动授权，那是另一个功能。

### 3.4 只读在服务端兜底

前端隐藏按钮不算。所有会计接口走 `requireAccountant` + `assertClientOfAccountant`，只注册 `GET`。会计账号本身没有项目，写接口天然写不进去，但边界仍要显式校验，避免以后加接口时漏掉。

## 4. 数据模型

新增迁移 `v1/apps/api-worker/src/db/migrations/2026-11-15-accountant.sql`，同步 `src/db/schema.sql` 与 `src/db/types.ts`：

```sql
-- 账号角色。默认 owner；会计账号由认领流程写入 accountant。
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner';

-- 合作方预留邮箱与认领后的账号绑定。email 用于认领校验，user_id 为空表示未认领。
ALTER TABLE partners ADD COLUMN email TEXT;
ALTER TABLE partners ADD COLUMN user_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS ix_partners_user ON partners(user_id);
CREATE INDEX IF NOT EXISTS ix_users_role ON users(role);
```

D1 注意：`user_id` 上建唯一索引，未认领的行全是 `NULL`，SQLite 唯一索引允许多个 NULL，不需要额外处理。

文件头按现有约定写背景与 `wrangler d1 execute` 命令。存量行 `role` 全为 `owner`，不需要回填。

## 5. 接口契约

全部需要用户 JWT。

### 5.1 已有接口的小改

`GET /api/me` 响应加 `role`（`"owner" | "accountant"`）。前端据此决定工作台里显示什么，不做路由级阻断。

### 5.2 认领

```
POST /api/partner/claim
body: { code: "ABC123" }
```

- 已绑定到自己：`200 { code, name, claimed: true }`，幂等。
- 码不存在 / 已停用：`404 Partner not found`（不区分，避免探测哪些码存在）。
- 已被其他账号认领：`409`。
- 邮箱不匹配：`403`。
- 成功后返回同上，`users.role` 已更新。

### 5.3 客户列表

```
GET /api/accountant/clients?month=YYYY-MM
```

`month` 可选，默认当前月；只用来算「这个月有没有数据」，不限制返回的客户范围。

```json
{
  "partner": { "code": "ABC123", "name": "王会计" },
  "month": "2026-11",
  "clients": [
    {
      "user_id": "u_1",
      "name": "阿强茶餐厅",
      "email": "a***@example.com",
      "joined_at": "2026-09-12T08:00:00Z",
      "projects": [
        {
          "id": "p_1",
          "name": "总店",
          "currency": "USD",
          "latest_month": "2026-10",
          "record_count": 128,
          "expense_total": 8420.55,
          "has_share": true,
          "share_path": "/share/9f2c...?ref=ABC123"
        }
      ]
    }
  ]
}
```

排序：`latest_month` 降序，没有数据的排最后；同一客户内按项目创建时间升序。邮箱打码（首字符 + `***@域名`），会计只需要认人，不需要通讯录。

实现：一条 SQL 取 `referrals` join `users` join `projects`，再按 `project_id` 聚合最近的月份与金额；项目数在几十的量级，不做分页。

### 5.4 只读交付包

```
GET /api/accountant/clients/:userId/pack?month=YYYY-MM
GET /api/accountant/clients/:userId/pack/csv?month=YYYY-MM
GET /api/accountant/clients/:userId/pack/qb-csv?month=YYYY-MM
```

前两个复用 `routes/pack.ts` 已有的聚合与 CSV 生成，抽成共用函数（`buildPack`、`packCsv`），差别只在取数条件从「我的项目」换成「客户的这个项目」。`month` 缺省时取该客户最新有数据的月份。

会计不传 `project_id` 时取该客户的第一个项目；多项目客户在前端先选项目再请求。

### 5.5 QuickBooks CSV 规格

```csv
Date,Description,Amount
2026-10-03,"Sysco · 食材采购 · INV-8891",-42.50
2026-10-05,"收款 · 堂食",1250.00
```

- 三列，对应 QBO「Bank transactions」的导入模板。多一列 QBO 会要求手工映射，会计会放弃。
- 支出写负数，收入写正数——这是银行流水的惯例，也是 QBO 判方向的依据。
- 描述 = `商户 · 分类 · 发票号`，缺项跳过，整体截到 100 字符。
- 金额两位小数、不带货币符号；UTF-8 BOM 与现有 CSV 一致。
- `?format=full` 额外输出 `Vendor,Class,Account` 三列，给用 QuickBooks Desktop 或 Xero 的会计。默认仍是三列。

分类不单独成列，是因为 QBO 银行导入只能对整批指定一个科目；真实用法是导入后在银行流水里按描述批量分类。硬塞一个 QBO 不认的列反而会增加导入失败率。

## 6. 前端

| 文件 | 改动 |
|---|---|
| `lib/actions/accountant-actions.ts` | 新建。`claimPartner`、`getClients`、`getClientPack`、`getClientCsv`（沿用 `apiFetchText`） |
| `app/accountant/page.tsx` | 新建。server component，未登录跳登录；无 partner 显示邀请码绑定表单，已绑定显示工作台 |
| `app/accountant/accountant-client.tsx` | 新建。月份选择 + 客户卡片列表 + 三种下载动作 |
| `app/accountant/client/[userId]/page.tsx` | 新建。只读交付包，复用 `app/pack` 的展示组件（把展示层从 `pack-view.tsx` 抽出，`readOnly` 时不渲染操作栏） |
| `app/partner/join/page.tsx` | 新建。读 `?code`，登录后自动 claim，成功后跳 `/accountant` |
| `middleware.ts` | `PROTECTED_PREFIXES` 加 `/accountant`、`/partner` |
| `components/app-shell.tsx` | 侧边栏「工具」组加「会计工作台」；不做 role 条件渲染，未绑定时会看到绑定表单 |
| `lib/i18n.tsx` | 新增 `acct.*` 词条（中英各约 18 条） |
| `app/admin/admin-dashboard.tsx` | 合作会计行加「邀请链接」复制按钮，创建表单加邮箱输入 |

页面上的两句话必须出现，且不加修饰：

- 客户侧：「你的客户不需要注册，仍然是发一个链接。」
- 工作台空态：「只有用你的邀请码注册的客户会出现在这里。客户先注册、后来才找你，需要他重新从你的链接注册一次。」

## 7. 实施顺序

1. **迁移与类型**：写 `2026-11-15-accountant.sql`，改 `schema.sql`、`db/types.ts`（`UserRow` 加 `role`，`PartnerRow` 加 `email`/`user_id`）。
2. **纯函数与单测**：新建 `src/lib/accountant.ts`，导出 `qbCsvRows(records)`、`maskEmail(email)`、`sortClients(clients)`、`describeRecord(r)`。先写测试再写实现，至少覆盖负数金额、字段缺失、描述超长截断、排序、邮箱打码。
3. **抽公共聚合**：把 `routes/pack.ts` 里的取数与汇总抽成可导出的函数，现有 `/pack` 行为不变，跑一遍原有 `pack.test.ts` 确认无回归。
4. **路由**：新建 `src/routes/accountant.ts`（clients / pack / csv / qb-csv）与 `src/routes/partner.ts`（claim），`src/index.ts` 注册；`src/routes/me.ts` 返回 `role`。写路由测试：非会计 403、会计读非名下客户 404、月份非法 400、QB CSV 的 BOM 与负数。
5. **前端**：actions → 工作台 → 只读交付包 → 邀请页 → 侧边栏与词条 → 后台邀请链接。
6. **验证**：后端 `npm test && npm run typecheck`；前端 `npx tsc --noEmit && npm test`。
7. **上线**：D1 迁移（worker 发布前）→ `wrangler deploy` → `npm run cf:build` 后 `npm run cf:deploy`。注意前端必须先重新 build，否则会复用旧产物（上次踩过）。

## 8. 验收

**功能验收**

- 用一个新的邮箱从邀请链接注册，自动成为会计，工作台出现用该码注册的客户。
- 打开某客户 10 月的交付包，行数与合计与客户自己看到的完全一致。
- 下载 QB CSV，在 QBO 测试账套导入：无报错，行数一致，支出合计与页面一致，方向正确（支出为负）。
- 会计账号尝试调用 `POST /api/projects/.../records` 一类写接口，被拒（按账号无项目处理，同时确认没有越权路径）。
- 客户不用注册、不登录，点开分享链接仍能看到交付包。

**指标验收**（连回报告 §6，上线后 30 天看）

- 每位会计带来的客户数：≥ 2 才值得签正式合作。
- 交付包生成率：低于 20% 说明「帮会计交付」没被接受，那时不要在会计线上再加功能。
- 会计工作台的月活：一个月内至少打开过一次的会计占比，低于 30% 说明邮件提醒不够，而不是页面不好用。

## 9. 风险

| 风险 | 处理 |
|---|---|
| 「会计免注册」的对外叙事被削弱 | 对外只说「客户免注册」。会计注册是可选的加成，分享链接一个字都不改 |
| 存量客户不会出现在工作台 | 页面明说局限；下一轮再做「客户授权会计查看」 |
| QBO 导入模板与预期不符 | 上线前用真实 QBO 测试账套跑一遍；不通过就退回三列最小集，不加列 |
| 会计拿到的是只读视图，但仍能看到客户全部经营数据 | 只读范围限定为交付包与明细；不做跨客户搜索；客户列表只显示打码邮箱 |
| 数据量增长后客户列表变慢 | 目前一个会计几十个客户，一条 SQL 够用；超过 200 再分页 |

## 10. 一句话

前面三段解决的是一年内十二次的月末动作；这一段解决的是**会计为什么会主动来要这个月的链接**——他能一键导入，也能一次看完所有客户。
