# 冷启动实验：付费意愿验证（D1–D14）

这份文件只回答一个问题：**有没有人愿意为「月度交付包」付 $3.99。**

它不替代 `30-day-promo-plan.md` 的会计主线——Arm B 就是主线的一部分，只是把「会计回复率」换成了可判定的付费漏斗。

## 0. 先决条件（没解决不要发）

**当前状态（2026-11-26）**：名单 20 家已核实（A001–A020，Portland 7 / Denver 6 / Seattle 4 / Austin 3）。邮寄地址已写进三封邮件页脚，**只剩发送通道没定**。

已排除、不要重复添加：Tarka Indian Kitchen、Fire Bowl Cafe（连锁）；El Tacuba（Medford MA）、Tinga（Montclair NJ）（城市不对）；Ember & Oak Coffee（模板假站）；Austin's Coffee Crafters（入职邮箱）；Tom's Waffles（纯外送）；BOXBOX（暂停营业）；The Corner Office（酒店餐厅，账在总部）；The Leeky Fig（共享厨房）。

| 事项 | 状态 | 说明 |
|---|---|---|
| 邮寄地址 | **已有** | 已加到 A/B/C 三封页脚：`Qianling Technology Co., Ltd. · Room 1203, Approximately 150 meters southwest of the intersection of Dengliang Road and Houhai Avenue, Nanshan District, Shenzhen 518000, China` |
| 发送通道 | **代码就绪，待 onboard** | 已定用 Cloudflare Email Sending 走自己的域，不再用 Resend。需要在控制台 onboard 域名并部署，步骤见第 9 节 |
| 合作方码（Arm B） | **待建** | 10 家会计各一个码，不能共用。`/admin` → 合作会计 → 新建 |
| 样例交付包链接 | 已有 | 英文：`/share/082994bacf314c58846c0f606fe914e6` |

## 1. 两条臂

| | Arm A：直接餐厅 | Arm B：簿记公司 |
|---|---|---|
| 样本 | 100 家独立餐厅 | 10 家事务所 |
| 地区 | 美国为主，英国/加拿大/澳洲补位 | 同 |
| 文案 | 变体 A（首封）+ 变体 C（第 3 天跟进没回的） | 变体 B |
| 链接 | `?utm_source=email&utm_medium=cold&utm_campaign=w9-resto` | `/promo?utm_source=email&utm_medium=cold&utm_campaign=w9-bookkeeper` |
| 目的 | 测「老板自付」 | 测「会计带客户」 |
| 每天上限 | 20 封 | 5 封 |

**为什么两条一起做**：A 出数快但天花板低；B 出数慢但每个会计背后是 5–30 家客户。两条臂用不同的 `utm_campaign`，后台渠道页能分开看。

### 入选标准（不符合就跳过，宁缺毋滥）

- 独立单店或 2–3 家的小连锁，**不是加盟连锁**（加盟店的后台会计在总部，不归他管）
- 官网有公开的联系邮箱，或 Facebook / Instagram 主页留有邮箱
- 近 30 天有更新（说明还在营业）
- 能用一句话说出「为什么发给他」——写不出就跳过，这是唯一的质量门槛

### 排除

- 欧盟国家（GDPR，先不做）
- `info@` 之外的群发地址（如 `press@`、`careers@`）
- 已经在上门推销名单里的、或明确写过「不接受推销」的

## 2. 判据：四道门

只看这四个数，全部来自收件箱与 D1，不看播放量和点赞。

| 门 | 定义 | 不合格说明什么 | 合格线 |
|---|---|---|---|
| 门 1 | 回复率（回 stop 也算回复）/ 送达数 | 主题、人群或送达出了问题 | ≥5% |
| 门 1b | 回复者里注册的比例 | 有兴趣但产品接不住，或回复时给错了东西 | ≥50% |
| 门 2 | 注册后拍到第 6 张的比例 | 产品没进真实流程，免费额度也没撞到 | ≥40% |
| 门 3 | 拍到第 6 张后付费的比例 | **这才是付费意愿**：卡点位置或价值感知错 | ≥20% |

四道门是串联的。门 3 <10% 就是明确的产品结论：交付包不值 $3.99，要改的是产品，不是投放。

