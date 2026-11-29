/**
 * 涨价周报。
 *
 * 每周一把「最近 7 天买过、且比上一次贵」的商品写成邮件，回答一个很具体的问题：
 * 这周进货，哪几样东西涨价了。
 *
 * ## 只在有涨价时发
 *
 * 没有涨价的周直接跳过，不发「本周没有变化」——那只会训练用户忽略邮件。
 * 降价也不进这封邮件：它不是经营日报，只提醒该去谈价或换供应商的品项。
 *
 * ## 去重
 *
 * 复用 `digest_logs`，kind 固定为 `price_radar`，`month` 列存当周周一的日期。
 * cron 每小时触发，同一个周一最多发一封；发送失败会删掉记录，但当天不会重试。
 */

import type { Env } from "../env";
import type { UserRow } from "../db/types";
import { currencySymbol } from "./currency";
import { sendViaResend, signUnsubscribe } from "./digest";
import {
  buildPriceRadar,
  daysAgo,
  isoDate,
  type RadarPoint,
  type RadarRow,
} from "./price-radar";

const WINDOW_DAYS = 7;
/** 上一次进价可能跨年，取数窗口要足够长 */
const HISTORY_DAYS = 400;
const MAX_ITEMS_PER_PROJECT = 3;
const MAX_PROJECTS = 3;

/** 周一 13:00 UTC：美东 8 点、美西 5 点，赶在开店前 */
const SEND_WEEKDAY = 1;
const SEND_HOUR_UTC = 13;

export interface PriceDigestItem {
  item_name: string;
  merchant_name: string;
  unit: string | null;
  latest: RadarPoint;
  previous: RadarPoint;
  change_amount: number;
  change_pct: number;
}

export interface PriceDigestProject {
  id: string;
  name: string;
  currency: string;
  items: PriceDigestItem[];
}

export interface PriceDigestContent {
  subject: string;
  html: string;
  text: string;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** 2026-11-20 -> Nov 20 */
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  const idx = Number(m) - 1;
  return `${MONTHS[idx] ?? m} ${Number(d)}`;
}

/** 单价小于 1 时保留 4 位，否则按金额习惯保留 2 位 */
function money(value: number, code: string, unit: string | null): string {
  const digits = value > 0 && value < 1 ? 4 : 2;
  const suffix = unit ? ` / ${unit}` : "";
  return `${currencySymbol(code)}${value.toFixed(digits)}${suffix}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildPriceDigestEmail(opts: {
  projects: PriceDigestProject[];
  baseUrl: string;
  unsubUrl: string;
}): PriceDigestContent {
  const { projects, baseUrl, unsubUrl } = opts;
  const total = projects.reduce((sum, p) => sum + p.items.length, 0);
  const subject = `${total} supplier price increase${total === 1 ? "" : "s"} this week`;

  const sections = projects
    .map((project) => {
      const rows = project.items
        .map((item) => {
          const latest = money(item.latest.price, project.currency, item.unit);
          const previous = money(item.previous.price, project.currency, item.unit);
          return `<li style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#0F172A">
            <strong>${escapeHtml(item.item_name)}</strong>
            <span style="color:#64748B">· ${escapeHtml(item.merchant_name)}</span><br>
            ${previous} → <strong>${latest}</strong>
            <span style="color:#DC2626">+${item.change_pct}%</span>
            <span style="color:#94A3B8">· ${shortDate(item.latest.date)}</span>
          </li>`;
        })
        .join("");

      return `
        <div style="margin:0 0 22px">
          <p style="margin:0 0 8px;font-size:13px;color:#64748B">${escapeHtml(project.name)}</p>
          <ul style="margin:0;padding-left:18px">${rows}</ul>
          <a href="${baseUrl}/project/${project.id}/price-history" style="display:inline-block;margin-top:4px;font-size:13px;color:#2563EB;text-decoration:none">
            See all price changes →
          </a>
        </div>`;
    })
    .join("");

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;color:#0F172A">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2563EB">SortReceipts</p>
      <h1 style="margin:0 0 18px;font-size:20px;line-height:1.35">${escapeHtml(subject)}</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.65;color:#0F172A">
        These items cost more than the last time you bought them. Worth a look before the next order.
      </p>
      ${sections}
      <hr style="border:0;border-top:1px solid #E2E8F0;margin:26px 0 14px">
      <p style="margin:0;font-size:11px;line-height:1.6;color:#94A3B8">
        You get this because you have a SortReceipts account.
        <a href="${unsubUrl}" style="color:#94A3B8">Unsubscribe</a>.
      </p>
    </div>`;

  const textLines = [
    subject,
    "",
    "These items cost more than the last time you bought them. Worth a look before the next order.",
    "",
    ...projects.flatMap((project) => [
      project.name,
      ...project.items.map((item) => {
        const latest = money(item.latest.price, project.currency, item.unit);
        const previous = money(item.previous.price, project.currency, item.unit);
        return `- ${item.item_name} at ${item.merchant_name}: ${previous} → ${latest} (+${item.change_pct}%), ${shortDate(item.latest.date)}`;
      }),
      `${baseUrl}/project/${project.id}/price-history`,
      "",
    ]),
    `Unsubscribe: ${unsubUrl}`,
  ];

  return { subject, html, text: textLines.join("\n") };
}

