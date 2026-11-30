import type { Metadata } from "next";

import { priceCheckMetadata } from "@/app/price-check/metadata";
import PriceCheckView from "@/app/price-check/view";

export const metadata: Metadata = priceCheckMetadata("zh");

/** 中文免费比价页。和英文页共用同一套组件，只把语言显式传进去 */
export default function ZhPriceCheckPage() {
  return <PriceCheckView locale="zh" />;
}
