# 簿记员收票门户：调研工具包

日期：2026-11-30
目标：验证「餐厅记账人的供应商账单收票台」是否值得做、谁最疼、愿意付多少、最小可用形态是什么。

演示页：`index.html`（同目录，双击打开即可，无需联网）

---

## 0. 研究目标与假设

我们要验证的不是「客户门户有没有人用」，而是：

1. 服务餐厅的簿记员，是否把「每月催供应商对账单」列为前三大时间黑洞；
2. 他们现在是否真的在用 Dext / Hubdoc / TaxDome / 邮件 / 微信 / WhatsApp，并对其中某一环不满；
3. 客户不愿意登录门户是否是核心障碍；
4. 「免登录上传链接 + 专属收票邮箱 + 按客户状态板」是否能明显减少催收时间；
5. 他们是否愿意为「每客户每月 $2–3」或「每所 $29–79/月」付费；
6. 行项目（商品、数量、单价）对他们的价值，是否足以成为选择我们而不是 Hubdoc 的理由。

### 需要被推翻的核心假设

> 餐厅记账人愿意为「对账单行项目 + 催收状态 + 免登录上传」单独付费。

如果访谈里没人能说出最近一次催对账单的具体经历，或者没人愿意试用，这个假设就不成立，应停止开发。

---

## 1. 目标访谈对象

### 理想画像

- 独立簿记员或小型记账公司（1–5 人）；
- 服务 **5–50 家餐厅/咖啡馆/酒吧**；
- 主要工具是 QuickBooks Online 或 Xero；
- 客户目前通过邮件、短信、WhatsApp、微信或纸质交付票据；
- 每月要处理多家供应商的对账单（Sysco、US Foods、Restaurant Depot、本地菜商等）；
- 对「客户不交票」「对账单行项目要手工敲」有明确抱怨。

### 不适合作为首批访谈对象

- 只做税务申报的 CPA 事务所（TaxDome 的主场，收票不是核心）；
- 大型连锁餐饮集团的财务团队（MarginEdge / Restaurant365 的客户）；
- 完全不做餐厅的通用记账人（行业痛点不集中）；
- 已经深度绑定某套 practice management 且非常满意的人（除非愿意做对比）。

### 建议样本

- 5 位独立餐厅簿记员；
- 3 位 2–5 人的小型记账公司负责人；
- 2 位正在用 Dext / Hubdoc / TaxDome 的餐厅记账人（用来听竞品抱怨）；
- 至少 2 位「客户以短信/WhatsApp 发照片」为主的人。

---

## 2. 招募渠道

| 渠道 | 怎么找 | 预期 |
|---|---|---|
| QuickBooks ProAdvisor 目录 | 按城市 + 「restaurant / food service / hospitality」筛选 | 最精准，能直接看到服务行业 |
| Xero Advisor 目录 | 按地区 + hospitality 关键词 | 海外、尤其是英澳市场 |
| LinkedIn | `"bookkeeper" AND "restaurant" AND ("QuickBooks" OR "Xero")` | 可批量筛选，但回复率低 |
| Reddit | r/Bookkeeping、r/restaurateur、r/smallbusiness | 适合提问，不适合冷发广告 |
| Facebook 群组 | 搜 "bookkeepers", "restaurant owners", "QuickBooks bookkeepers" | 需要先参与讨论再私信 |
| 本地餐饮协会/商会 | 找「推荐簿记员」名单 | 转介绍质量高 |
| 簿记教练/播客/Newsletter | 找专门服务餐厅记账人的 KOL | 一次能触达一批人 |
| 现有客户转介绍 | 问当前用户「你的会计是谁」 | 最快，但样本可能偏小 |

### 搜索字符串

