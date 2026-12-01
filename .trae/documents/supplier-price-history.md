# 供应商价格历史 · 实施计划

## Context

竞品分析的结论里，「供应商价格历史」是唯一会随使用时间复利的资产：用户每月把对账单拍进来，系统就能指出「同一家供应商的同一商品，这个月比上个月贵了多少」。这不是记录工具的功能，而是让用户舍不得走的那一条曲线。

现状的阻碍有两个，都已在代码里确认：

- 账单批量入账把 OCR 的 `line.description` 写进了 `invoice_records.reason`（`records.ts` L408），记录表没有商品名列。数据在，但语义错了。
- 项目页只有月度收支趋势，没有按商户/商品的下钻。

本次目标：把商品名落成正式字段，提供「供应商 × 商品 × 月」的金额趋势接口与页面，并用迁移把已有账单行的描述捞回来。

## 已定决策（用户已确认）

1. **单价口径**：先用「整行金额」做趋势，不引入数量字段；页面如实标注「按整行金额，未除以数量」。
2. **历史数据**：迁移时回填 `item_name = reason WHERE line_no > 1 AND reason IS NOT NULL`。
3. **不做智能匹配**：商品键 = 归一化商户名 + 归一化商品名，只展示出现 ≥2 次的商品。宁可漏，不要错配。

## 改动清单

### 1. 数据模型（worker）

新增 `v1/apps/api-worker/src/db/migrations/2026-11-14-item-name.sql`，文件头照 `2026-11-01-line-no.sql` 写背景与执行命令：

```sql
ALTER TABLE invoice_records ADD COLUMN item_name TEXT;

UPDATE invoice_records
   SET item_name = TRIM(reason)
 WHERE line_no > 1 AND reason IS NOT NULL AND TRIM(reason) <> '';

CREATE INDEX IF NOT EXISTS ix_invoice_records_project_merchant
  ON invoice_records(project_id, merchant_name, invoice_date);
```

同步改：
- `src/db/schema.sql`：`reason TEXT` 后加 `item_name TEXT`，索引区追加同名索引。
- `src/db/types.ts`：`InvoiceRecordRow` 加 `item_name: string | null`。

不新建 `price_history` 表：单项目行数是百级，查询时聚合即可，避免双写漂移，也便于以后改口径。

### 2. 归一化纯函数（worker）

新建 `src/lib/price-history.ts`，只做纯函数，便于单测：

- `normalizeItemName(raw): string | null`：NFKC（全角转半角）→ trim → 空白折叠 → 小写 → 剥掉行尾噪声（`¥12.00`、`$5`、`×24`、`x2`、`*2`、孤立数字）→ 去首尾 `*·-/`；空串或纯数字返回 null。
- `normalizeMerchantName(raw)`：同样的 trim/NFKC/小写。
- `buildPriceHistory(rows, months, now)`: 按 `merchantKey + "\u0000" + itemKey` 分组，丢弃出现 1 次的商品，月份补 `{total:null, avg:null, count:0}` 保证 X 轴对齐，算 `latest/previous/change_pct/change_amount`。

**保留规格文本**（`500ml`、`1kg`、`30枚`）——规格变化本身就是涨价原因。不做编辑距离/同义词合并：把「鸡蛋30枚」和「鸡蛋12枚」并成一条线，结论不可复核。

### 3. 接口（worker）

新建 `src/routes/price-history.ts`，在 `src/index.ts` 约 L107 注册 `app.route("/api", priceHistoryRoutes)`。

```
GET /api/projects/:projectId/price-history?months=6&merchant=Sysco
```

- `months` 1–24，默认 6；`merchant` 可选，服务端归一后比对；越界 400。
- 归属校验复用 `pack.ts` L26 的 `assertProject`（`id + user_id` 查不到 → 404）。
- 查询：`SELECT merchant_name, item_name, amount, invoice_date FROM invoice_records WHERE project_id=? AND user_id=? AND direction='out' AND item_name IS NOT NULL AND item_name<>'' AND invoice_date>=?`；筛选分组都在应用层。
- 响应：

```json
{
  "currency": "USD",
  "basis": "line_amount",
  "months": ["2026-05", "2026-06"],
  "items": [{
    "key": "sysco\u0000鸡蛋 30枚",
    "item_name": "鸡蛋 30枚",
    "merchant_name": "Sysco",
    "occurrences": 6,
    "months": [{"month": "2026-09", "total": 120.5, "avg": 60.25, "count": 2}],
    "latest": {"month": "2026-10", "avg": 62.5, "total": 125, "count": 2},
    "previous": {"month": "2026-09", "avg": 60.25},
    "change_pct": 3.73,
    "change_amount": 2.25
  }]
}
```

