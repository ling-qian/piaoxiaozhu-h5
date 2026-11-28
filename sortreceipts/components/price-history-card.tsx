"use client";

import PriceRadarCard from "@/components/price-radar-card";
import type { PriceRadar } from "@/lib/actions/price-actions";

/**
 * 项目页的「涨价雷达」卡片。
 *
 * 只放涨幅最大的三条，完整列表在价格历史子页；入口要一直在，
 * 即使还没有数据——用户得先知道有这个功能，才会去导入供应商账单。
 */
export default function PriceHistoryCard({
  projectId,
  radar,
}: {
  projectId: string;
  radar: PriceRadar | null;
}) {
  return <PriceRadarCard projectId={projectId} radar={radar} limit={3} showLink />;
}
