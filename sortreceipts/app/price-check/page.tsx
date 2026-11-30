import type { Metadata } from "next";

import { priceCheckMetadata } from "./metadata";
import PriceCheckView from "./view";

export const metadata: Metadata = priceCheckMetadata("en");

/** 英文免费比价页。公开页，middleware 里要放行，否则未登录用户会被送去登录 */
export default function PriceCheckPage() {
  return <PriceCheckView locale="en" />;
}
