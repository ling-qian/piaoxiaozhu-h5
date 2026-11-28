/**
 * 会计端纯函数的单测。
 *
 * 这里的每个断言都对应一个「错了也不报错」的场景：金额方向写反、
 * 描述里的逗号把列撑开、客户排序把没数据的排到最前面。
 * 上线之后发现，会计会直接放弃导入，而不是来问我们哪里不对。
 */

import { describe, expect, it } from "vitest";

import {
  describeRecord,
  maskEmail,
  qbCsvRows,
  sortClients,
  type AccountantClient,
} from "./accountant";
import type { PackRecord } from "./pack";

function record(overrides: Partial<PackRecord> = {}): PackRecord {
  return {
    id: "r-1",
    direction: "expense",
    amount: 42.5,
    tax_amount: null,
    invoice_date: "2026-10-03",
    merchant_name: "Sysco",
    category_l1: "食材采购",
    category_l2: "蔬菜",
    invoice_no: "INV-8891",
    invoice_code: null,
    file_id: null,
    reason: null,
    ...overrides,
  };
}

describe("maskEmail", () => {
  it("只保留首字符与域名", () => {
    expect(maskEmail("akiang@example.com")).toBe("a***@example.com");
  });

  it("没有邮箱时返回空串，由调用方退回昵称", () => {
    expect(maskEmail(null)).toBe("");
    expect(maskEmail("")).toBe("");
    expect(maskEmail("not-an-email")).toBe("");
  });
});

describe("describeRecord", () => {
  it("商户、分类、发票号按顺序拼接", () => {
    expect(describeRecord(record())).toBe("Sysco · 蔬菜 · INV-8891");
  });

  it("缺项跳过，不会留下空的分隔符", () => {
    expect(describeRecord(record({ category_l2: null, invoice_no: null }))).toBe("Sysco · 食材采购");
    expect(describeRecord(record({ merchant_name: null, category_l1: null, category_l2: null }))).toBe(
      "INV-8891"
    );
  });

  it("超过 100 字符截断", () => {
    const long = describeRecord(record({ merchant_name: "商".repeat(120) }));
    expect(long.length).toBe(100);
  });
});

describe("qbCsvRows", () => {
  it("表头固定三列", () => {
    expect(qbCsvRows([])[0]).toBe("Date,Description,Amount");
  });

  it("支出为负、收入为正", () => {
    const lines = qbCsvRows([
      record(),
      record({ id: "r-2", direction: "income", amount: 1250, invoice_date: "2026-10-05", merchant_name: "堂食", invoice_no: null }),
    ]);

    expect(lines[1]).toBe("2026-10-03,Sysco · 蔬菜 · INV-8891,-42.50");
    expect(lines[2]).toBe("2026-10-05,堂食 · 蔬菜,1250.00");
  });

  it("金额为 0 时不写成 -0.00", () => {
    expect(qbCsvRows([record({ amount: 0 })])[1]).toContain(",0.00");
  });

  it("没有日期的记录跳过：QBO 会拒绝空日期行", () => {
    const lines = qbCsvRows([record({ invoice_date: null })]);
    expect(lines).toHaveLength(1);
  });

  it("描述里的逗号被引号包住，列不会错位", () => {
    const line = qbCsvRows([record({ merchant_name: "A,B 商店", invoice_no: null, category_l1: null, category_l2: null })])[1];
    expect(line).toBe('2026-10-03,"A,B 商店",-42.50');
  });

  it("format=full 追加 Vendor / Class / Account", () => {
    const lines = qbCsvRows([record()], { full: true });
    expect(lines[0]).toBe("Date,Description,Amount,Vendor,Class,Account");
    expect(lines[1]).toBe("2026-10-03,Sysco · 蔬菜 · INV-8891,-42.50,Sysco,食材采购,蔬菜");
  });

  it("按日期升序，同日按 id 稳定排序", () => {
    const lines = qbCsvRows([
      record({ id: "b", invoice_date: "2026-10-09", merchant_name: "B" }),
      record({ id: "a", invoice_date: "2026-10-09", merchant_name: "A" }),
      record({ id: "c", invoice_date: "2026-10-01", merchant_name: "C" }),
    ]);

    expect(lines[1]).toContain("2026-10-01");
    expect(lines[1]).toContain("C · 蔬菜");
    expect(lines[2]).toContain("A · 蔬菜");
    expect(lines[3]).toContain("B · 蔬菜");
  });
});

describe("sortClients", () => {
  const client = (overrides: Partial<AccountantClient> = {}): AccountantClient => ({
    user_id: "u-1",
    name: "阿强茶餐厅",
    email: "a***@example.com",
    joined_at: "2026-09-12T08:00:00Z",
    projects: [
      {
        id: "p-1",
        name: "总店",
        currency: "USD",
        latest_month: "2026-10",
        record_count: 3,
        expense_total: 100,
        has_share: false,
        share_path: null,
        created_at: "2026-09-12T08:00:00Z",
      },
    ],
    ...overrides,
  });

  it("最近有数据的排在前面，没有数据的排最后", () => {
    const sorted = sortClients([
      client({ user_id: "empty", projects: [] }),
      client({ user_id: "sept", projects: [{ ...client().projects[0]!, latest_month: "2026-09" }] }),
      client({ user_id: "oct" }),
    ]);

    expect(sorted.map((c) => c.user_id)).toEqual(["oct", "sept", "empty"]);
  });

  it("同一客户内项目按创建时间升序", () => {
    const sorted = sortClients([
      client({
        projects: [
          { ...client().projects[0]!, id: "p-2", created_at: "2026-10-01T00:00:00Z" },
          { ...client().projects[0]!, id: "p-1", created_at: "2026-09-01T00:00:00Z" },
        ],
      }),
    ]);

    expect(sorted[0]!.projects.map((p) => p.id)).toEqual(["p-1", "p-2"]);
  });

  it("不修改传入的数组", () => {
    const input = [client(), client({ user_id: "u-2", joined_at: "2026-09-01T00:00:00Z" })];
    const before = input.map((c) => c.user_id);
    sortClients(input);
    expect(input.map((c) => c.user_id)).toEqual(before);
  });
});
