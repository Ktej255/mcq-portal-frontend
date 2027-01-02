import { SaritHome } from "@/components/marketing/SaritHome";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({
  title: "UPSC Command — Prelims Forensic Tests & Instant Mains Evaluation",
  description:
    "Solve timed bilingual (English & Hindi) UPSC Prelims MCQs with confidence and mark-leak diagnostics, and get strict AI evaluation on handwritten Mains answers. Free for 30 days.",
  path: "/",
});

export default function Home() {
  return <SaritHome />;
}
