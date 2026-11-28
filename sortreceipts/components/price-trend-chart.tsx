"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { PriceItem } from "@/lib/actions/price-actions";
import { currencySymbolOf } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";

/**
 * 单个商品的月度走势。
 *
 * 缺月的点留空，不连成直线：连起来会让人以为那个月也有数据，
 * 而「这个月没进货」和「这个月价格没变」是两回事。
 */
export default function PriceTrendChart({
  item,
  currency,
}: {
  item: PriceItem;
  currency: string;
}) {
  const { t } = useI18n();

  const basis = item.basis;
  const data = item.months.map((p) => ({
    month: p.month,
    price: basis === "unit_price" ? p.unit_price : p.avg,
  }));

  return (
    <div className="bg-white rounded-md p-4 shadow-card">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <h3 className="text-sm font-semibold text-[#0F172A] truncate">{item.item_name}</h3>
        <span className="text-xs text-[#94A3B8] shrink-0">{item.merchant_name}</span>
      </div>
      <p className="text-[11px] text-[#94A3B8] mb-3">
        {basis === "unit_price" ? t("price.basisUnit") : t("price.basis")}
      </p>

      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F0" />
            <XAxis
              dataKey="month"
              tick={{ fontSize: 11, fill: "#64748B" }}
              tickFormatter={(v: string) => v.substring(5)}
            />
            <YAxis
              tick={{ fontSize: 11, fill: "#64748B" }}
              tickFormatter={(v: number) =>
                v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v >= 10 ? v.toFixed(0) : v.toFixed(2)
              }
            />
            <Tooltip
              formatter={(value: number) => [
                `${currencySymbolOf(currency)}${Number(value).toFixed(2)}`,
                basis === "unit_price"
                  ? `${t("bill.unitPrice")}${item.unit ? ` / ${item.unit}` : ""}`
                  : t("price.avg"),
              ]}
              labelFormatter={(label: string) => `${label}`}
            />
            <Line
              type="monotone"
              dataKey="price"
              stroke="#2563EB"
              strokeWidth={2}
              dot={{ r: 3 }}
              activeDot={{ r: 5 }}
              connectNulls={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
