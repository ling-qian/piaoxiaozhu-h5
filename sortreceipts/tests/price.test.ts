import { describe, expect, it } from "vitest";

import { changeTone, formatChangePct } from "../lib/price";

describe("formatChangePct", () => {
  it("涨价带正号，跌价保留负号", () => {
    expect(formatChangePct(4.92)).toBe("+4.92%");
    expect(formatChangePct(-3.1)).toBe("-3.10%");
  });

  it("持平不补正号", () => {
    expect(formatChangePct(0)).toBe("0.00%");
  });

  it("没有可比月份时显示破折号，而不是 0%", () => {
    expect(formatChangePct(null)).toBe("—");
    expect(formatChangePct(Number.NaN)).toBe("—");
  });
});

describe("changeTone", () => {
  it("涨价为 up，跌价为 down", () => {
    expect(changeTone(1)).toBe("up");
    expect(changeTone(-1)).toBe("down");
    expect(changeTone(0)).toBe("flat");
  });

  it("没有数据不着色", () => {
    expect(changeTone(null)).toBe("none");
  });
});
