"use client";

// Custom Report form: report type, filters, statuses, columns and options, with the export bar.
// Used school-wide on admin Reports and for one club on the club Export page; the parent fetches
// the data and downloads the file.

import { useMemo, useState } from "react";
import SectionHead from "./sectionHead";
import Select from "./select";
import Input from "./input";
import Checkbox from "./checkbox";
import Switch from "./switch";
import SaveButton from "./saveButton";
import { useToast } from "@/app/context/ToastContext";
import type { ReportClub } from "@/actions/reports";
import type { ExportFormat } from "@/lib/excel";
import {
  ALL_TIME,
  DATE_RANGES,
  REPORT_DEFS,
  REPORT_TYPES,
  STATUS_GROUPS,
  defaultColumns,
  groupBysFor,
  type CustomReport,
  type DateRange,
  type GroupBy,
  type ReportType,
  type StatusGroup,
} from "@/lib/reports";
import "@/app/css/reports.css";

const ALL = "all";

type OptionKey = "totalsRow" | "dollarImpact" | "sheetPerClub" | "includeEmail";

const OPTIONS: { key: OptionKey; label: string }[] = [
  { key: "totalsRow", label: "Include Totals Row" },
  { key: "dollarImpact", label: "Include $ Impact" },
  { key: "sheetPerClub", label: "Separate Sheet For Each Club" },
  { key: "includeEmail", label: "Include Student Email" },
];

// What one club's report leaves out: everything that compares or names clubs, and dollar values
const CLUB_HIDDEN_TYPES: ReportType[] = ["Club Summary"];
const CLUB_HIDDEN_GROUPS: GroupBy[] = ["Club"];
const CLUB_HIDDEN_COLUMNS = ["Club", "Clubs", "Staff Sponsors", "$ Value"];
const CLUB_HIDDEN_OPTIONS: OptionKey[] = ["dollarImpact", "sheetPerClub"];

const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

type CustomReportBuilderProps = {
  /** Clubs to pick from (admin). Leave out with `clubId` for one club's report. */
  clubs?: ReportClub[];
  /** The one club this report covers: no Club picker and nothing that compares clubs. */
  clubId?: number;
  /** Category names by club, for the Category filter. */
  categories: { clubId: number; name: string }[];
  gradClasses: number[];
  format: ExportFormat;
  /** The export running, if any; the buttons wait for it. */
  busy: string | null;
  /** Set when the dollar value per hour is invalid, so $ columns and $ Impact can't export. */
  hourValueError?: string;
  /** Called with a valid report and its name ("Student Summary By Month"). */
  onExport: (report: CustomReport, name: string) => void;
};

