import { redirect } from "next/navigation";

// Canonical student landing page is /simulation/lobby (Assigned MCQ Tests)
// so every logged-in student immediately sees their Sectional & Saturday tests
// without wading through the legacy Geography LMS surface.
export default function DashboardHome() {
  redirect("/simulation/lobby");
}
