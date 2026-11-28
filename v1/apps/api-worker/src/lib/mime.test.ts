import { describe, expect, it } from "vitest";

import { buildMime } from "./mime";

const NOW = new Date("2026-11-26T10:00:00Z");

describe("buildMime", () => {
  it("头部齐全，且头与正文之间用空行分隔", () => {
    const raw = buildMime(
      "clark@qianling-tech.top",
      { to: "a@example.com", subject: "The receipt bag", text: "Line one\nLine two" },
      NOW
    );

    expect(raw).toContain("From: clark@qianling-tech.top\r\n");
    expect(raw).toContain("To: a@example.com\r\n");
    expect(raw).toContain("Subject: The receipt bag\r\n");
    expect(raw).toContain("MIME-Version: 1.0\r\n");
    expect(raw).toContain('Content-Type: text/plain; charset="UTF-8"\r\n');
    // 正文部分必须是 CRLF，且换行被转换过
    expect(raw).toContain("\r\n\r\nLine one\r\nLine two");
  });

  it("Message-ID 用发件域，便于按域追溯", () => {
    const raw = buildMime("clark@qianling-tech.top", { to: "a@example.com", subject: "s", text: "x" }, NOW);
    expect(raw).toMatch(/Message-ID: <[^@]+@qianling-tech\.top>\r\n/);
  });

  it("只有给了 replyTo 才加 Reply-To", () => {
    const without = buildMime("clark@qianling-tech.top", { to: "a@example.com", subject: "s", text: "x" }, NOW);
    expect(without).not.toContain("Reply-To:");

    const withReply = buildMime(
      "clark@qianling-tech.top",
      { to: "a@example.com", subject: "s", text: "x", replyTo: "support@qianling-tech.top" },
      NOW
    );
    expect(withReply).toContain("Reply-To: support@qianling-tech.top\r\n");
  });

  it("头部里的换行被压平，不能注入额外的头", () => {
    const raw = buildMime(
      "clark@qianling-tech.top",
      { to: "a@example.com", subject: "hi\r\nBcc: victim@example.com", text: "x" },
      NOW
    );
    expect(raw).not.toMatch(/^Bcc:/m);
    expect(raw).toContain("Subject: hi Bcc: victim@example.com\r\n");
  });
});
