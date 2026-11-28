#!/usr/bin/env node
/**
 * 冷邮件批处理：读名单 → 调 /api/admin/mail 逐封发。
 *
 * 为什么走接口而不是直接连 Cloudflare：send_email 绑定只能在 Worker 里调用，
 * 本机没有发信能力。脚本只负责节奏、去重和日志，发信本身由 Worker 做。
 *
 * 默认是 dry-run：不加 --send 只会打印，不会真的发出去。
 *
 *   node scripts/send-cold-batch.mjs                     # 看一眼会发什么
 *   node scripts/send-cold-batch.mjs --only A001 --send  # 先给自己发一封试水
 *   node scripts/send-cold-batch.mjs --send              # 发完前 20 家
 *
 * 已发过的收件人记在 docs/cold-start-sent.log，重跑会自动跳过。
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSV = resolve(HERE, "../../../../docs/cold-start-targets.csv");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const CSV = resolve(value("file", DEFAULT_CSV));
const LOG = resolve(dirname(CSV), "cold-start-sent.log");
const BASE = value("base", "https://api.qianling-tech.top").replace(/\/+$/, "");
const TOKEN = value("token", process.env.ADMIN_TOKEN ?? "");
const LIMIT = Number(value("limit", "20"));
const DELAY_SECONDS = Number(value("delay", "150"));
const SEND = flag("send");
const ONLY = value("only", "").toUpperCase();
/** 试水用：把这批的第一封改投到这个地址，不写日志、不占名单 */
const OVERRIDE_TO = value("to", "");

const SUBJECT = "The receipt bag at month end";

/**
 * 每家一句开头。必须写具体，写不出就跳过这家——
 * 群发的第一句话比没有第一句话更糟。
 * 只写菜系带来的真实情况，不写「贵店很有名」这种无法核实的奉承。
 */
const OPENERS = {
  A001: "A full-service American room runs on a lot of small supplier invoices.",
  A002: "A bar plus weekend brunch usually means two supplier lists, not one.",
  A003: "Dinner service and a jazz bar tend to mean separate supplier invoices.",
  A004: "Caribbean menus spread across produce, meat and dry goods suppliers.",
  A005: "Bakeries live on flour, dairy and packaging invoices — three suppliers minimum.",
  A006: "A cafe's invoices split between coffee, dairy and pastry suppliers.",
  A007: "A Filipino bakery menu means a long produce and dairy list.",
  A008: "A cake shop's receipts are mostly dairy, flour and packaging.",
  A009: "Dessert shops buy small and often, which is the hardest kind to track.",
  A010: "A bakery's month-end pile is mostly flour, butter and boxes.",
  A011: "A tex-mex kitchen buys produce and meat from different suppliers every week.",
  A012: "Peruvian menus pull from produce, seafood and dry goods at once.",
  A013: "A coffee bar's invoices split between beans, dairy and pastry.",
  A014: "A modern Vietnamese menu means a lot of herbs, produce and protein invoices.",
  A015: "Mediterranean menus run on produce, olive oil and protein invoices.",
  A016: "A sushi counter's receipts are mostly fish, rice and dry goods.",
  A017: "Ramen shops buy broth components and noodles on separate invoices.",
  A018: "Creole menus pull from produce, seafood and spice suppliers.",
  A019: "Five concepts means five supplier lists to reconcile at month end.",
  A020: "A delivery-only bakery still ends up with a pile of supplier receipts.",
};

function body(firstSentence) {
  return [
    "Hi there,",
    "",
    firstSentence,
    "",
    "I'm Clark. I built a small tool for restaurant owners who hand a bag of supplier receipts to an accountant every month.",
    "",
    "You photograph an invoice, and it reads vendor, date, amount and tax, then files it under one of eight restaurant cost categories. At month end it builds a pack your accountant opens without an account: a CSV and a read-only link.",
    "",
    "Five receipts a month are free, no card; the pack — CSV and link — is on the $3.99 plan. Reply with one receipt and I'll send back what it produced.",
    "",
    "Clark, Qianling Tech · support@qianling-tech.top",
    "Qianling Technology Co., Ltd. · Room 1203, Approximately 150 meters southwest of the intersection of Dengliang Road and Houhai Avenue, Nanshan District, Shenzhen 518000, China",
    'Not relevant? Reply "stop" and I won\'t write again.',
  ].join("\n");
}

/** 只够用的 CSV 解析：支持引号包裹与转义双引号，够读这份自己维护的名单 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const [header, ...records] = parseCsv(readFileSync(CSV, "utf8"));
const col = (name) => header.indexOf(name);
const idx = {
  id: col("id"),
  arm: col("arm"),
  company: col("company"),
  email: col("email"),
  variant: col("variant"),
  sentAt: col("sent_at"),
  optOut: col("opt_out"),
};

const sentBefore = new Set(
  existsSync(LOG)
    ? readFileSync(LOG, "utf8")
        .split("\n")
        .map((line) => line.split("\t")[0])
        .filter(Boolean)
    : []
);

const queue = records
  .filter((r) => r[idx.id])
  .filter((r) => (ONLY ? r[idx.id] === ONLY : true))
  .filter((r) => r[idx.arm] === "restaurant")
  .filter((r) => r[idx.email] && !r[idx.sentAt] && r[idx.optOut] !== "1")
  .filter((r) => !sentBefore.has(r[idx.id]))
  .slice(0, ONLY || OVERRIDE_TO ? 1 : LIMIT);

if (!queue.length) {
  console.log("没有要发的：要么都发完了，要么筛选条件太窄。");
  process.exit(0);
}

console.log(`准备发送 ${queue.length} 封，目标 ${BASE}${SEND ? "" : "（dry-run）"}`);
console.log(`日志：${LOG}\n`);

for (const [i, r] of queue.entries()) {
  const id = r[idx.id];
  const to = OVERRIDE_TO || r[idx.email];
  const opener = OPENERS[id];

  if (!opener) {
    console.log(`- ${id} ${r[idx.company]}：没有开头一句，跳过（补 OPENERS 再发）`);
    continue;
  }

  const text = body(opener);
  if (i === 0) {
    console.log("—— 第一封全文预览 ——");
    console.log(`To: ${to}\nSubject: ${SUBJECT}\n\n${text}\n—— 预览结束 ——\n`);
  }

  if (!SEND) {
    console.log(`[dry-run] ${id} → ${to}`);
    continue;
  }

  const resp = await fetch(`${BASE}/api/admin/mail`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Admin-Token": TOKEN },
    body: JSON.stringify({ to, subject: SUBJECT, text, replyTo: "support@qianling-tech.top" }),
  });

  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 200);
    console.error(`[失败] ${id} → ${to}：HTTP ${resp.status} ${detail}`);
    // 令牌错 / 未启用：后面的也发不出去，直接停
    if (resp.status === 401 || resp.status === 403 || resp.status === 503) process.exit(1);
    continue;
  }

  appendFileSync(LOG, `${OVERRIDE_TO ? `TEST->${to}` : id}\t${to}\t${new Date().toISOString()}\n`);
  console.log(`[已发] ${id} → ${to}`);

  if (i < queue.length - 1) {
    console.log(`  等 ${DELAY_SECONDS} 秒…`);
    await new Promise((r) => setTimeout(r, DELAY_SECONDS * 1000));
  }
}

console.log("\n完成。把结果同步到名单的方式：按日志把 sent_at 填上，或直接保留日志作为发送记录。");
if (!SEND) console.log("这是 dry-run，什么都没发。确认无误后加 --send。");