- `restaurant bookkeeper "QuickBooks Online" -jobs`
- `"bookkeeper for restaurants" [city]`
- `"hospitality bookkeeping" "Xero"`
- `site:linkedin.com/in "bookkeeper" "restaurant" "QuickBooks"`
- `"restaurant bookkeeping" newsletter`
- `"bookkeeper" "Sysco" "US Foods"`（能搜到真正处理餐厅供应商账单的人）

不要购买来路不明的邮箱列表；冷邮件只发给公开可查的事务所邮箱，并遵守当地反垃圾邮件规则。

---

## 3. 访谈脚本（30 分钟，英文原文）

> 访谈用英文进行；下面是可直接照着念的脚本。中文是给团队的提示，不要念给受访者。

### 开场（2 分钟）

"Thanks for making time. I'm researching how bookkeepers collect supplier statements from restaurant clients. I'm not selling anything today — I'm trying to understand where the time actually goes. There are no right answers, and I'm happy to share what I learn with you. Do you mind if I take notes / record?"

提示：不要介绍产品，不要先说「我们做了一个工具」。

### 现状（10 分钟）

1. "Walk me through last month's close for one restaurant client. When did you start, what did you need, and who sent what?"
2. "How do clients send you supplier statements today — email, text, WhatsApp, paper, a portal?"
3. "What usually goes wrong? What happens when a statement is missing?"
4. "How many restaurant clients do you have, and roughly how many statements per month?"
5. "How much time would you say you spend chasing documents in a normal month? What about the week before a deadline?"

追问：

- "Can you show me the last reminder you sent?"（如果对方愿意）
- "Who actually has the invoice — the owner, the manager, the chef?"
- "What do you do while you wait?"
- "Have you ever written off a missing statement? What happened?"

### 工具与替代方案（5 分钟）

6. "What tools are involved in this today — QuickBooks, Xero, Dext, Hubdoc, TaxDome, something else?"
7. "What do you like about them? What do you hate?"
8. "Have you tried a client portal or an upload link? What happened?"
9. "If you could remove one step from the whole process, which one would it be?"

提示：不要问「你会不会用我们的产品」，问他们已经做过什么、花了多少钱、放弃了什么。

### 演示（8 分钟）

先说明："This is a rough prototype, not a product. I'm testing the workflow, not the design."

演示顺序：

1. **Dashboard**：给客户看「谁还没交、缺哪张、哪家有涨价」；
2. **Client upload**：模拟客户收到链接，不登录，直接拖入对账单；
3. **Document review**：展示行项目、单价变化、导出。

演示后问：

- "What would you change first?"
- "What's missing that would stop you from using this?"
- "Would this replace something you already pay for?"
- "Who would need to approve this — you, your client, both?"
- "What would make you not use it?"

提示：让受访者自己操作一遍，观察他们在哪一步犹豫；不要替他们解释。

### 付费（3 分钟）

10. "If this saved you 3–5 hours a month, what would you expect to pay — per client, or per month for the firm?"
11. "What would make the price feel too high?"
12. "Would you rather pay per client, per document, or a flat monthly fee?"

提示：不要先报价格；先让对方给区间，再问「为什么」。

### 收尾（2 分钟）

13. "Can I follow up with a small pilot using 2–3 of your clients? I'd set it up and you'd only need to review."
14. "Who else should I talk to who feels this pain?"

结束时承诺发一份访谈摘要，不推销。

---

## 4. 演示页操作脚本

打开 `index.html`，按三幕走：

### 第一幕：Dashboard（1 分钟）

"Imagine this is your Monday morning. Six restaurant clients. You can see who has sent their November statements, who is missing what, and which clients have price changes."

指出：

- 10/14 已收，4 份缺失；
- Juniper Kitchen 缺一张 US Foods；
- 2 个价格提醒；
- 点客户可以进入详情。

### 第二幕：Client upload（2 分钟）

点 "Preview client view"，或从客户详情点 "Open client upload page"。

"This is what the client sees. No login. No password. They open the link, drop a photo or PDF, and it lands with you."

