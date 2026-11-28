import { topicPageModule } from "@/app/guide/topic-page";

/** 免费模板页（英文）。slug 固定，未知路径直接 404 */
const mod = topicPageModule("qbo-template", "en");

export const metadata = mod.metadata;
export default mod.Page;
