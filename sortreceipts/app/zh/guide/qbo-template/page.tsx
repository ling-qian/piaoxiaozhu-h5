import { topicPageModule } from "@/app/guide/topic-page";

/** 免费模板页（中文）。与英文页同一份内容源，只是语言不同 */
const mod = topicPageModule("qbo-template", "zh");

export const metadata = mod.metadata;
export default mod.Page;