点 "Use a sample statement"，等待 1.6 秒，展示：

- 进度从 2/3 变成 3/3；
- 缺失项变成已收；
- 最近上传列表出现新文件。

问："Would your clients actually use this? Which clients wouldn't?"

### 第三幕：Document review（2 分钟）

从客户详情点 "Review"，或点 "Documents"。

"This is the part Hubdoc doesn't do: it reads the line items — item, quantity, unit price — and compares them to last month. Eggs are up 10%, chicken thigh up 8%."

指出导出 QBO CSV 和「加入本月交付包」。

问："Is the line-item detail useful to you, or do you only need the total?"

### 收尾

点 "Reset" 恢复演示，方便下一位受访者。

---

## 5. 冷邮件模板

### 版本 A：直接型（首选）

**Subject:** Quick question about restaurant client statements

Hi {First name},

I'm researching how bookkeepers collect supplier statements from restaurant clients — not selling anything, just trying to understand where the time goes.

Would you be open to a 20-minute call this week? I can show you a small prototype of a no-login upload link in return.

Thanks,
{Your name}
{Firm}
{Phone / calendar link}

### 版本 B：具体痛点型

**Subject:** Chasing Sysco / US Foods statements?

Hi {First name},

Quick question: when a restaurant client forgets to send their monthly supplier statement, who chases it — you or someone on your team?

I'm talking to bookkeepers who serve restaurants about this exact step. If it's a real headache, would you trade 20 minutes for a look at a rough prototype?

{Your name}

### 跟进（3 天后，一封即可）

"Hi {First name} — just floating this back up. Happy to keep it to 15 minutes. If it's not a fit, no worries at all."

### 规则

- 第一封不要附演示、不要放长链接、不要群发式促销语；
- 一次只问一个动作：20 分钟电话；
- 对方同意后，再把演示页链接发过去；
- 记录拒绝原因，比记录同意更有用。

---

## 6. 访谈记录表

每位受访者一行，建议用表格或 Notion 数据库：

| 字段 | 说明 |
|---|---|
| 日期 / 姓名 / 事务所 | 基本信息 |
| 客户数 / 餐厅占比 | 判断 ICP |
| 当前收票渠道 | 邮件/短信/WhatsApp/门户/纸质 |
| 每月对账单数量 | 估算工作量 |
| 催收时间（小时/月） | 让受访者自己估，给区间 |
| 最大痛点 | 用原话记录 |
| 现有工具 | QBO/Xero/Dext/Hubdoc/TaxDome |
| 对现有工具的不满 | 原话 |
| 是否有客户不登录 | 是/否/未知 |
| 演示反应 | 最想要/最不想要的功能 |
| 价格反应 | 可接受区间、计价方式偏好 |
| 是否愿意试点 | 是/否/条件 |
| 下一步 | 发演示/约第二次/转介绍 |

### 记录原话，不要只记结论

例：

> "I spend the first week of every month asking six restaurant owners for the same Sysco statement. Half of them send a photo of the summary page, not the line items."

这比「客户交票不积极」有用得多。

---

## 7. 成功 / 失败标准

### 继续推进（满足任意 3 条）

- 至少 6/10 位受访者能说出最近一次催对账单的具体经历；
- 至少 3 位把「催供应商对账单」列为月度前三大时间黑洞；
- 至少 2 位正在用门户/收票工具，并抱怨「客户不登录」或「对账单行项目不支持」；
- 至少 1 位愿意用 2–3 个真实客户做 4 周试点；
- 至少 1 位愿意在试点后支付 ≥ $29/月或 ≥ $2/客户/月。

### 停止或转向（满足任意 2 条）

- 多数受访者说「客户直接发我邮箱，我不需要门户」；
- 多数受访者只看票面总额，不看行项目；
- 没人愿意试点，或试点需要采购/IT 审批；
- 受访者已经在用一套满意的 practice management，且不愿意再加工具；
- 价格预期低于 $10/月/所，无法覆盖支持成本。

