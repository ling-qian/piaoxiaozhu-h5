/** Worker 运行时绑定。新增 secret 时同步在这里加字段，避免到处 as any。 */
export interface Env {
  DB: D1Database;

  JWT_SECRET: string;
  JWT_ALGORITHM: string;
  ADMIN_TOKEN?: string;

  APP_ENV: string;

  /**
   * 部署区域：`cn`（默认）或 `intl`。
   *
   * 只有 `intl` 会关闭微信登录接口。不配按国内处理——
   * 配置缺失时宁可多暴露一个没人用的接口，也不能让国内用户登不进来。
   */
  REGION?: string;

  /** OCR 服务的共享密钥，随 X-OCR-Key 头发给识别服务 */
  OCR_API_KEY?: string;

  WX_APPID?: string;
  WX_SECRET?: string;

  COS_SECRET_ID?: string;
  COS_SECRET_KEY?: string;
  COS_REGION?: string;
  COS_BUCKET_NAME?: string;

  // ── 微信支付 V3 ──
  WX_MCH_ID?: string;
  /** 商户证书序列号（不是证书本身） */
  WX_CERT_SERIAL_NO?: string;
  /** 商户私钥 PEM 全文（apiclient_key.pem 的内容） */
  WX_PRIVATE_KEY_PEM?: string;
  /** APIv3 密钥，32 字节；回调里的 resource 用它解密 */
  WX_API_KEY?: string;
  /** 支付结果回调地址，必须公网可达 */
  WX_NOTIFY_URL?: string;
  /** 微信支付平台公钥（PUBLIC KEY PEM）或平台证书（CERTIFICATE PEM） */
  WX_PLATFORM_PUBLIC_KEY?: string;

  // ── 境外支付 ──
  /** Stripe 密钥（sk_live_ / sk_test_）。为空表示未开通 */
  STRIPE_SECRET_KEY?: string;
  /** Stripe 回调验签密钥（whsec_）。缺了就无法确认回调真实性 */
  STRIPE_WEBHOOK_SECRET?: string;

  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  /** sandbox 或 live。非法值按 sandbox 处理，避免误扣真钱 */
  PAYPAL_ENV?: string;
  /**
   * webhook 的 ID，在 PayPal 后台建完端点后生成，形如 `8PT597110X687430LKGECATA`。
   * 它只用于验签，不是密钥本身；缺了就无法确认回调真实性。
   */
  PAYPAL_WEBHOOK_ID?: string;

  // ── Dodo Payments（MoR，代收代缴 VAT）──
  /** API Key。测试环境以 dodo_test_ 开头 */
  DODO_API_KEY?: string;
  /** webhook 签名密钥，以 whsec_ 开头。缺了就无法确认回调真实性 */
  DODO_WEBHOOK_SECRET?: string;
  /** live 或 test。非法值按 test 处理，避免误扣真钱 */
  DODO_ENV?: string;
  /** Pro 套餐对应的产品 ID，形如 pdt_xxx */
  DODO_PRO_PRODUCT_ID?: string;
  /** Enterprise 套餐对应的产品 ID。没建产品就留空，该套餐不显示购买按钮 */
  DODO_ENT_PRODUCT_ID?: string;

  // ── 注册安全 ──
  /** Resend 的 API Key。为空表示邮件服务未开通，验证码发不出去 */
  RESEND_API_KEY?: string;
  /** 发件人，形如 `SortReceipts <no-reply@example.com>`，域名必须在 Resend 里验证过 */
  EMAIL_FROM?: string;

  // ── 主动外发（运营邮件）──
  /**
   * Cloudflare `send_email` 绑定，用于冷邮件这类主动外发。
   *
   * 和 Resend 那条线分开：验证码走 Resend，运营邮件走这里。
   * 一边被投诉不该拖累另一边的送达率——这是当初选两条通道的唯一理由。
   * 未配置时 `/api/admin/mail` 返回 503，不会静默失败。
   */
  SEND_EMAIL?: { send: (message: unknown) => Promise<unknown> };
  /** 发件地址，形如 `clark@qianling-tech.top`。必须出现在 send_email 的 allowed_sender_addresses 里 */
  MAIL_FROM?: string;
  /**
   * 邮件收票地址的域名，形如 `in.qianling-tech.top`。
   *
   * 这个子域要单独开 Cloudflare Email Routing 并把 MX 指过去，
   * 不能和主域共用——主域的邮件路由可能还有别的用途。
   */
  INBOX_DOMAIN?: string;
  /**
   * `support@` 等地址分拣后的转发目标。
   *
   * 必须是 Cloudflare Email Routing 里已验证的 destination address，
   * 否则 `message.forward()` 会抛错。未配置时来信直接退信，不静默丢弃。
   */
  SUPPORT_INBOX?: string;
  /** Cloudflare Turnstile 的 Secret Key。为空表示人机验证未配置 */
  TURNSTILE_SECRET_KEY?: string;

  /**
   * 站点对外地址，用于支付成功/取消后的跳转。
   * Stripe 要求 success_url 是绝对地址，不能传相对路径。
   */
  APP_BASE_URL?: string;

  LLM_BASE_URL: string;
  LLM_API_KEY?: string;
  LLM_MODEL_NAME: string;
  /**
   * 对账单一致性校验不过时升级用的更强模型。
   *
   * 先用 LLM_MODEL_NAME 跑一轮；数量×单价≠金额、重复行等异常出现时，
   * 再用这个模型重跑一次，取问题更少的结果。未配置则不升级。
   */
  LLM_STRONG_MODEL_NAME?: string;

  /** OCR 容器地址。Worker 不跑 OCR，转发给它。 */
  OCR_SERVICE_URL?: string;
}