/** 把最近 7 天有涨价的项目整理成邮件需要的形状 */
async function loadPriceProjects(
  db: D1Database,
  userId: string,
  now: Date
): Promise<PriceDigestProject[]> {
  const { results: projects } = await db
    .prepare("SELECT id, name, currency FROM projects WHERE user_id = ? AND status != 'deleted'")
    .bind(userId)
    .all<{ id: string; name: string; currency: string | null }>();

  const since = daysAgo(HISTORY_DAYS, now);
  const out: PriceDigestProject[] = [];

  for (const project of projects ?? []) {
    const { results: rows } = await db
      .prepare(
        `SELECT merchant_name, item_name, amount, quantity, unit, unit_price, invoice_date
           FROM invoice_records
          WHERE project_id = ? AND user_id = ? AND direction = 'out'
            AND item_name IS NOT NULL AND item_name <> ''
            AND invoice_date >= ?
          ORDER BY invoice_date`
      )
      .bind(project.id, userId, since)
      .all<RadarRow>();

    const radar = buildPriceRadar(rows ?? [], { days: WINDOW_DAYS, limit: 20, now });
    // 只报按单价确认的涨价：整行金额变高可能只是多买了几箱，
    // 邮件里没有空间解释口径，宁可漏报也不误报
    const items = radar.items
      .filter((item) => item.basis === "unit_price" && item.change_pct > 0)
      .slice(0, MAX_ITEMS_PER_PROJECT);

    if (items.length === 0) continue;

    out.push({
      id: project.id,
      name: project.name,
      currency: project.currency ?? "USD",
      items: items.map((item) => ({
        item_name: item.item_name,
        merchant_name: item.merchant_name,
        unit: item.unit,
        latest: item.latest,
        previous: item.previous,
        change_amount: item.change_amount,
        change_pct: item.change_pct,
      })),
    });
  }

  // 涨得最猛的项目排前面；用户一般只有一个项目，多项目时先看最刺激的
  out.sort((a, b) => b.items[0]!.change_pct - a.items[0]!.change_pct);
  return out.slice(0, MAX_PROJECTS);
}

/**
 * 发一轮涨价周报。
 *
 * 只发给有邮箱、没退订、且本周确实有涨价的用户。
 * `force` 跳过当周去重，用于手动测试；没有涨价时仍然不发空邮件。
 */
export async function runPriceDigest(
  env: Env,
  opts: { userId?: string; force?: boolean; now?: Date } = {}
): Promise<{ sent: number; skipped: number; failed: number }> {
  const now = opts.now ?? new Date();
  const baseUrl = env.APP_BASE_URL ?? "https://sortreceipts.qianling-tech.top";
  const secret = env.JWT_SECRET;
  // 去重键用当周周一的日期；正常运行时 now 就是周一
  const weekKey = isoDate(now);

  const where = opts.userId ? "id = ? AND email IS NOT NULL" : "email IS NOT NULL";
  const binds = opts.userId ? [opts.userId] : [];
  const { results: users } = await env.DB.prepare(
    `SELECT * FROM users WHERE ${where} AND COALESCE(email_opt_out, 0) = 0`
  )
    .bind(...binds)
    .all<UserRow>();

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const user of users ?? []) {
    const email = user.email;
    if (!email) {
      skipped += 1;
      continue;
    }

    const projects = await loadPriceProjects(env.DB, user.id, now);
    if (projects.length === 0) {
      skipped += 1;
      continue;
    }

    if (!opts.force) {
      const fresh = await env.DB.prepare(
        `INSERT OR IGNORE INTO digest_logs (user_id, month, kind, sent_at) VALUES (?, ?, 'price_radar', ?)`
      )
        .bind(user.id, weekKey, now.toISOString())
        .run();
      if (!fresh.meta.changes) {
        skipped += 1;
        continue;
      }
    }

    const sig = await signUnsubscribe(secret, user.id);
    const unsubUrl = `${baseUrl}/api/email/unsubscribe?u=${encodeURIComponent(user.id)}&s=${sig}`;
    const content = buildPriceDigestEmail({ projects, baseUrl, unsubUrl });

    const ok = await sendViaResend(env, email, content);
    if (ok) {
      sent += 1;
    } else {
      failed += 1;
      // 发送失败要删掉去重记录，否则这一周也不会再补发
      if (!opts.force) {
        await env.DB.prepare(
          "DELETE FROM digest_logs WHERE user_id = ? AND month = ? AND kind = 'price_radar'"
        )
          .bind(user.id, weekKey)
          .run();
      }
    }
  }

  return { sent, skipped, failed };
}

/** cron 入口：只在周一 13:00 UTC 跑一次 */
export async function maybeRunScheduledPriceDigest(
  env: Env,
  now: Date = new Date()
): Promise<void> {
  if (now.getUTCDay() !== SEND_WEEKDAY || now.getUTCHours() !== SEND_HOUR_UTC) return;

  const result = await runPriceDigest(env, { now });
  console.log(
    `[price-digest] ${isoDate(now)} 发送=${result.sent} 跳过=${result.skipped} 失败=${result.failed}`
  );
}