---

## 8. 一周执行排期

| 天 | 动作 |
|---|---|
| Day 1 | 从 QBO/Xero 目录和 LinkedIn 找 40 个目标，整理 20 个邮箱 |
| Day 2 | 发第一波 10 封冷邮件；在 2 个社区参与讨论（不发广告） |
| Day 3 | 发第二波 10 封；准备访谈日历与记录表 |
| Day 4–5 | 完成 4–6 个访谈；每个访谈后 10 分钟内填记录表 |
| Day 6 | 根据反馈改演示（只改最常被指出的 1–2 处） |
| Day 7 | 复盘：对照成功/失败标准，决定「做 / 不做 / 换切口」 |

---

## 9. 注意事项

- **问过去，不问未来。**「你上次是怎么做的」比「你会不会用」可靠。
- **不要先解释产品。**先让对方把现状讲完，否则会得到礼貌性的夸奖。
- **不要引导价格。**先让对方给区间；如果对方反问，就说「我还在研究，想先听你的」。
- **区分老板和会计。**付款人可能是会计，使用者可能是老板/经理；两边都要问。
- **记录反对意见。**「客户不会用」「我已经有 Dext」「QBO 够用」比赞美更有价值。
- **隐私。**不要索取真实客户数据；演示用合成数据；录音前征得同意。
- **样本偏差。**Reddit/LinkedIn 上活跃的人不代表全部；至少找 2 位不在社区里的人。

---

## 10. 桌面调研摘要与来源

### 关键数字

- 355 家专业服务公司调查：平均每周近 **20 小时**用于收文件、催客户、解释请求（Progress, State of Client Engagement 2026）。
- 50–100 客户的记账事务所：每周约 **3–6 小时**催资料；**60%** 的文件要第二、三次提醒才到；**15%** 的客户只接电话。
- 一位 CPA 的一周记录：19 个客户，**43 封邮件、18 条短信、7 个电话**。
- 客户门户的常见失败：客户不登录、忘密码；密码less 链接转化更好。
- 工具缺口：Dext 官方说明行项目提取**不支持 supplier statements**；Hubdoc 只读票面总额，不做行项目。

### 价格锚

- ReceiptChase：$29/月 20 客户，$79/月 60 客户，$169/月不限；
- Content Snare：$35+/月，按活跃请求数；
- Dext：个人 $24–48/月；firm 按客户约 £2.5–13/月；
- TaxDome：$1,500/年起，含 150 活跃客户；
- MarginEdge / Restaurant365：每店每月 $350+，服务中大型餐厅。

### 来源

- [Firms are bleeding $84K a year to chasing paperwork](https://dynamicbusiness.com/topics/news/firms-are-bleeding-84k-a-year-to-chasing-paperwork.html)
- [Automate Client Document Chasing](https://cms.brbai.co.uk/automate-client-document-chasing/)
- [The hidden cost of chasing clients for documents](https://zendoc.ai/articles/hidden-cost-of-chasing-clients-for-documents/)
- [NudgeDocs — client portal quotes](https://nudgedocs.com/)
- [ReceiptChase pricing](https://receiptchase.com/)
- [Content Snare pricing analysis](https://www.clientbrief.net/reviews/content-snare)
- [Dext line item extraction: statements not supported](https://help.dext.com/en/articles/377044-how-to-use-line-item-extraction-in-dext)
- [Hubdoc line-item limitation](https://www.gotofu.com/blog/best-ocr-bookkeeping-software)
- [TaxDome pricing](https://taxdome.com/pricing)
- [90% of clients never log into your portal](https://www.blueleaf.com/blog/90-of-your-clients-never-log-into-your-portal/)
- [Infile: QuickBooks client portal limits](https://www.infile.app/blog/quickbooks-client-portal-what-it-does-and-doesnt)