**为什么门 1 不是「注册率」**：首封和跟进信都不放链接（放链接会拉低送达率），带 UTM 的链接只在对方回复后发出。所以注册必然来自「回复 → 人工回信」这一步，回复率才是第一道真实漏斗。

## 3. 排期

| 天 | Arm A | Arm B |
|---|---|---|
| D1 | 发 20 封 A（A001–A020） | 建 5 个码，发 5 封 B |
| D2 | 20 封（A021–A040） | — |
| D3 | 20 封 + 给 D1 未回的 20 封发 C | 发 5 封 B（B006–B010） |
| D4 | 20 封 + 给 D2 未回的 20 封发 C | 给 D1 未回的 5 家发 C |
| D5 | 20 封 | — |
| D6 | 给 D3/D4 未回的发 C | — |
| D7–D13 | 不上量，只回信、只记录 | 同 |
| D14 | 跑漏斗 SQL，写结论 | 同 |

跟进只发一次。第二次追问会把域名送进垃圾箱。

## 4. 每封怎么发

1. 主题、正文直接用 `overseas-promo-kit.md` 的 A / B / C，**不要改正文**——改了就没法归因。
2. 每封单独写开头一句，写不出就换一家。
3. 正文里不放链接（C 也一样）。链接放签名后的第一行？**不，链接只给回复的人**。首封带链接会拉低送达率。
4. 发完立刻在 `cold-start-targets.csv` 填 `sent_at`、`variant`。
5. 收到回复：先在 `replied_at` 记时间，再人工回。要样例就给快照链接，要试就发 `/r/<CODE>`。

**退订处理**：回 `stop` 的，在 `opt_out` 列填 `1`，永不再发；同一域名下的其他地址也一起排除。

## 5. 记录表

`cold-start-targets.csv`，110 行骨架已建好（A001–A100、B001–B010）。

| 列 | 填什么 |
|---|---|
| `email` | 收件地址 |
| `segment` | 餐厅写菜系（如 `ramen`），事务所写「服务几家餐饮客户」 |
| `source_url` | 从哪个页面找到的邮箱，日后被投诉能自证来源 |
| `partner_code` | 仅 Arm B，建好码后填 |
| `sent_at` / `variant` | 发送时间与用的 A/B/C |
| `replied_at` | 回复时间，没回留空 |
| `registered_at` | 后台/渠道页看到注册后填 |
| `receipts_14d` | 14 天内拍了几张 |
| `reached_6` | 是否拍到第 6 张（1/0） |
| `paid_at` | 首次付费时间 |
| `opt_out` | 回 stop 填 1 |

## 6. 第 14 天读数

在 Cloudflare 控制台 → D1 → `piaoxiaozhu` → Console 里跑。

**先记住一条**：带合作方码注册的人，`signup_sources` 会被改写成 `source='partner'`、`campaign=NULL`（见 `routes/auth.ts` 的注册逻辑）。所以两条臂必须分开统计——Arm A 看 `campaign`，Arm B 看 `referrals.partner_code`。

**Arm A：直接餐厅（按 campaign）**

```sql
SELECT
  s.campaign,
  COUNT(DISTINCT u.id) AS signups,
  SUM(CASE WHEN r.n >= 6 THEN 1 ELSE 0 END) AS reached_6,
  SUM(CASE WHEN o.paid = 1 THEN 1 ELSE 0 END) AS paid
FROM users u
JOIN signup_sources s ON s.user_id = u.id
LEFT JOIN (
  SELECT user_id, COUNT(*) AS n FROM invoice_records GROUP BY user_id
) r ON r.user_id = u.id
LEFT JOIN (
  SELECT user_id, MAX(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid
    FROM orders GROUP BY user_id
) o ON o.user_id = u.id
WHERE s.campaign = 'w9-resto'
GROUP BY s.campaign;
```

**Arm B：簿记公司（按合作方码）**

```sql
SELECT
  ref.partner_code,
  COUNT(DISTINCT u.id) AS signups,
  SUM(CASE WHEN r.n >= 6 THEN 1 ELSE 0 END) AS reached_6,
  SUM(CASE WHEN o.paid = 1 THEN 1 ELSE 0 END) AS paid
FROM referrals ref
JOIN users u ON u.id = ref.user_id
LEFT JOIN (
  SELECT user_id, COUNT(*) AS n FROM invoice_records GROUP BY user_id
) r ON r.user_id = u.id
LEFT JOIN (
  SELECT user_id, MAX(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid
    FROM orders GROUP BY user_id
) o ON o.user_id = u.id
WHERE ref.partner_code IN ('<CODE1>', '<CODE2>')
GROUP BY ref.partner_code;
```