export default function CustomReportBuilder({
  clubs,
  clubId,
  categories,
  gradClasses,
  format,
  busy,
  hourValueError,
  onExport,
}: CustomReportBuilderProps) {
  const { showToast } = useToast();
  const oneClub = clubId !== undefined;

  const columnsFor = (type: ReportType) =>
    defaultColumns(type).filter((c) => !oneClub || !CLUB_HIDDEN_COLUMNS.includes(c));

  const initial: CustomReport = {
    ...ALL_TIME,
    clubId: clubId ?? null,
    type: "Hours Log",
    range: "This School Year",
    statuses: ["Approved", "Pending"],
    columns: columnsFor("Hours Log"),
  };
  const [report, setReport] = useState<CustomReport>(initial);

  const def = REPORT_DEFS[report.type];
  const hasEmail = def.columns.some((c) => c.label === "Email");
  const reportTypes = REPORT_TYPES.filter((t) => !oneClub || !CLUB_HIDDEN_TYPES.includes(t));
  const groupBys = groupBysFor(report.type).filter((g) => !oneClub || !CLUB_HIDDEN_GROUPS.includes(g));
  const columnChoices = def.columns.filter((c) => c.label !== "Email" && (!oneClub || !CLUB_HIDDEN_COLUMNS.includes(c.label)));
  const optionChoices = OPTIONS.filter(
    (o) => (o.key !== "includeEmail" || hasEmail) && (!oneClub || !CLUB_HIDDEN_OPTIONS.includes(o.key)),
  );

  const update = (change: Partial<CustomReport>) => setReport((prev) => ({ ...prev, ...change }));

  //--------------------------------------------------------------------------------------//
  //                                       Filters                                        //
  //--------------------------------------------------------------------------------------//

  // Category names in the picked club, or every name once across all clubs
  const categoryOptions = useMemo(() => {
    const names = categories
      .filter((c) => report.clubId === null || c.clubId === report.clubId)
      .map((c) => c.name)
      .filter((name) => name);
    const unique = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()].sort((a, b) => a.localeCompare(b));
    return [{ value: ALL, label: "All Categories" }, ...unique.map((n) => ({ value: n, label: n }))];
  }, [categories, report.clubId]);

  const changeType = (type: ReportType) =>
    update({
      type,
      columns: columnsFor(type),
      groupBy: groupBysFor(type).includes(report.groupBy) ? report.groupBy : "None",
    });

  const changeClub = (value: string) => {
    const picked = value === ALL ? null : Number(value);
    // Keep the category only if the new club has one by that name
    const keepsCategory =
      report.category === null ||
      categories.some(
        (c) => (picked === null || c.clubId === picked) && c.name.toLowerCase() === report.category!.toLowerCase(),
      );
    update({ clubId: picked, category: keepsCategory ? report.category : null });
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

  const clubLabel = clubs?.find((c) => c.clubId === report.clubId)?.clubName ?? "All Clubs";
  const rangeLabel =
    report.range === "Custom Range" ? `${report.from || "…"} to ${report.to || "…"}` : report.range;
  const reportName = `${report.type}${report.groupBy !== "None" ? ` By ${report.groupBy}` : ""}`;
  const summary = [
    ...(oneClub ? [] : [clubLabel]),
    report.category ?? "All Categories",
    rangeLabel,
    report.gradClass === null ? "All Classes" : `Class Of ${report.gradClass}`,
    ...(def.usesStatus ? [report.statuses.length ? report.statuses.join(", ") : "No Status"] : []),
    `${report.columns.length + (report.includeEmail && hasEmail ? 1 : 0)} Columns`,
  ].join(" · ");

  //--------------------------------------------------------------------------------------//
  //                                        Export                                        //
  //--------------------------------------------------------------------------------------//

  const exportReport = () => {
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
    if ((report.dollarImpact || report.columns.includes("$ Value")) && hourValueError) {
      showToast("Enter a dollar value per hour first.", "warning");
      return;
    }
    onExport(report, reportName);
  };

  //--------------------------------------------------------------------------------------//
  //                                        Render                                        //
  //--------------------------------------------------------------------------------------//

  return (
    <section>
      <SectionHead>Custom Report</SectionHead>
      <div className="reports-custom">
        <div className="reports-fields">
          <div>
            <Select
              label="Report Type"
              options={options(reportTypes)}
              value={report.type}
              onChange={(e) => changeType(e.target.value as ReportType)}
            />
          </div>
          <div>
            <Select
              label="Group By"
              options={options(groupBys)}
              value={report.groupBy}
              onChange={(e) => update({ groupBy: e.target.value as GroupBy })}
            />
          </div>
          {!oneClub && (
            <div>
              <Select
                label="Club"
                options={[
                  { value: ALL, label: "All Clubs" },
                  ...(clubs ?? []).map((c) => ({ value: String(c.clubId), label: c.clubName })),
                ]}
                value={report.clubId === null ? ALL : String(report.clubId)}
                onChange={(e) => changeClub(e.target.value)}
              />
            </div>
          )}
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
                ...gradClasses.map((g) => ({ value: String(g), label: `Class Of ${g}` })),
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
              {columnChoices.map((c) => (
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
          {optionChoices.map((o) => (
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
            <SaveButton variant="secondary" disabled={busy !== null} onClick={() => setReport(initial)}>
              Reset
            </SaveButton>
            <SaveButton icon="download" disabled={busy !== null} onClick={exportReport}>
              {busy === reportName ? "Exporting..." : "Export Report"}
            </SaveButton>
          </div>
        </div>
      </div>
    </section>
  );
}
