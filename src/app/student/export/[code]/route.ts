import { getCurrentUser } from "@/lib/auth/currentUser";
import { fullName } from "@/lib/personName";
import { getPortfolio } from "@/lib/portfolio";
import { codeFromParam, normalizePortfolioCode } from "@/lib/portfolioCode";
import { renderPortfolioPdf } from "@/lib/portfolioPdf/PortfolioDocument";

// Downloads an issued portfolio as a PDF, rebuilt from its snapshot. Only the signed-in student's
// own codes; anything else is a 404 so the route does not reveal which codes exist.
export async function GET(_request: Request, ctx: RouteContext<"/student/export/[code]">) {
  const { code: raw } = await ctx.params;
  const code = normalizePortfolioCode(codeFromParam(raw));
  const user = await getCurrentUser();
  const portfolio = code && user?.kind === "student" ? await getPortfolio(code, user.studentId) : null;
  if (!portfolio) return new Response("Not Found", { status: 404 });

  const pdf = await renderPortfolioPdf(portfolio);
  // Quotes and slashes would break the header, so names keep only safe characters
  const name = fullName(portfolio.snapshot.student).replace(/[^\w .'-]/g, "").trim() || "Royals Outreach";

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name} Service Portfolio.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
