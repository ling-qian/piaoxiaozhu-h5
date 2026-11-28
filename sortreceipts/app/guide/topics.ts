/**
 * 主题集群：主指南下面的三篇子文。
 *
 * 为什么拆开写：一篇长文回答不了「餐饮小票怎么归集」这种具体问题。
 * AI 检索时先匹配问题，再决定引用哪一段；一篇只讲一件事的文章，
 * 比一篇什么都说一点的更容易被整段引用。
 *
 * 三篇各自有独立 URL，互相当内链，也都能回到主指南。
 */

import type { DocLocale, DocSection } from "./content";

export interface DocTopic {
  slug: string;
  title: Record<DocLocale, string>;
  summary: Record<DocLocale, string>;
  sections: Record<DocLocale, DocSection[]>;
  faq: Array<{ q: Record<DocLocale, string>; a: Record<DocLocale, string> }>;
}

export const TOPICS: DocTopic[] = [
  {
    slug: "restaurant-receipts",
    title: {
      en: "How a small restaurant organizes supplier invoices and counter receipts",
      zh: "小餐饮店的票据怎么归集：从送货单到月末的数",
    },
    summary: {
      en: "Restaurant paper comes from three places: supplier invoices, delivery slips and counter receipts. File each one under its cost category at capture time, and month-end becomes a review instead of a retyping job.",
      zh: "小餐饮店的纸来自三个地方：供应商发票、送货单和柜台小票。拍的那一刻就归到成本分类，月底就只剩复核，不用重敲。",
    },
    sections: {
      en: [
        {
          title: "Why restaurant paper goes missing",
          lead: "An invoice arrives with the delivery, gets signed, and then slides under the till.",
          paragraphs: [
            "A supplier invoice is not a document anyone chooses to keep — it comes folded inside a delivery, and the driver wants a signature, not a filing system. The paper lands on a shelf, and the thermal receipt from the counter joins it.",
            "The second reason is volume. A busy kitchen takes several deliveries a day, and a routine that means sitting down at a desk afterwards gets skipped. The routine that survives happens at the door, in the time it takes to check the crates.",
          ],
        },
        {
          title: "The routine: shoot, check, move on",
          lead: "Photograph the invoice before the driver leaves, and check the amount while the delivery is still in front of you.",
          bullets: [
            "Shoot the invoice, not the delivery slip. The slip proves what arrived; the invoice proves what you owe.",
            "Check the total, the invoice date and the tax line in the same minute.",
            "File it under Food & ingredients, or Office supplies when the delivery is packaging and cleaning stock.",
            "Do nothing else. Adding up is the report's job.",
          ],
          paragraphs: [
            "The check is the part people skip. An invoice photographed but never checked is one you will open again at month end, and by then the driver has been and gone.",
          ],
        },
        {
          title: "File by cost type, not by vendor",
          lead: "One category per supplier is the mistake that makes a report unreadable.",
          paragraphs: [
            "A produce wholesaler, a butcher, a dairy and a drinks supplier all go to Food & ingredients. Packaging, foil and cleaning chemicals go to Office supplies. The delivery app's weekly payout goes to Platform fees. The category describes what the money bought, not who took it.",
            "The template has eight lines and no room for a ninth per supplier. When a purchase fits none of them, file it under Other and write what it was in the note.",
          ],
        },
        {
          title: "What the monthly report gives you back",
          lead: "Food cost as a share of revenue, and whether that share moved.",
          paragraphs: [
            "A single invoice tells you nothing. The monthly total tells you whether food cost is drifting, which is the number a restaurant actually runs on. The same screen shows revenue, so the share is visible without a calculator.",
            "Enter revenue on the sales page; the report subtracts recorded costs and shows gross margin. On Pro and Business the month exports as a pack: summary, CSV and a list of anomalies.",
          ],
        },
      ],
      zh: [
        {
          title: "餐饮店的纸为什么会丢",
          lead: "发票跟着送货一起来，签个字，然后就滑到收银台底下了。",
          paragraphs: [
            "供应商发票不是有人专门去收藏的单据。它折在货里一起送到，司机要的是签字，不是归档系统。纸落在货架边上，柜台打出来的小票又叠上去。",
            "第二个原因是数量。忙起来的厨房一天收好几趟货，任何需要「事后坐下来录一下」的流程都会被跳过。能活下来的流程发生在门口，趁点货那几分钟就做完。",
          ],
        },
        {
          title: "流程：拍、核对、继续做事",
          lead: "趁司机还没走拍下发票，货还在眼前时核对金额。",
          bullets: [
            "拍发票，不拍送货单。送货单证明收到了什么，发票才证明要付多少钱。",
            "同一分钟里核对合计、开票日期和税额那一行。",
            "归到「食材」；如果这趟送的是包装和清洁用品，归到「办公用品」。",
            "其余什么都不用做。加总是报表的事。",
          ],
          paragraphs: [
            "核对这一步最常被跳过。拍了但没核对的发票，月底一定会被重新打开一次，而到那时送货的人早走了。",
          ],
        },
        {
          title: "按成本类型归，不按商家归",
          lead: "一家供应商给一个分类，是让报表读不下去的那种错。",
          paragraphs: [
            "蔬菜批发、肉档、乳品和酒水，全都进「食材」。包装、锡纸和清洁剂进「办公用品」。外卖平台每周结的账进「平台服务费」。分类说的是钱买了什么，不是谁收走的。",
            "模板只有八栏，没有给每家供应商单开一栏的位置。确实放不进去的支出，归到「其他」，在备注里写清楚是什么。",
          ],
        },
        {
          title: "月度报表还给你什么",
          lead: "食材成本占营业额的比例，以及这个比例有没有变。",
          paragraphs: [
            "单张发票什么也说明不了。一个月的合计才能回答「食材是不是在往上飘」，这才是餐饮店真正靠它经营的那个数。同一屏里有营业额，占比不用按计算器就能看见。",
            "在营业额页按天记收入，报表减去已记录的支出，给出毛利。专业版和商业版还能把整月导出成交付包：汇总、CSV 和异常清单。",
          ],
        },
      ],
    },
    faq: [
      {
        q: { en: "Should I photograph every delivery note?", zh: "每张送货单都要拍吗？" },
        a: {
          en: "Photograph the invoice. The delivery slip can stay with the paper copy; what the books need is the invoice total, date and tax.",
          zh: "拍发票。送货单可以留在纸质档案里；账上要的是发票的合计、日期和税额。",
        },
      },
      {
        q: { en: "What if the supplier never gave me an invoice?", zh: "供应商一直没给发票怎么办？" },
        a: {
          en: "Ask for a copy by email. If it never arrives, record the payment from the bank statement and describe it in the note; an expense with a note is better than a gap at month end.",
          zh: "请对方邮件补一份。真拿不到，就按银行流水记一条，并在备注里写明；有备注的支出，比月底的一个缺口强。",
        },
      },
      {
        q: { en: "Do I need a separate project for each supplier?", zh: "每个供应商要单建项目吗？" },
        a: {
          en: "No. Projects are for the shops you run, not for the vendors you buy from. Every supplier's invoice goes into the same shop's project.",
          zh: "不需要。项目对应你经营的门店，不对应供货的商家。所有供应商的发票都进同一家店的项目。",
        },
      },
    ],
  },
  {
    slug: "travel-expenses",
    title: {
      en: "The occasional business trip: what to keep and how to file it",
      zh: "偶尔出差和外出采购：留哪几张、怎么归",
    },
    summary: {
      en: "A small restaurant travels rarely, so travel gets no dedicated category. File transport, lodging and meals under Other, describe the trip in the note, and the month becomes readable instead of twenty loose slips.",
      zh: "小餐饮店一年出不了几次差，所以模板不给差旅单开分类。交通、住宿和餐饮都归「其他」，在备注里写明这一趟，月报就不会被二十张散纸打散。",
    },
    sections: {
      en: [
        {
          title: "The six receipt types a trip produces",
          lead: "Transport and lodging carry most of the money; the category is the same for all six.",
          table: {
            head: ["What you paid for", "Category", "What to check on the receipt"],
            rows: [
              ["Train, flight, bus, taxi, ride-hailing", "Other", "Date matches the travel day, not the booking day"],
              ["Hotel or short-term rental", "Other", "Total including city tax, not just the room rate"],
              ["Meals during the trip", "Other", "Write who the meal was with in the note"],
              ["Fuel and tolls", "Other", "Only if the vehicle is used for the business"],
              ["Parking and airport fees", "Other", "Keep the stub, not only the card statement"],
              ["Anything bought for the shop on the way", "Food & ingredients or Office supplies", "File it under what was bought, not under the trip"],
            ],
          },
          paragraphs: [
            "Travel has no line of its own in the eight-category template. A restaurant that travels twice a year does not need a category that sits at zero for eleven months; Other plus a note is enough, and the note stays searchable at month end.",
          ],
        },
        {
          title: "File the whole trip into one project",
          lead: "A project is a store or a line of business, so a trip belongs to whichever one it was for.",
          paragraphs: [
            "A trip does not need its own project. Create one project per line of business, and file the trip's receipts into that project as they happen. The monthly report then shows what the business spent, travel included.",
            "The exception is a business that runs two separate books: two stores, two projects, and the trip goes into the store it was for.",
          ],
        },
        {
          title: "The three mistakes that cost the most",
          lead: "Missing receipts, wrong dates, and expenses that cross a month boundary.",
          bullets: [
            "Waiting until the trip ends: half the slips are gone by then, and the ones left are unreadable.",
            "Booking date instead of travel date: a flight booked on the 3rd and flown on the 9th belongs in the month it was flown.",
            "Crossing month end: a trip that runs from the 28th to the 2nd has receipts in two reports. That is correct, and no manual moving is needed.",
          ],
          paragraphs: [
            "The first one is a habit problem and the third one is not a problem at all — it is how monthly reporting is supposed to work. Only the second is a data problem, and it is fixed by checking the date field at capture time.",
          ],
        },
        {
          title: "What to hand to an accountant afterwards",
          lead: "A monthly CSV with the trip's records grouped by category, not a shoebox.",
          paragraphs: [
            "The export carries vendor, amount, date, tax and category for every record, which is exactly the set an accountant reconciles against bank statements. Receipts themselves stay in the app as signed links, so the paper does not have to survive the trip.",
          ],
        },
      ],
      zh: [
        {
          title: "一趟出差会产生六类票据",
          lead: "钱主要在交通和住宿上，六类票据归到同一个分类。",
          table: {
            head: ["花在哪", "分类", "票据上要核对什么"],
            rows: [
              ["火车、机票、大巴、出租、网约车", "其他", "日期是出行日，不是购票日"],
              ["酒店或短租", "其他", "合计含城市附加费，不只是房费"],
              ["出差期间的餐饮", "其他", "备注里写清和谁吃的"],
              ["加油与过路费", "其他", "车用于业务才计入"],
              ["停车费与机场费", "其他", "留凭条，不能只靠卡账单"],
              ["顺路给店里买的东西", "食材或办公用品", "按买的东西归，不按行程归"],
            ],
          },
          paragraphs: [
            "八类模板里没有差旅这一栏。一年出两次差的店，不需要一个十一个月都显示为零的分类；归「其他」加一句备注就够了，备注在月底还查得到。",
          ],
        },
        {
          title: "整趟行程归到一个项目",
          lead: "项目对应门店或业务线，行程归到它为谁而去的那个项目。",
          paragraphs: [
            "行程不需要单独建项目。按业务线建一个项目，行程里产生的票据随手归进那个项目，月报显示的就是这条业务线花了多少，含差旅。",
            "例外是账目本来就分开的生意：两家店两个项目，行程归到它服务的那家店。",
          ],
        },
        {
          title: "代价最大的三个错误",
          lead: "票据丢失、日期填错、跨月的支出。",
          bullets: [
            "等行程结束再补：到那时一半的票据已经没了，剩下的也看不清。",
            "用购票日代替出行日：3 号买的票、9 号飞的，应该记在 9 号那个月。",
            "跨月：28 号到 2 号的行程，票据会分在两个月的报表里。这是对的，不需要手工搬。",
          ],
          paragraphs: [
            "第一条是习惯问题，第三条根本不是问题——月度报表本来就是这么工作的。只有第二条是数据问题，在拍的时候核对日期字段就能解决。",
          ],
        },
        {
          title: "事后交给会计的是什么",
          lead: "一份按分类归好的月度 CSV，不是一个鞋盒。",
          paragraphs: [
            "导出文件带着每条记录的商户、金额、日期、税额和分类，正好是会计拿去对银行流水的那几列。票据本身留在应用里，靠签名地址查看，纸不用熬过整趟行程。",
          ],
        },
      ],
    },
    faq: [
      {
        q: {
          en: "Can I photograph a receipt after I get home?",
          zh: "回家以后再拍票据行不行？",
        },
        a: {
          en: "It works, but expect more corrections. Thermal paper fades, creases form in a bag, and the date on the receipt is easier to read than the date you remember.",
          zh: "可以，但要接受更多修正。热敏纸会褪色，包里的折痕会加深，票据上印的日期比记忆里的日期可靠。",
        },
      },
      {
        q: { en: "Do fuel receipts count as a business expense?", zh: "加油票算不算业务支出？" },
        a: {
          en: "Only the fuel used for business travel. The app records what you enter; whether a specific litre is deductible is the accountant's call, not the app's.",
          zh: "只有业务出行烧掉的那部分算。应用记录你录入的东西；某一箱油能不能抵扣是会计的判断，不是应用的。",
        },
      },
      {
        q: { en: "Should a trip be its own project?", zh: "行程需要单独建项目吗？" },
        a: {
          en: "Usually not. Projects are for stores or lines of business, so file the trip into the business it was for. A separate project per trip fragments the monthly report into many one-week reports.",
          zh: "通常不需要。项目对应门店或业务线，行程归到它服务的那条业务线。每趟行程单独建项目，月报会被切成一堆一周份的报表。",
        },
      },
    ],
  },
  {
    slug: "month-end-close",
    title: {
      en: "Month-end close in 30 minutes",
      zh: "月末结账三十分钟做完",
    },
    summary: {
      en: "Month-end is four steps: fill the gaps, check the four fields, read the category split and gross margin, then export. Done in that order, it takes about half an hour for a small restaurant with a few hundred receipts.",
      zh: "月末只有四步：补缺口、核对四个字段、看分类占比和毛利、导出。按这个顺序做，几百张票的小店大约半小时能收尾。",
    },
    sections: {
      en: [
        {
          title: "Step 1: fill the gaps",
          lead: "Compare the month's bank statement against the records and look for spending that has no record.",
          paragraphs: [
            "Bank statements are the outside check. A payment to a supplier with no matching record is either a receipt you forgot to photograph or a transfer that is not an expense. Both need a decision, and both are easier to decide now than next quarter.",
          ],
        },
        {
          title: "Step 2: check the four fields",
          lead: "Vendor, amount, date, tax. Anything the scan guessed wrong gets corrected here, once.",
          paragraphs: [
            "The app marks a field as manually corrected when you change it, so the next person reading the report can see which records were touched. That marker is more useful than a perfectly clean report that hides its corrections.",
          ],
        },
        {
          title: "Step 3: read the category split",
          lead: "Look for one category that grew faster than the others. That is the whole point of the month-end read.",
          paragraphs: [
            "Rent and utilities should be flat. Food cost, platform fees and payroll are the ones that move. A category that jumped is where a question gets asked — not a punishment, a question. Cross-check it against revenue: a cost that grew while revenue stayed flat is the one eating the margin.",
          ],
        },
        {
          title: "Step 4: export",
          lead: "CSV out, then hand it over. The report is for you; the export is for whoever keeps the books.",
          paragraphs: [
            "The month-end pack puts the summary, the CSV and the anomaly list behind one read-only link your accountant can open without an account. The free plan covers 5 receipts a month and basic reports, which is enough to test whether the scan handles your particular receipts before paying for a month of them.",
          ],
        },
      ],
      zh: [
        {
          title: "第一步：补缺口",
          lead: "拿当月银行流水对着记录看，找出「花了钱但没有记录」的那些。",
          paragraphs: [
            "银行流水是外部校验。一笔付给供应商的钱如果找不到对应记录，要么是漏拍了一张票，要么是一笔本来就不算支出的转账。两种都要当场判断，而现在判断比下个季度再判断容易得多。",
          ],
        },
        {
          title: "第二步：核对四个字段",
          lead: "商户、金额、日期、税额。识别猜错的地方在这里改一次，只改一次。",
          paragraphs: [
            "改动过的字段会被标成人工修正，后来看报表的人能知道哪些记录动过。这个标记比一份「看起来完美、却看不出改过哪里」的报表有用。",
          ],
        },
        {
          title: "第三步：看分类占比",
          lead: "找那个涨得比其他分类快的分类。这就是月末复盘的全部目的。",
          paragraphs: [
            "房租和水电通常是一条平线。食材、平台服务费和工资才是会动的。某个分类突然跳起来，那里就有一个问题要被问出来——是提问，不是追责。再拿它和营业额对一下：营业额没动、成本涨了的那一类，就是吃掉毛利的那个。",
          ],
        },
        {
          title: "第四步：导出",
          lead: "导成 CSV，然后交出去。报表是给自己看的，导出是给管账的人。",
          paragraphs: [
            "月度交付包把汇总、CSV 和异常清单放在一个只读链接后面，会计不用注册账号就能打开。免费版每月 5 张票加基础报表，够在付钱之前先确认识别能不能读你手上的票。",
          ],
        },
      ],
    },
    faq: [
      {
        q: { en: "How long does month-end actually take?", zh: "月末结账实际要多久？" },
        a: {
          en: "For a business that photographs receipts on the day, about 30 minutes: half of it checking bank-statement gaps, half reading the report. For a business that saved everything up, it is the backlog that sets the time, not the tool.",
          zh: "当天就拍照的店，大约半小时：一半时间对流水缺口，一半时间读报表。攒了一个月的店，决定耗时的是积压量，不是工具。",
        },
      },
      {
        q: { en: "Does the free plan include CSV export?", zh: "免费版能导出 CSV 吗？" },
        a: {
          en: "No. Export is on the Pro and Business plans. The free plan covers 5 receipts a month, 1 project and basic reports.",
          zh: "不能。导出在专业版和商业版。免费版每月 5 张票、1 个项目、基础报表。",
        },
      },
      {
        q: { en: "Can I re-open a closed month?", zh: "结完的月份还能改吗？" },
        a: {
          en: "Yes. Records stay editable, and the report recalculates. A month is a view, not a locked snapshot.",
          zh: "能改。记录一直可编辑，报表会跟着重算。月份是一个视图，不是锁死的快照。",
        },
      },
    ],
  },
  {
    slug: "receipt-apps-compared",
    title: {
      en: "Receipt and bookkeeping apps for a restaurant, compared (2026)",
      zh: "餐饮店该用哪个票据与记账工具：2026 年横向对比",
    },
    summary: {
      en: "There are three different jobs here, and each has its own price band: turning paper into data costs $5–29 a month, turning a month into a pack your accountant accepts costs about $14, and turning invoice lines into food-cost control costs $350 and up. Pick by the job you actually need done.",
      zh: "这里其实是三件不同的事，各有各的价格带：把纸变成数据，每月 $5–29；把一个月变成会计能直接收下的交付包，大约每月 $14；把发票明细变成食材成本管控，每店每月 $350 起。先确认自己要的是哪一件。",
    },
    sections: {
      en: [
        {
          title: "The short answer",
          lead: "Most independent restaurants need the middle job, and most receipt apps only sell the first one.",
          paragraphs: [
            "A receipt scanner answers one question: what is on this piece of paper? It reads the vendor, amount, date and tax, and hands back rows. That is genuinely useful, and it is also the part every tool in this comparison already does.",
            "The question a restaurant actually asks at month end is different: is this month's paper complete, is anything duplicated, where did food cost move, and can the accountant use this without another login? Answering that needs categories, an exceptions check and a handoff format — not a better scan.",
          ],
        },
        {
          title: "What each app is selling",
          lead: "The table below is the whole comparison; the rest of this page explains how to read it.",
          paragraphs: [
            "Prices are the public monthly list prices checked in November 2026, before tax. Features marked as not listed on the vendor's public pages may still exist inside the product.",
          ],
          table: {
            head: ["App", "Job it does", "Price", "Restaurant categories", "Handoff to an accountant"],
            rows: [
              ["SortReceipts", "Paper to month-end pack for one store", "$0 / $3.99 / $13.99", "8 fixed cost lines", "Read-only link, no account; CSV"],
              ["Shoeboxed", "Paper and email to digitised records", "$29–89", "Generic, no restaurant set", "CSV and QuickBooks export"],
              ["Expensify", "Employee expenses, approvals, reimbursements", "Free–$5 per user", "Generic policy categories", "QuickBooks Online, Xero"],
              ["Wave", "Receipts inside a small-business ledger", "$19 for the receipt-scanning tier", "Generic", "It is the ledger itself"],
              ["MarginEdge", "Invoice lines to food-cost control", "$350 per store", "Restaurant-specific", "Reports inside its own system"],
              ["Ottimate (Plate IQ)", "Invoice lines to cost and price checking", "Quote-based", "Restaurant-specific", "Multiple accounting systems"],
            ],
          },
        },
        {
          title: "Where the cheap end stops",
          lead: "Under $30 a month you get the rows, not the month.",
          paragraphs: [
            "Shoeboxed is a digitising service: post or forward paper, get structured records and an export your bookkeeper can import. If your only problem is a shoebox, that solves it. What it does not do is decide that a produce wholesaler belongs under Food & ingredients and the delivery app's commission under Platform fees.",
            "Expensify is built for a company with employees who spend money: submit, approve, reimburse. A restaurant owner with a folder of supplier invoices is not that workflow, and paying per user buys approval chains you will not use.",
            "Wave bundles receipt capture into a ledger. That is the right shape if you intend to keep the books yourself, and the wrong shape if an accountant already does.",
          ],
        },
        {
          title: "Where the expensive end starts",
          lead: "$350 a month buys invoice-line cost control, which only pays back at volume.",
          paragraphs: [
            "MarginEdge and Ottimate read invoices line by line, track what each item costs over time and flag a price that moved. For a multi-unit group watching a few hundred SKUs, a two-percent drift on produce is real money, and the fee is easy to justify.",
            "For a single kitchen, that same feature set is mostly unused. The break-even is not the subscription, it is the hours someone has to spend reviewing item-level data to act on it.",
          ],
        },
        {
          title: "How to choose in one pass",
          lead: "Answer three questions in order and the list collapses to one or two names.",
          bullets: [
            "Who keeps the books? If it is an accountant or a bookkeeper, the handoff format decides the tool, not the scanner.",
            "How many receipts a month? Under 50, a free or cheap tier is enough; over 200, per-receipt pricing stops mattering and per-store pricing starts.",
            "Do you need item-level cost history? Only a yes here puts you in the $350 band. A no means you are buying a report, not a cost-control system.",
          ],
          paragraphs: [
            "A fourth question is worth asking quietly: how long does the tool take to set up? Anything that needs a chart of accounts mapped before the first receipt is a project, not a purchase.",
          ],
        },
        {
          title: "What to verify before paying",
          lead: "Four checks that separate a demo from something you will still use in month three.",
          bullets: [
            "Scan your own worst receipt — a faint thermal slip or a two-page supplier invoice — not the sample in the marketing screenshot.",
            "Check whether the tax line is extracted as its own field, or only baked into the total.",
            "Ask what the export contains and whether duplicates are caught by invoice number or only by amount.",
            "Confirm you can get your records out, and cancel, without emailing support.",
          ],
        },
      ],
      zh: [
        {
          title: "先说结论",
          lead: "多数独立餐饮店要的是中间那件事，而多数票据工具只卖第一件。",
          paragraphs: [
            "票据扫描回答的是一个问题：这张纸上写了什么。它读出商户、金额、日期和税额，还你一堆行。这确实有用，也是这份对比里每一家都已经做到的部分。",
            "餐饮店月底真正要问的是另一个问题：这个月的票齐不齐，有没有重复，食材成本往哪边动了，会计能不能不再注册一个账号就用上。回答这个需要分类、异常检查和交付格式，不是更准的识别。",
          ],
        },
        {
          title: "各家到底在卖什么",
          lead: "下面这张表就是全部对比，剩下的篇幅讲怎么读它。",
          paragraphs: [
            "价格取各家公开页面的月费标价，核对时间为 2026 年 11 月，未含税。标为「公开页面未见」的能力，产品内部可能仍然存在。",
          ],
          table: {
            head: ["产品", "解决的事", "价格", "餐饮分类", "交给会计的方式"],
            rows: [
              ["SortReceipts", "单店从票据到月度交付包", "$0 / $3.99 / $13.99", "固定八类", "只读链接免注册；CSV"],
              ["Shoeboxed", "纸质与邮件转成数字化记录", "$29–89", "通用，无餐饮模板", "CSV 与 QuickBooks 导出"],
              ["Expensify", "员工报销、审批与打款", "免费–$5/人", "通用报销科目", "QuickBooks Online、Xero"],
              ["Wave", "票据录入在小型账本里", "含票据的档位 $19", "通用", "它本身就是账本"],
              ["MarginEdge", "发票明细到食材成本管控", "$350/店", "餐饮专用", "报表在它自己的系统里"],
              ["Ottimate（原 Plate IQ）", "发票明细到成本与比价", "按报价", "餐饮专用", "对接多套会计系统"],
            ],
          },
        },
        {
          title: "便宜的那一档停在哪",
          lead: "每月三十美元以下，买到的是「行」，不是「一个月」。",
          paragraphs: [
            "Shoeboxed 做的是数字化服务：把纸寄过去或转发邮件，拿回结构化记录和一份簿记能导入的导出。如果你的问题只是「一盒纸」，它解决了。它不做的是判断蔬菜批发该进「食材」、外卖平台抽成该进「平台服务费」。",
            "Expensify 是为「有员工花钱的公司」设计的：提交、审批、打款。餐饮老板手里一叠供应商发票不是这个流程，按人头付费买到的是你用不上的审批链。",
            "Wave 把票据识别放进账本里。如果你打算自己记账，这是对的形状；如果账已经在会计手上，它就是错的形状。",
          ],
        },
        {
          title: "贵的那一档从哪开始",
          lead: "每月 $350 买的是发票明细级成本管控，只有上量才回本。",
          paragraphs: [
            "MarginEdge 和 Ottimate 会逐行读发票，跟踪每个单品的历史价格，标出涨幅异常的那一行。对看着几百个 SKU 的连锁集团，蔬菜涨两个点就是真金白银，这笔月费很好解释。",
            "对单店厨房，同一套能力大部分用不上。回本点不在订阅费，而在有没有人愿意花时间去读明细并据此改采购。",
          ],
        },
        {
          title: "三步选出唯一答案",
          lead: "按顺序回答三个问题，名单会自己缩到一两个。",
          bullets: [
            "账在谁手上？在会计或簿记手上，决定工具的是交付格式，不是识别。",
            "一个月多少张票？五十张以下，免费或低价档就够；两百张以上，按张计价不再重要，按店计价开始重要。",
            "需不需要单品级价格历史？只有这一项答「需要」，才该进 $350 那一档。答「不需要」，你买的是报表，不是成本管控系统。",
          ],
          paragraphs: [
            "还有第四个问题值得悄悄问一句：上手要多久？任何在拍第一张票之前就得先映射会计科目的工具，是一个项目，不是一次采购。",
          ],
        },
        {
          title: "付钱之前先验四件事",
          lead: "这四项区分「演示好看」和「第三个月还在用」。",
          bullets: [
            "拿自己手上最难的那张票去试——快看不清的热敏小票，或者两页的供应商发票——不要用宣传图里的样票。",
            "看税额是不是独立字段，还是只混在合计里。",
            "问清导出包含哪些列，重复是靠发票号查还是只靠金额查。",
            "确认记录能导出、订阅能取消，而且不用发邮件求客服。",
          ],
        },
      ],
    },
    faq: [
      {
        q: {
          en: "Is there a free way to do this?",
          zh: "有没有免费的办法？",
        },
        a: {
          en: "Yes, up to a point. A spreadsheet plus a phone camera costs nothing and works for a few dozen receipts a month, as long as you accept the retyping. SortReceipts' free plan covers 5 receipts a month and one project, which is enough to test whether the scan reads your paper before paying.",
          zh: "有，但有上限。表格加手机相机不花钱，一个月几十张票也能撑住，代价是继续手敲。SortReceipts 免费版每月 5 张、1 个项目，够在付钱前先确认识别读不读得懂你的票。",
        },
      },
      {
        q: {
          en: "Which of these works with QuickBooks?",
          zh: "哪几个能对接 QuickBooks？",
        },
        a: {
          en: "Shoeboxed, Expensify, MarginEdge and Ottimate all list QuickBooks or QuickBooks Online among their integrations. SortReceipts does not connect to QuickBooks directly; it exports a CSV your bookkeeper imports. For a single store with a bookkeeper, that is usually enough; for a firm managing many clients, a direct connection saves more.",
          zh: "Shoeboxed、Expensify、MarginEdge 和 Ottimate 都在公开页面列出了 QuickBooks 或 QuickBooks Online 对接。SortReceipts 不直连 QuickBooks，导出 CSV 由簿记导入。单店配一个簿记，通常够用；代账公司管很多客户时，直连省得更多。",
        },
      },
      {
        q: {
          en: "Do I need accounting software as well?",
          zh: "还需要另外买会计软件吗？",
        },
        a: {
          en: "If someone else keeps your books, no — they already have the software, and what they need from you is a clean month. If you file your own books, you still need a ledger; these tools produce records, not a tax return.",
          zh: "如果账由别人记，不需要——软件他们有，需要你给的是一个干净的月份。如果账自己记，仍然需要一套账本；这些工具产出的是记录，不是报税表。",
        },
      },
      {
        q: {
          en: "Why not just use a spreadsheet?",
          zh: "为什么不能就用表格？",
        },
        a: {
          en: "A spreadsheet is fine until the entering stops. The failure is not the sheet, it is the Tuesday when nobody types in the delivery invoice. A tool that removes the typing is worth paying for only if the photographing actually happens at the door.",
          zh: "表格本身没问题，问题出在「录入停了」。失败的不是那张表，而是某个周二没人把送货发票敲进去。只有拍照这件事真的发生在收货门口，省掉录入的工具才值得付钱。",
        },
      },
    ],
  },
  {
    slug: "qbo-template",
    title: {
      en: "Free QuickBooks CSV template for restaurant receipts",
      zh: "餐厅票据的 QuickBooks CSV 模板（免费下载）",
    },
    summary: {
      en: "Two downloadable CSV templates — three columns for QuickBooks Online's bank import, six columns for QuickBooks Desktop and Xero — plus the eight restaurant cost categories and the five errors that make an import fail.",
      zh: "两个可直接下载的 CSV 模板：三列版给 QuickBooks Online 的银行流水导入，六列版给桌面版 QuickBooks 与 Xero；另附八类餐饮成本对照表和五种最常见的导入失败原因。",
    },
    sections: {
      en: [
        {
          title: "Download the template",
          lead: "Delete the three sample rows, paste your month, import. No sign-up.",
          paragraphs: [
            "Both files are UTF-8 with BOM and use CRLF line endings — what QuickBooks and Excel expect. Opening and re-saving them in Excel can change the encoding; if an import rejects the file, download it again instead of re-saving.",
            "The three-column version is the one QuickBooks Online accepts for a bank-statement style import. The six-column version adds Vendor, Class and Account for QuickBooks Desktop and Xero; both still need those columns mapped once in their own import screen.",
          ],
          links: [
            { label: "3-column CSV", href: "/tools/qbo-template.csv", note: "for QBO bank import" },
            { label: "6-column CSV", href: "/tools/qbo-template.csv?format=full", note: "for Desktop and Xero" },
          ],
        },
        {
          title: "What the three columns must contain",
          lead: "Date, description, amount — and each one has a specific way of breaking the import.",
          table: {
            head: ["Column", "What to put", "What breaks the import"],
            rows: [
              ["Date", "YYYY-MM-DD, the invoice date — not the day you paid", "An empty or invalid date rejects the whole file"],
              ["Description", "Vendor, then cost category, then invoice number", "Amounts or dates inside the text; long text is truncated"],
              ["Amount", "Numbers only, two decimals; expenses are negative", "Currency symbols, thousands separators, or expenses typed as positive"],
            ],
          },
          paragraphs: [
            "Rows are read in date order. The negative sign is not a style preference: QuickBooks reads it to decide whether money left the account or came in, and a flipped sign turns a purchase into revenue.",
          ],
        },
        {
          title: "The eight restaurant cost categories",
          lead: "One line per category, worded the way a bookkeeper files them.",
          table: {
            head: ["Category", "What goes there", "Typical documents"],
            rows: [
              ["Food & ingredients", "Produce, meat, dairy, dry goods, drinks", "Wholesaler invoices, butcher, dairy, beverage distributor"],
              ["Payroll", "Wages, contractors, agency staff", "Payroll reports, contractor invoices"],
              ["Rent", "Rent, lease, storage", "Landlord invoice, lease statement"],
              ["Utilities", "Electricity, water, gas, internet, phone", "Utility bills, telecom invoices"],
              ["Platform fees", "Delivery commissions, card processing", "DoorDash, Uber Eats, Stripe statements"],
              ["Advertising", "Ads, flyers, social media boosts", "Ad platform invoices, printer receipts"],
              ["Office supplies", "Packaging, printing, cleaning stock", "Packaging supplier, stationery"],
              ["Other", "Anything that fits none of the above — say what it was in the note", "One-off purchases"],
            ],
          },
          paragraphs: [
            "The template does not require these eight lines. They are here because a restaurant's month is only readable if the same kind of purchase lands in the same line every month; a category per supplier produces a report nobody can compare to last month.",
          ],
        },
        {
          title: "Write descriptions the way a bookkeeper reads them",
          lead: "Vendor first, category second, invoice number last.",
          paragraphs: [
            "A bookkeeper scanning a bank statement recognises the vendor first, then checks the category, then matches the invoice number. The order matters for the same reason phone numbers are grouped: the eye lands on the first block.",
            "Keep it under 100 characters. Long descriptions get truncated, and a cut-off vendor name is worse than a short one — the match fails and someone fixes the row by hand.",
          ],
        },
        {
          title: "Five import failures and their fixes",
          lead: "Most rejected imports are one of these five, and none of them is a QuickBooks bug.",
          table: {
            head: ["What you see", "Cause", "Fix"],
            rows: [
              ["Expenses show as income", "Amount typed positive", "Make every expense negative; income stays positive"],
              ["The whole file is rejected", "A row with an empty or invalid date", "Fill the date or delete the row — the file, not the row, is rejected"],
              ["Amounts land as text", "Currency symbol, space or a thousands comma", "Plain numbers with two decimals, e.g. -428.50"],
              ["Accented characters are garbled", "UTF-8 BOM lost after re-saving", "Download the template again; do not re-save through Excel"],
              ["Dates shift a day, or show as #####", "Excel reinterpreted the date, or the column is too narrow", "Format the date column as text before pasting"],
            ],
          },
        },
        {
          title: "Where this template comes from",
          lead: "It is the same file SortReceipts exports from a month of photographs.",
          paragraphs: [
            "The app reads vendor, date, amount and tax from a photo, files each record under one of the eight categories, and exports this CSV next to a read-only link your accountant can open without an account. The free plan covers 5 receipts a month; export is on the paid plans.",
            "If you already keep a spreadsheet, use the template above as it is — nothing on this page requires the app.",
          ],
          links: [
            {
              label: "Try it with one receipt",
              href: "/auth/register",
              note: "free, no card",
            },
          ],
        },
      ],
      zh: [
        {
          title: "下载模板",
          lead: "删掉三行示例，贴上你一个月的账，导入。不需要注册。",
          paragraphs: [
            "两个文件都是 UTF-8 带 BOM、CRLF 换行，这是 QuickBooks 和 Excel 都认的格式。用 Excel 打开再另存会改掉编码；如果导入被拒，重新下载一次，不要另存。",
            "三列版是 QuickBooks Online 银行流水导入用的。六列版多出 Vendor、Class、Account 三列，给桌面版 QuickBooks 和 Xero 用；这两套系统仍需在各自的导入界面里映射一次。",
          ],
          links: [
            { label: "三列 CSV", href: "/tools/qbo-template.csv", note: "QBO 银行流水导入" },
            { label: "六列 CSV", href: "/tools/qbo-template.csv?format=full", note: "桌面版 / Xero" },
          ],
        },
        {
          title: "三列各要写什么",
          lead: "日期、描述、金额，每一列都有各自的失败方式。",
          table: {
            head: ["列", "填什么", "什么会让导入失败"],
            rows: [
              ["Date", "YYYY-MM-DD，填开票日期，不是付款那天", "日期为空或格式不合法，整份文件被拒"],
              ["Description", "商户，然后成本分类，最后发票号", "把金额或日期写进描述；文字过长会被截断"],
              ["Amount", "纯数字两位小数，支出为负", "货币符号、千分位逗号，或者把支出写成正数"],
            ],
          },
          paragraphs: [
            "行按日期顺序读。负号不是排版习惯：QuickBooks 靠它判断钱是出去还是进来，符号写反，一笔采购就变成一笔收入。",
          ],
        },
        {
          title: "八类餐饮成本对照表",
          lead: "一行一类，措辞按会计实际归档的习惯写。",
          table: {
            head: ["分类", "放什么", "常见单据"],
            rows: [
              ["食材", "蔬菜、肉、乳品、干货、酒水", "批发商发票、肉档、乳品、酒水经销商"],
              ["工资", "工资、外包、劳务派遣", "工资表、劳务发票"],
              ["房租", "租金、租赁、仓储", "房东发票、租赁结算单"],
              ["水电燃气", "电、水、燃气、网络、电话", "水电单、通信发票"],
              ["平台佣金", "外卖抽成、信用卡手续费", "DoorDash、Uber Eats、Stripe 结算单"],
              ["广告推广", "广告、传单、社媒推广", "广告平台发票、印刷店小票"],
              ["办公用品", "包装、印刷、清洁耗材", "包装供应商、文具"],
              ["其他", "以上七类都放不进去的，在备注里写明是什么", "一次性采购"],
            ],
          },
          paragraphs: [
            "模板并不强制用这八类。写在这里是因为：同一类采购每个月落在同一行，月报才有可比性；一家供应商一个分类，做出来的报表没法跟上月比。",
          ],
        },
        {
          title: "描述按会计的读法写",
          lead: "商户在前，分类居中，发票号在最后。",
          paragraphs: [
            "会计扫银行流水时，先认商户，再看分类，最后核对发票号。这个顺序有意义，和电话号码分组是同一个道理：眼睛先落在第一段。",
            "整段控制在 100 字以内。描述过长会被截断，而截断的商户名比短名字更糟——匹配不上，最后还得有人手工改这一行。",
          ],
        },
        {
          title: "五种导入失败与对应改法",
          lead: "被拒的导入九成是这五种，没有一种是 QuickBooks 的 bug。",
          table: {
            head: ["看到的现象", "原因", "怎么改"],
            rows: [
              ["支出被记成收入", "金额写成了正数", "支出全部为负，收入为正"],
              ["整份文件被拒", "某一行日期为空或不合法", "补上日期或删掉该行——被拒的是整份文件，不是那一行"],
              ["金额变成文本", "带了货币符号、空格或千分位逗号", "纯数字两位小数，例如 -428.50"],
              ["中文或带声调字符乱码", "另存后丢了 UTF-8 BOM", "重新下载模板，不要用 Excel 另存"],
              ["日期差一天，或显示成 #####", "Excel 把日期当成了日期值，或列宽不够", "粘贴前先把日期列设成文本格式"],
            ],
          },
        },
        {
          title: "这个模板从哪来",
          lead: "它就是 SortReceipts 从一个月照片里导出的那个文件。",
          paragraphs: [
            "应用从照片里读商户、日期、金额和税额，把每条记录归进八类之一，导出这份 CSV，同时生成一个会计免注册就能打开的只读链接。免费版每月 5 张票；导出在付费套餐里。",
            "如果你已经在用表格，上面的模板可以直接用——这一页的任何内容都不需要先装应用。",
          ],
          links: [
            {
              label: "拿一张票试一下",
              href: "/auth/register",
              note: "免费，不用绑卡",
            },
          ],
        },
      ],
    },
    faq: [
      {
        q: { en: "Why are expenses negative?", zh: "为什么支出要写负数？" },
        a: {
          en: "QuickBooks reads the sign to decide the direction of the transaction. A supplier invoice typed as a positive number becomes income, and the month's totals are wrong in both directions at once.",
          zh: "QuickBooks 靠正负号判断这笔钱的方向。供应商发票写成正数就变成了一笔收入，那个月的合计会同时错两个地方。",
        },
      },
      {
        q: { en: "Will this file work in Xero?", zh: "这个文件能导进 Xero 吗？" },
        a: {
          en: "Use the six-column version. Xero's import maps Vendor, Class and Account to its own contacts and tracking categories, so expect one mapping step. The three-column file is for QuickBooks Online's bank import specifically.",
          zh: "用六列版。Xero 导入时会要求把 Vendor、Class、Account 映射到它自己的联系人和追踪分类，所以仍有一次映射。三列版是专门给 QuickBooks Online 银行导入用的。",
        },
      },
      {
        q: { en: "How many rows can I import at once?", zh: "一次最多能导入多少行？" },
        a: {
          en: "Keep one file per month. A small restaurant's month is a few dozen to a few hundred rows, well inside any limit; a year in one file is where imports start timing out.",
          zh: "一个月一个文件。小店的月度数据是几十到几百行，远在任何上限之内；把一整年塞进一个文件，才会开始超时。",
        },
      },
      {
        q: { en: "Does the free plan export this file?", zh: "免费版能导出这个文件吗？" },
        a: {
          en: "No. Free covers 5 receipts a month, 1 project and basic reports. Export is on Pro and Business. The exception is an accountant's workspace: it can export a client's month regardless of the client's plan.",
          zh: "不能。免费版每月 5 张票、1 个项目、基础报表，导出在专业版和商业版。例外是会计工作台：不管客户在哪个套餐，会计都能导出客户的整月。",
        },
      },
    ],
  },
];

export function topicBySlug(slug: string): DocTopic | undefined {
  return TOPICS.find((t) => t.slug === slug);
}

export function topicPath(slug: string, locale: DocLocale): string {
  return locale === "zh" ? `/zh/guide/${slug}` : `/guide/${slug}`;
}
