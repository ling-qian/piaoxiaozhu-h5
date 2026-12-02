/** 数据库行类型。字段名与 D1 列名一致（snake_case），不额外映射。 */

export interface UserRow {
  id: string;
  openid: string;
  unionid: string | null;
  phone: string | null;
  email: string | null;
  password_hash: string | null;
  nickname: string | null;
  avatar_url: string | null;
  plan_code: string;
  quota_total: number;
  quota_used: number;
  created_at: string;
  plan_expires_at: string | null;
  plan_remind_stage: string | null;
  plan_remind_expires_at: string | null;
  plan_remind_sent_at: string | null;
  /** 邮件收票地址的随机段，首次请求地址时生成 */
  inbox_token?: string | null;
  /** 1 = 已退订提醒邮件（本月发现、涨价周报） */
  email_opt_out?: number;
  /** owner（老板）/ accountant（合作会计）。认领邀请码后由服务端写入 */
  role: string;
}

export interface ProjectRow {
  id: string;
  user_id: string;
  customer_id: string | null;
  name: string;
  /** 记账币种，ISO 4217 代码 */
  currency: string;
  industry: string | null;
  report_month: string | null;
  status: string;
  created_at: string;
}

export interface InvoiceRecordRow {
  id: string;
  project_id: string;
  file_id: string | null;
  user_id: string;
  direction: string;
  merchant_name: string | null;
  tax_no: string | null;
  amount: number | null;
  tax_amount: number | null;
  invoice_date: string | null;
  category_code: string | null;
  category_l1: string | null;
  category_l2: string | null;
  confidence: number | null;
  raw_text: string | null;
  reason: string | null;
  /** 账单明细的商品/项目名；单张小票为 null */
  item_name: string | null;
  /** 账单行的数量与单位；单张小票/老数据为 null */
  quantity: number | null;
  unit: string | null;
  /** 单价 = 金额 ÷ 数量；老数据为 null */
  unit_price: number | null;
  is_manual_corrected: number;
  created_at: string;
  updated_at: string;
  invoice_code: string | null;
  invoice_no: string | null;
  invoice_fingerprint: string | null;
  fingerprint_strength: string | null;
  duplicate_of: string | null;
  verify_status: string | null;
  verify_detail: string | null;
  verify_checked_at: string | null;
  /** 对账单里的行号，单张小票恒为 1 */
  line_no: number;
  /** 三字段查重键：v1|发票号|开票日期|价税合计（分）；不齐时为 NULL */
  dedupe_key: string | null;
  /** normal / red；红冲票不参与重复检测 */
  invoice_status: string;
  /** 红冲票关联的原蓝票 */
  related_record_id: string | null;
  /** 红票关联来源：auto_key / auto_amount / manual */
  related_match?: string | null;
  /** 命中重复时的匹配方式：dedupe_key / legacy_fingerprint */
  duplicate_match: string | null;
  /** 该行是否跑过查重回填 */
  dedupe_checked_at: string | null;
  /** 列表/详情 JOIN 出来的首次重复来源，不是表列 */
  duplicate_project_name?: string | null;
  duplicate_created_at?: string | null;
  /** 复核状态：pending / confirmed / ignored */
  review_status?: string | null;
  reviewed_at?: string | null;
  /** 识别结果是否明确为票据；0 进复核队列 */
  is_invoice?: number | null;
  /** 人工放行「不是重复」的时间；非空时 duplicate_of 仅作追溯 */
  duplicate_released_at?: string | null;
}

/** 送货/退货/补送单：手动登记，行项目与发票行勾稽 */
export interface DeliveryNoteRow {
  id: string;
  user_id: string;
  project_id: string;
  /** delivery / return / redelivery */
  kind: string;
  merchant_name: string | null;
  note_no: string | null;
  note_date: string | null;
  amount: number | null;
  note: string | null;
  /** open / ignored */
  status: string;
  created_at: string;
  updated_at: string;
}

export interface DeliveryNoteLineRow {
  id: string;
  note_id: string;
  user_id: string;
  project_id: string;
  line_no: number;
  item_name: string;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number | null;
  invoice_line_id: string | null;
  invoice_record_id: string | null;
  /** unmatched / matched / mismatch */
  match_status: string;
  created_at: string;
}

/** 发票明细行：只服务价格历史与明细展示，不进会计汇总 */
export interface InvoiceRecordLineRow {
  id: string;
  record_id: string;
  user_id: string;
  project_id: string;
  line_no: number;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number;
  tax_amount: number | null;
  /** item / freight / discount / deposit / fee */
  line_type: string;
  confidence: number | null;
  raw_line: string | null;
  created_at: string;
}

/** 待收红票提醒：蓝票上标记「已申请红票」，红票关联后核销 */
export interface CreditExpectationRow {
  id: string;
  user_id: string;
  project_id: string;
  record_id: string;
  expected_amount: number | null;
  expected_date: string | null;
  /** open / received / cancelled */
  status: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface IntakeReceiptRow {
  id: string;
  user_id: string;
  project_id: string;
  link_id: string | null;
  channel: string;
  status: string;
  file_id: string | null;
  record_id: string | null;
  original_name: string | null;
  content_kind: string | null;
  file_hash: string | null;
  message_id: string | null;
  from_addr: string | null;
  subject: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface IntakeLinkRow {
  id: string;
  token: string;
  user_id: string;
  project_id: string;
  label: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface QuotaLogRow {
  id: string;
  user_id: string;
  action: string;
  delta: number;
  reason: string | null;
  created_at: string;
}

/** 项目 + 聚合（列表页一次查完，避免 N+1） */
export interface ProjectWithAggregates extends ProjectRow {
  record_count: number;
  total_cost: number;
  total_income: number;
}

/** 会计合作方。code 是主键，也是对外转发的推荐码 */
export interface PartnerRow {
  code: string;
  name: string;
  contact: string | null;
  note: string | null;
  status: string;
  created_at: string;
  /** 认领时校验的预留邮箱；为空不校验 */
  email: string | null;
  /** 认领后的账号，NULL 表示未认领 */
  user_id: string | null;
}

/** 注册归因：一个用户只记一次来源，后注册的覆盖没有意义 */
export interface ReferralRow {
  user_id: string;
  partner_code: string;
  source: string | null;
  created_at: string;
}

/** 每天一行营业额，唯一键是 (project_id, sale_date) */
export interface DailySaleRow {
  id: string;
  user_id: string;
  project_id: string;
  sale_date: string;
  amount: number;
  note: string | null;
  created_at: string;
  updated_at: string;
}
