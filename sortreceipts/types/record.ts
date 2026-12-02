export interface RecordItem {
  id: string;
  direction: string;
  merchantName: string | null;
  amount: number;
  categoryCode: string;
  categoryL1: string;
  invoiceDate: string | null;
  invoiceType?: string | null;
  rawText?: string | null;
  /** 查重命中：与已有记录同票号+日期+金额（或旧指纹匹配） */
  isDuplicate?: boolean;
  duplicateMatch?: string | null;
  duplicateProjectName?: string | null;
  duplicateCreatedAt?: string | null;
  invoiceStatus?: string | null;
}

export interface RecordForReport {
  id: string;
  direction: string;
  merchantName: string | null;
  amount: number;
  categoryCode: string;
  categoryL1: string;
  categoryL2: string | null;
  invoiceDate: string | null;
  invoiceType?: string | null;
  invoiceNo?: string | null;
  rawText?: string | null;
}