把 10 个码填进 `IN` 里。哪个码带来的人多，就是哪家会计真的转发了。

**逐人明细（用于判断卡在哪）**

```sql
SELECT u.email, u.created_at, s.source, s.campaign,
       (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects,
       (SELECT COUNT(*) FROM invoice_records ir WHERE ir.user_id = u.id) AS receipts,
       u.plan_code, u.plan_expires_at,
       (SELECT MAX(paid_at) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS last_paid
  FROM users u
  LEFT JOIN signup_sources s ON s.user_id = u.id
 WHERE u.created_at >= '2026-11-26'
 ORDER BY u.created_at DESC;
```

分母（送达数）从 CSV 里数：`sent_at` 非空且 `opt_out` 为空的行数。退信要单独记，不能算送达。

## 7. 到点怎么决策

| 结果 | 结论 | 下一步 |
|---|---|---|
| 门 1 不过 | 触达失败，产品没被看见 | 只改主题与前两句，换 20 家重测，不加量 |
| 门 1b 不过 | 有人回但没注册 | 查回信里给了什么：快照链接打不开、码失效、注册流程太长 |
| 门 2 不过 | 有人注册但不往上传票 | 查首屏与免费额度：是不是上传入口太深、5 张太少 |
| 门 3 不过 | **付费假设被证伪** | 停投；把交付包改成按次收费或提价重测，别加名单 |
| 四道全过 | 假设成立 | 加量到 300 封，同时把 Arm B 的会计复制到 30 家 |

## 8. 这次实验不能证明什么

- 不能证明留存。付一次不等于第二个月还付，留存要看 D30。
- 不能证明会计渠道跑得通。Arm B 只有 10 家，样本太小，只能看方向。
- 不能证明定价最优。只测了 $3.99 一档，涨价/按次都没测。

## 9. 发送通道：Cloudflare Email Sending

代码已经写完，不依赖 Resend，也不用买第三方工具：

- `wrangler.jsonc` 加了 `send_email` 绑定，只允许 `clark@qianling-tech.top` 发信
- `POST /api/admin/mail`（`X-Admin-Token` 鉴权）负责拼 MIME 并交给绑定发送
- `scripts/send-cold-batch.mjs` 读名单逐封调用，默认 dry-run，已发记录写 `docs/cold-start-sent.log`

剩下的是控制台与部署，按顺序做：

1. Cloudflare 控制台 → Email → Email Routing（或 Email Service）→ 开启 **Email Sending**，把 `qianling-tech.top` onboard。它会给一条 DKIM 记录，照它给的加到 DNS。
2. 补 DMARC（这个域目前没有）：加 TXT 记录 `_dmarc`，值 `v=DMARC1; p=none; rua=mailto:support@qianling-tech.top`。先用 `p=none` 只观察，别一上来就 quarantine。
3. 设置发件地址：Worker `piaoxiaozhu-api` → Settings → Variables and Secrets，加 `MAIL_FROM` = `clark@qianling-tech.top`。用 secret 而不是 vars，避免进 git。
4. 部署：`cd v1/apps/api-worker && npx wrangler deploy`（本机连不上 Cloudflare API，换台网络正常的机器，或在控制台里改配置后重新部署代码）。
5. 试水一封：`ADMIN_TOKEN=... node scripts/send-cold-batch.mjs --to 你的邮箱 --send`。收到后看原文，确认 `spf=pass`、`dkim=pass`、`dmarc=pass`。
6. 正式发 20 封：`ADMIN_TOKEN=... node scripts/send-cold-batch.mjs --send`。默认 150 秒间隔，约 50 分钟发完。

几条纪律：

- 脚本默认 dry-run，不加 `--send` 只打印。
- 发过的 id 记在日志里，重跑自动跳过，不会重复打扰同一家。
- 发完这 20 封就停，等 D14 的数。不要顺手加到 100。
- `--to` 试水不会占用名单里的任何一行。
