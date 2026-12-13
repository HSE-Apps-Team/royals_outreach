"use client";

// Export Portfolio UI: choose clubs, issue a Service Portfolio and download the PDF.

import { useState, useTransition } from "react";
import PageTitle from "@/app/components/pageTitle";
import SectionHead from "@/app/components/sectionHead";
import ClubPicker from "@/app/components/clubPicker";
import ExportOptions from "@/app/components/exportOptions";
import EmptyState from "@/app/components/emptyState";
import "@/app/css/student.css";
import { createPortfolio, type ExportClub } from "@/actions/portfolio";
import { useToast } from "@/app/context/ToastContext";
import { formatHours, roundHours } from "@/lib/formatHours";
import { plural } from "@/lib/plural";

type ExportPortfolioUIProps = {
  clubs: ExportClub[];
  totalHours: number;
};

export default function ExportPortfolioUI({ clubs, totalHours }: ExportPortfolioUIProps) {
  const { showToast } = useToast();
  const [selected, setSelected] = useState<number[]>(() => clubs.map((c) => c.clubId));
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  // Every club starts selected; leaving them all selected issues a Full portfolio
  const chosen = clubs.filter((c) => selected.includes(c.clubId));
  const full = chosen.length === clubs.length;
  const hours = roundHours(chosen.reduce((total, c) => total + c.hours, 0));
  const reason = chosen.length === 0 ? "Select at least one club." : hours <= 0 ? "These clubs have no approved hours yet." : "";

  const toggleClub = (value: string) => {
    const clubId = Number(value);
    setSelected((current) => (current.includes(clubId) ? current.filter((id) => id !== clubId) : [...current, clubId]));
    setDone(false);
  };

  const exportPortfolio = () => {
    startTransition(async () => {
      const result = await createPortfolio({
        mode: full ? "Full" : "Custom",
        clubIds: full ? [] : chosen.map((c) => c.clubId),
      });
      if (!result.success) {
        showToast(result.error, "danger");
        return;
      }
      // The route answers with the PDF as an attachment, so the page stays put while it downloads
      const link = document.createElement("a");
      link.href = `/student/export/${result.code}`;
      link.download = "";
      link.click();
      setDone(true);
      showToast("Portfolio downloaded.", "success");
    });
  };

  return (
    <div className="export-portfolio">
      <PageTitle align="left" subtitle="Create a volunteer portfolio you can share." style={{ margin: 0 }}>
        Export Portfolio
      </PageTitle>

      {totalHours <= 0 ? (
        <EmptyState icon="file-earmark-arrow-down" message="Your portfolio fills in once your first hours are approved." />
      ) : (
        <>
          <p className="export-portfolio-mode-text">
            Every club is included. Unselect any club you want to leave out; only the hours from the selected clubs
            are counted.
          </p>

          {/* Clubs */}
          <div>
            <SectionHead>Clubs In Your Portfolio</SectionHead>
            <ClubPicker
              mode="multi"
              clubs={clubs.map((c) => ({
                value: String(c.clubId),
                name: c.name,
                icon: c.icon,
                meta: `${formatHours(c.hours)} approved`,
              }))}
              selected={selected.map(String)}
              onSelect={toggleClub}
              ariaLabel="Clubs In Your Portfolio"
            />
          </div>

          {/* Export bar */}
          <ExportOptions
            className="export-portfolio-bar"
            includeOptions={[]}
            title="Service Portfolio"
            summary={reason || `${plural(chosen.length, "club")} · ${formatHours(hours)} approved`}
            exportLabel={pending ? "Exporting..." : "Export Portfolio"}
            onExport={exportPortfolio}
            disabled={pending || reason !== ""}
            done={done && !pending}
            doneMessage="Portfolio exported."
          />
        </>
      )}
    </div>
  );
}