`avg` 是「单价代理」，图表画它；`total` 受采购次数影响，只进 tooltip。环比对「上一个有数据的月份」算，不要对相邻空月算。

### 4. 写入与导出（worker）

`src/routes/records.ts` 批量入账（L378-L418）：
- 列清单加 `item_name`，VALUES 加 `?`，bind 在 `line.lineNo` 后追加 `line.description`（追加在末尾，不重排已有参数）。
- 同一处把原来写给 `reason` 的 `line.description` 改为 `null`：账单行没有「分类理由」，商品名从此只认 `item_name`。
- PATCH 字段表（L460 附近）加 `["item_name", body?.item_name]`，允许手工改名。
- `toPayload`（L50 附近）与 `projects.ts` 的序列化同步加 `item_name`。

`src/lib/pack.ts`：
- `PackRecord` 加 `item_name: string | null`。
- `CSV_HEADERS` 末尾追加 `"Item"`（放末尾，不打乱会计已有的列序），行数据末尾加 `csvCell((r.item_name ?? "").trim())`。
- 不要从 `reason` 反推商品名，避免备注混进商品列。

### 5. 前端（sortreceipts）

独立子页，避免把项目页右栏塞满：

- `app/project/[id]/price-history/page.tsx`：server 端取项目与价格数据。
- `app/project/[id]/price-history/price-history-client.tsx`：6/12 个月切换、供应商下拉、商品列表（涨跌排序）。
- `components/price-trend-chart.tsx`：照 `components/monthly-trend.tsx` 的 recharts 结构，`Line dataKey="avg" connectNulls={false}`，Tooltip 显示均价/月合计/次数，金额符号按项目币种。
- `components/price-history-card.tsx`：项目页右栏 `FindingsCard` 之后，展示涨幅前 3 与「查看全部 →」；无数据不渲染。
- `lib/actions/price-actions.ts`：`requireUser` + `apiFetch`，与 `pack-actions.ts` 同构。
- 词条加进 `lib/i18n.tsx` 的 zh/en 两侧：标题、口径说明、空态、仅一个月数据、无可比月份、均价/合计/次数、全部供应商。

空态文案要直说原因：「同一供应商同一商品出现 2 次后才会出现」。

### 6. 测试

- `src/lib/price-history.test.ts`：全角/大小写/行尾噪声归一；规格保留；不同商户不合并；出现 1 次被过滤；缺月补 null；`change_pct` 正负与除零；收入行排除。
- `src/routes/price-history.test.ts`：照 `pack.test.ts` 的内存 D1 替身；他人项目 404、`months` 越界 400、响应含 `currency/basis/months/items`。
- `sortreceipts/tests/price.test.ts`：前端排序/格式化纯函数。

## 执行顺序

1. 迁移 SQL + `schema.sql` + `types.ts`
2. `lib/price-history.ts` + 单测
3. 路由 + 批量入账 + CSV + 路由测试
4. `npm test && npm run typecheck`（api-worker）
5. **生产 D1 迁移**（必须在 worker 发布前，否则新代码写不存在的列会 500）
6. worker 发布
7. 前端页面 + 卡片 + 词条 + 前端测试
8. 联调：用真实账单连续两个月的数据看曲线

## 迁移执行注意

- `ALTER TABLE` 单独用 `--command` 跑；`--file` 里多条语句不会整体回滚，失败要能单条重跑。重跑 `ALTER` 报 duplicate column 时跳过该条。
- 发布前量化缺口：

```sql
SELECT COUNT(*) AS n FROM invoice_records
 WHERE line_no = 1 AND file_id IS NOT NULL AND reason IS NOT NULL;
```

单行账单/账单首行不会被回填，这是「宁可漏」的代价；数字很大再单独决策，本次不静默纳入。

- 迁移后校验必须为 0：

```sql
SELECT COUNT(*) AS missing FROM invoice_records
 WHERE line_no > 1 AND reason IS NOT NULL AND TRIM(reason) <> ''
   AND (item_name IS NULL OR item_name = '');
```

## 已知边界

- 价格历史只覆盖「账单批量入账」的商品行；单张小票、邮件票暂无商品名，不进曲线。
- 不折算单位：`整行金额` 在采购量变化时会波动，页面必须持续显示口径说明，否则会被误读成涨价。
- 不做涨跌提醒推送；先让用户自己看见，再决定是否值得做成触发式邮件。
