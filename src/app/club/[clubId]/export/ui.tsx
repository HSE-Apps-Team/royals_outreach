"use client";

// Club Export UI: one-click exports of the club's members, hours, events and opportunities, all
// of them at once, or a custom report. Files are built in the browser (src/lib/clubExport.ts).

import { useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import ClubSectionHeader from "@/app/components/clubSectionHeader";
import SectionHead from "@/app/components/sectionHead";
import Tabs from "@/app/components/tabs";
import SaveButton from "@/app/components/saveButton";
import CustomReportBuilder from "@/app/components/customReportBuilder";
import { useToast } from "@/app/context/ToastContext";
import { getClubExportData, type ClubExportFilters } from "@/actions/clubExport";
import { ALL_TABLES, CLUB_EXPORTS, buildClubExport, clubReportContext } from "@/lib/clubExport";
import { downloadSheets, type ExportFormat, type SheetData } from "@/lib/excel";
import { buildCustomReport, type CustomReport } from "@/lib/reports";
import { schoolToday } from "@/lib/schoolDate";
import "@/app/css/reports.css";

const FORMATS: ExportFormat[] = ["CSV", "Excel"];

const EXPORT_ALL = "All Tables";

type ClubExportUIProps = {
  clubId: number;
  clubName: string;
  filters: ClubExportFilters;
};

export default function ClubExportUI({ clubId, clubName, filters }: ClubExportUIProps) {
  const { showToast } = useToast();
  const [format, setFormat] = useState<ExportFormat>("CSV");
  /** The export running, so its button shows progress and the rest wait. */
  const [busy, setBusy] = useState<string | null>(null);

  // The Custom Report's Category filter matches names within this club
  const categories = filters.categories.map((name) => ({ clubId, name }));

  //--------------------------------------------------------------------------------------//
  //                                        Export                                        //
  //--------------------------------------------------------------------------------------//

  const exportedAs = (fileName: string) =>
    fileName.endsWith(".zip") ? "a ZIP of CSV files" : fileName.endsWith(".xlsx") ? "an Excel workbook" : "CSV";

  // Reads the club's data, builds the sheets and downloads them. `build` returns null when there
  // is nothing to save (and has said why).
  const runExport = async (name: string, build: (data: NonNullable<Awaited<ReturnType<typeof getClubExportData>>>) => SheetData[] | null) => {
    setBusy(name);
    try {
      const data = await getClubExportData(clubId);
      if (!data) throw new Error("Club not found");
      const sheets = build(data);
      if (!sheets) return;
      const fileName = await downloadSheets(sheets, `${clubName} ${name} ${schoolToday()}`, format);
      showToast(`${name} exported as ${exportedAs(fileName)}.`, "success");
    } catch {
      showToast(`Could not export ${name}. Please try again.`, "danger");
    } finally {
      setBusy(null);
    }
  };

  const exportOne = (name: string) => void runExport(name, (data) => buildClubExport([name], data, clubId));

  const exportAll = () => void runExport(EXPORT_ALL, (data) => buildClubExport(ALL_TABLES, data, clubId));

  const exportCustom = (report: CustomReport, reportName: string) =>
    void runExport(reportName, (data) => {
      const built = buildCustomReport({ ...report, clubId }, clubReportContext(data), reportName);
      if (built.dataRows === 0) {
        showToast("Nothing matches these filters.", "warning");
        return null;
      }
      return built.sheets;
    });

  //--------------------------------------------------------------------------------------//
  //                                        Render                                        //
  //--------------------------------------------------------------------------------------//

  return (
    <div className="reports-page">
      <ClubSectionHeader
        title="Export"
        subtitle="Download club data as a file or build a custom report."
        clubName={clubName}
      />

      {/* One-click exports */}
      <section>
        <div className="reports-head">
          <SectionHead className="reports-head-title">Club Data</SectionHead>
          <div className="reports-controls">
            <span className="reports-control-label">Format</span>
            <Tabs tabs={FORMATS} value={format} onChange={(v) => setFormat(v as ExportFormat)} ariaLabel="File Format" />
            <SaveButton size="sm" icon="download" disabled={busy !== null} onClick={exportAll}>
              {busy === EXPORT_ALL ? "Exporting..." : "Export All Tables"}
            </SaveButton>
          </div>
        </div>

        <div className="reports-groups">
          {CLUB_EXPORTS.map((group) => (
            <div key={group.name}>
              <div className="reports-group-head">
                <div className="reports-group-name">{group.name}</div>
              </div>
              <div className="reports-grid">
                {group.items.map((item) => (
                  <div key={item.name} className="reports-row">
                    <div className="reports-row-icon" aria-hidden="true">
                      <i className={`bi bi-${item.icon}`} />
                    </div>
                    <div className="reports-row-text">
                      <div className="reports-row-name">{item.name}</div>
                      <div className="reports-row-desc">{item.desc}</div>
                    </div>
                    <SaveButton
                      size="sm"
                      variant="secondary"
                      icon="download"
                      disabled={busy !== null}
                      onClick={() => exportOne(item.name)}
                    >
                      {busy === item.name ? "Exporting..." : "Export"}
                    </SaveButton>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <CustomReportBuilder
        clubId={clubId}
        categories={categories}
        gradClasses={filters.gradClasses}
        format={format}
        busy={busy}
        onExport={exportCustom}
      />
    </div>
  );
}
