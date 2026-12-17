"use client";

// Admin Reports UI: pick a report and filters, then download it as an Excel file built in the
// browser.

import { useMemo, useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import PageTitle from "@/app/components/pageTitle";
import SectionHead from "@/app/components/sectionHead";
import Tabs from "@/app/components/tabs";
import Select from "@/app/components/select";
import Input from "@/app/components/input";
import Checkbox from "@/app/components/checkbox";
import Switch from "@/app/components/switch";
import SaveButton from "@/app/components/saveButton";
import { useToast } from "@/app/context/ToastContext";
import { getAllTables, getAttendanceData, getGoalProgressByClub, getReportData, type ReportFilters } from "@/actions/reports";
import { buildAttendanceReport } from "@/lib/attendanceReports";
import { downloadSheets, type ExportFormat, type SheetData } from "@/lib/excel";
import {
  ALL_TIME,
  DATE_RANGES,
  DEFAULT_HOUR_VALUE,
  QUICK_REPORTS,
  REPORT_DEFS,
  REPORT_TYPES,
  STATUS_GROUPS,
  buildCustomReport,
  buildQuickReport,
  defaultColumns,
  goalProgressSheet,
  groupBysFor,
  reportContext,
  tableSheets,
  type CustomReport,
  type DateRange,
  type GroupBy,
  type QuickReport,
  type ReportType,
  type StatusGroup,
} from "@/lib/reports";
import { schoolToday } from "@/lib/schoolDate";
import "@/app/css/reports.css";

const FORMATS: ExportFormat[] = ["CSV", "Excel"];

const ALL = "all";

const DEFAULT_REPORT: CustomReport = {
  ...ALL_TIME,
  type: "Hours Log",
  range: "This School Year",
  statuses: ["Approved", "Pending"],
  columns: defaultColumns("Hours Log"),
};

const OPTIONS: { key: "totalsRow" | "dollarImpact" | "sheetPerClub" | "includeEmail"; label: string }[] = [
  { key: "totalsRow", label: "Include Totals Row" },
  { key: "dollarImpact", label: "Include $ Impact" },
  { key: "sheetPerClub", label: "Separate Sheet For Each Club" },
  { key: "includeEmail", label: "Include Student Email" },
];

const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

type ReportsUIProps = {
  filters: ReportFilters;
  /** Royal Roll Call's database is set up, so its attendance can be merged into the Attendance reports. */
  rollCallLinked?: boolean;
};

export default function ReportsUI({ filters, rollCallLinked = false }: ReportsUIProps) {
  const { showToast } = useToast();
  const [format, setFormat] = useState<ExportFormat>("CSV");
  const [hourValue, setHourValue] = useState(String(DEFAULT_HOUR_VALUE));
  const [report, setReport] = useState<CustomReport>(DEFAULT_REPORT);
  /** The report being exported, so its button shows progress and the rest wait. */
  const [busy, setBusy] = useState<string | null>(null);
  // Attendance reports are Royals Outreach only unless turned on
  const [withRollCall, setWithRollCall] = useState(false);

  const def = REPORT_DEFS[report.type];
  const rate = Number(hourValue);
  const rateError =
    hourValue.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 10000 ? "Enter a dollar amount." : undefined;
  const hasEmail = def.columns.some((c) => c.label === "Email");

  const update = (change: Partial<CustomReport>) => setReport((prev) => ({ ...prev, ...change }));

  //--------------------------------------------------------------------------------------//
  //                                       Filters                                        //
  //--------------------------------------------------------------------------------------//

  // Category names in the picked club, or every name once across all clubs
  const categoryOptions = useMemo(() => {
    const names = filters.categories
      .filter((c) => report.clubId === null || c.clubId === report.clubId)
      .map((c) => c.name)
      .filter((name) => name);
    const unique = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()].sort((a, b) => a.localeCompare(b));
    return [{ value: ALL, label: "All Categories" }, ...unique.map((n) => ({ value: n, label: n }))];
  }, [filters.categories, report.clubId]);

  const changeType = (type: ReportType) =>
    update({
      type,
      columns: defaultColumns(type),
      groupBy: groupBysFor(type).includes(report.groupBy) ? report.groupBy : "None",
    });

  const changeClub = (value: string) => {
    const clubId = value === ALL ? null : Number(value);
    // Keep the category only if the new club has one by that name
    const keepsCategory =
      report.category === null ||
      filters.categories.some(
        (c) => (clubId === null || c.clubId === clubId) && c.name.toLowerCase() === report.category!.toLowerCase(),
      );
    update({ clubId, category: keepsCategory ? report.category : null });
  };

  const toggleStatus = (status: StatusGroup, on: boolean) =>
    update({ statuses: STATUS_GROUPS.filter((s) => (s === status ? on : report.statuses.includes(s))) });

  const toggleColumn = (label: string, on: boolean) =>
    update({
      columns: def.columns
        .map((c) => c.label)
        .filter((l) => (l === label ? on : report.columns.includes(l))),
    });

  //--------------------------------------------------------------------------------------//
  //                                       Summary                                        //
  //--------------------------------------------------------------------------------------//

  const clubLabel = filters.clubs.find((c) => c.clubId === report.clubId)?.clubName ?? "All Clubs";
  const rangeLabel =
    report.range === "Custom Range" ? `${report.from || "…"} to ${report.to || "…"}` : report.range;
  const reportName = `${report.type}${report.groupBy !== "None" ? ` By ${report.groupBy}` : ""}`;
  const summary = [
    clubLabel,
    report.category ?? "All Categories",
    rangeLabel,
    report.gradClass === null ? "All Classes" : `Class Of ${report.gradClass}`,
    ...(def.usesStatus ? [report.statuses.length ? report.statuses.join(", ") : "No Status"] : []),
    `${report.columns.length + (report.includeEmail && hasEmail ? 1 : 0)} Columns`,
  ].join(" · ");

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

  const exportCustom = () => {
    if ((def.usesStatus && report.statuses.length === 0) || report.columns.length === 0) {
      showToast("Select at least one status and one column.", "warning");
      return;
    }
    if (report.range === "Custom Range") {
      if (!report.from && !report.to) {
        showToast("Pick a From or To date for the custom range.", "warning");
        return;
      }
      if (report.from && report.to && report.from > report.to) {
        showToast("The From date must be on or before the To date.", "warning");
        return;
      }
    }
    if ((report.dollarImpact || report.columns.includes("$ Value")) && rateError) {
      showToast("Enter a dollar value per hour first.", "warning");
      return;
    }

    void runExport(reportName, async () => {
      const built = buildCustomReport(report, reportContext(await getReportData(), rate), reportName);
      if (built.dataRows === 0) {
        showToast("Nothing matches these filters.", "warning");
        return null;
      }
      return built.sheets;
    });
  };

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

      {/* Custom report */}
      <section>
        <SectionHead>Custom Report</SectionHead>
        <div className="reports-custom">
          <div className="reports-fields">
            <div>
              <Select
                label="Report Type"
                options={options(REPORT_TYPES)}
                value={report.type}
                onChange={(e) => changeType(e.target.value as ReportType)}
              />
            </div>
            <div>
              <Select
                label="Group By"
                options={options(groupBysFor(report.type))}
                value={report.groupBy}
                onChange={(e) => update({ groupBy: e.target.value as GroupBy })}
              />
            </div>
            <div>
              <Select
                label="Club"
                options={[
                  { value: ALL, label: "All Clubs" },
                  ...filters.clubs.map((c) => ({ value: String(c.clubId), label: c.clubName })),
                ]}
                value={report.clubId === null ? ALL : String(report.clubId)}
                onChange={(e) => changeClub(e.target.value)}
              />
            </div>
            <div>
              <Select
                label="Category"
                options={categoryOptions}
                value={report.category ?? ALL}
                onChange={(e) => update({ category: e.target.value === ALL ? null : e.target.value })}
              />
            </div>
            <div>
              <Select
                label="Date Range"
                options={options(DATE_RANGES)}
                value={report.range}
                hint={
                  report.range !== "All Time" && def.source === "hours"
                    ? "Hours added by a club have no date, so only All Time includes them."
                    : undefined
                }
                onChange={(e) => update({ range: e.target.value as DateRange })}
              />
            </div>
            <div>
              <Select
                label="Grad Class"
                options={[
                  { value: ALL, label: "All Classes" },
                  ...filters.gradClasses.map((g) => ({ value: String(g), label: `Class Of ${g}` })),
                ]}
                value={report.gradClass === null ? ALL : String(report.gradClass)}
                onChange={(e) => update({ gradClass: e.target.value === ALL ? null : Number(e.target.value) })}
              />
            </div>
            {report.range === "Custom Range" && (
              <>
                <div>
                  <Input label="From" type="date" value={report.from} onChange={(e) => update({ from: e.target.value })} />
                </div>
                <div>
                  <Input label="To" type="date" value={report.to} onChange={(e) => update({ to: e.target.value })} />
                </div>
              </>
            )}
          </div>

          <div className={`reports-pickers ${def.usesStatus ? "" : "reports-pickers-columns-only"}`.trim()}>
            {def.usesStatus && (
              <div className="reports-picker">
                <span className="reports-picker-label">Request Status</span>
                {STATUS_GROUPS.map((status) => (
                  <Checkbox
                    key={status}
                    label={status}
                    checked={report.statuses.includes(status)}
                    onChange={(on) => toggleStatus(status, on)}
                  />
                ))}
              </div>
            )}
            <div className="reports-picker">
              <span className="reports-picker-label">Columns</span>
              <div className="reports-columns">
                {def.columns
                  .filter((c) => c.label !== "Email")
                  .map((c) => (
                    <Checkbox
                      key={c.label}
                      label={c.label}
                      checked={report.columns.includes(c.label)}
                      onChange={(on) => toggleColumn(c.label, on)}
                    />
                  ))}
              </div>
            </div>
          </div>

          <div className="reports-picker reports-options">
            <span className="reports-picker-label">Options</span>
            {OPTIONS.filter((o) => o.key !== "includeEmail" || hasEmail).map((o) => (
              <Switch key={o.key} label={o.label} checked={report[o.key]} onChange={(on) => update({ [o.key]: on })} />
            ))}
          </div>

          <div className="reports-footer">
            <div className="reports-footer-text">
              <div className="reports-footer-title">
                {reportName} · {format}
              </div>
              <div className="reports-footer-summary">{summary}</div>
            </div>
            <div className="reports-footer-actions">
              <SaveButton variant="secondary" disabled={busy !== null} onClick={() => setReport(DEFAULT_REPORT)}>
                Reset
              </SaveButton>
              <SaveButton icon="download" disabled={busy !== null} onClick={exportCustom}>
                {busy === reportName ? "Exporting..." : "Export Report"}
              </SaveButton>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
