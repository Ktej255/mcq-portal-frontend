import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "UPSC Command — Prelims & Mains",
    short_name: "UPSC Command",
    description:
      "Timed bilingual UPSC Prelims MCQ tests with mark-leak diagnostics and instant handwritten Mains answer evaluation.",
    start_url: "/simulation/lobby",
    display: "standalone",
    background_color: "#fcf9f2",
    theme_color: "#1a3a2a",
    categories: ["education"],
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
