"use client";

// Admin Reports UI: pick a report and filters, then download it as an Excel file built in the
// browser.

import { useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import PageTitle from "@/app/components/pageTitle";
import SectionHead from "@/app/components/sectionHead";
import Tabs from "@/app/components/tabs";
import Input from "@/app/components/input";
import Switch from "@/app/components/switch";
import SaveButton from "@/app/components/saveButton";
import CustomReportBuilder from "@/app/components/customReportBuilder";
import { useToast } from "@/app/context/ToastContext";
import { getAllTables, getAttendanceData, getGoalProgressByClub, getReportData, type ReportFilters } from "@/actions/reports";
import { buildAttendanceReport } from "@/lib/attendanceReports";
import { downloadSheets, type ExportFormat, type SheetData } from "@/lib/excel";
import {
  DEFAULT_HOUR_VALUE,
  QUICK_REPORTS,
  buildCustomReport,
  buildQuickReport,
  goalProgressSheet,
  reportContext,
  tableSheets,
  type CustomReport,
  type QuickReport,
} from "@/lib/reports";
import { schoolToday } from "@/lib/schoolDate";
import "@/app/css/reports.css";

const FORMATS: ExportFormat[] = ["CSV", "Excel"];

type ReportsUIProps = {
  filters: ReportFilters;
  /** Royal Roll Call's database is set up, so its attendance can be merged into the Attendance reports. */
  rollCallLinked?: boolean;
};

export default function ReportsUI({ filters, rollCallLinked = false }: ReportsUIProps) {
  const { showToast } = useToast();
  const [format, setFormat] = useState<ExportFormat>("CSV");
  const [hourValue, setHourValue] = useState(String(DEFAULT_HOUR_VALUE));
  /** The report being exported, so its button shows progress and the rest wait. */
  const [busy, setBusy] = useState<string | null>(null);
  // Attendance reports are Royals Outreach only unless turned on
  const [withRollCall, setWithRollCall] = useState(false);

  const rate = Number(hourValue);
  const rateError =
    hourValue.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 10000 ? "Enter a dollar amount." : undefined;

  //--------------------------------------------------------------------------------------//
  //                                        Export                                        //
  //--------------------------------------------------------------------------------------//

  const exportedAs = (fileName: string) => (fileName.endsWith(".zip") ? "a ZIP of CSV files" : format);

  // Fetches, builds and downloads one report. `build` returns null when there is nothing to save,
  // or the sheets with a file name suffix and a warning to show instead of the success toast.
  type Built = SheetData[] | { sheets: SheetData[]; suffix?: string; warning?: string };
  const runExport = async (name: string, build: () => Promise<Built | null>) => {
    setBusy(name);
    try {
      const built = await build();
      if (!built) return;
      const { sheets, suffix = "", warning } = Array.isArray(built) ? { sheets: built } : built;
      const fileName = await downloadSheets(sheets, `${name}${suffix} ${schoolToday()}`, format);
      if (warning) showToast(warning, "warning");
      else showToast(`${name} exported as ${exportedAs(fileName)}.`, "success");
    } catch {
      showToast(`Could not export ${name}. Please try again.`, "danger");
    } finally {
      setBusy(null);
    }
  };

  const exportQuick = (quick: QuickReport) => {
    if (quick.usesHourValue && rateError) {
      showToast("Enter a dollar value per hour first.", "warning");
      return;
    }
    void runExport(quick.name, async () => {
      if (quick.source === "tables") return tableSheets(await getAllTables());
      if (quick.source === "goals") return goalProgressSheet(await getGoalProgressByClub());
      if (quick.source === "attendance") {
        const data = await getAttendanceData({ includeRollCall: withRollCall });
        const missed = withRollCall && !data.rollCallIncluded;
        return {
          sheets: buildAttendanceReport(quick.name, data),
          suffix: data.rollCallIncluded ? " With Roll Call" : "",
          warning: missed ? `${quick.name} exported without Royal Roll Call, which could not be reached.` : undefined,
        };
      }
      return buildQuickReport(quick.name, reportContext(await getReportData(), rate));
    });
  };

  const exportCustom = (report: CustomReport, reportName: string) =>
    void runExport(reportName, async () => {
      const built = buildCustomReport(report, reportContext(await getReportData(), rate), reportName);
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
      <PageTitle align="left" subtitle="Export school data in one click or build a custom report.">
        Reports
      </PageTitle>

      {/* Quick reports */}
      <section>
        <div className="reports-head">
          <SectionHead className="reports-head-title">Quick Reports</SectionHead>
          <div className="reports-controls">
            <label className="reports-control-label" htmlFor="reports-hour-value">
              Value Per Hour
            </label>
            <Input
              id="reports-hour-value"
              className="reports-hour-value"
              type="number"
              step="any"
              icon="currency-dollar"
              value={hourValue}
              error={rateError}
              onChange={(e) => setHourValue(e.target.value)}
            />
            <span className="reports-control-label">Format</span>
            <Tabs tabs={FORMATS} value={format} onChange={(v) => setFormat(v as ExportFormat)} ariaLabel="File Format" />
          </div>
        </div>

        <div className="reports-groups">
          {QUICK_REPORTS.map((group) => (
            <div key={group.name}>
              <div className="reports-group-head">
                <div className="reports-group-name">{group.name}</div>
                {group.name === "Attendance" && rollCallLinked && (
                  <Switch label="Include Royal Roll Call" checked={withRollCall} onChange={setWithRollCall} />
                )}
              </div>
              <div className="reports-grid">
                {group.items.map((quick) => (
                  <div key={quick.name} className="reports-row">
                    <div className="reports-row-icon" aria-hidden="true">
                      <i className={`bi bi-${quick.icon}`} />
                    </div>
                    <div className="reports-row-text">
                      <div className="reports-row-name">{quick.name}</div>
                      <div className="reports-row-desc">{quick.desc}</div>
                    </div>
                    <SaveButton
                      size="sm"
                      variant="secondary"
                      icon="download"
                      disabled={busy !== null}
                      onClick={() => exportQuick(quick)}
                    >
                      {busy === quick.name ? "Exporting..." : "Export"}
                    </SaveButton>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <CustomReportBuilder
        clubs={filters.clubs}
        categories={filters.categories}
        gradClasses={filters.gradClasses}
        format={format}
        busy={busy}
        hourValueError={rateError}
        onExport={exportCustom}
      />
    </div>
  );
}
