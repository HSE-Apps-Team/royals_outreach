"use client";

// Admin home body: stat cards, Hours By Month, School Goal (with Edit School Goal) and the club
// and student leaderboards.

import { useState } from "react";
import Link from "next/link";
import BannerHeader from "@/app/components/bannerHeader";
import StatCard from "@/app/components/statCard";
import SectionHead from "@/app/components/sectionHead";
import ProgressRing from "@/app/components/progressRing";
import EmptyState from "@/app/components/emptyState";
import Switch from "@/app/components/switch";
import SaveButton from "@/app/components/saveButton";
import ModalShell from "@/app/components/ModalShell";
import Input from "@/app/components/input";
import "@/app/css/adminHome.css";
import { useToast } from "@/app/context/ToastContext";
import { saveSchoolGoal, setLeaderboardPublic, type AdminHome, type LeaderRow } from "@/actions/adminHome";
import { formatHours, formatNumber } from "@/lib/formatHours";
import { percent } from "@/lib/percent";

type AdminHomeUIProps = {
  adminName: string;
  home: AdminHome;
};

export default function AdminHomeUI({ adminName, home }: AdminHomeUIProps) {
  const { showToast } = useToast();
  const [goalOpen, setGoalOpen] = useState(false);
  const [isPublic, setIsPublic] = useState(home.leaderboardPublic);

  async function togglePublic(checked: boolean) {
    setIsPublic(checked);
    try {
      const result = await setLeaderboardPublic(checked);
      if (!result.success) throw new Error(result.error);
      showToast(checked ? "Club Leaderboard is on the public homepage." : "Club Leaderboard is hidden from the public homepage.");
    } catch {
      setIsPublic(!checked);
      showToast("Could not change the Club Leaderboard. Try again.", "danger");
    }
  }

  return (
    <div className="admin-home">
      <BannerHeader
        eyebrow="Admin"
        title={adminName ? `Welcome, ${adminName}!` : "Welcome!"}
        subtitle={`${home.schoolYear} School Year`}
      />

      {/* School totals for this school year */}
      <div className="admin-home-stats">
        <StatCard tone="solid" label="School Total" value={formatHours(home.totalHours)} icon="clock" />
        <StatCard label="School $ Impact" value={`$${formatNumber(home.dollarImpact)}`} icon="currency-dollar" />
        <StatCard label="Clubs" value={formatNumber(home.clubs)} icon="people" />
        <StatCard label="Students" value={formatNumber(home.students)} icon="person" />
      </div>

      <div className="admin-home-row">
        <section>
          <SectionHead>Hours By Month</SectionHead>
          <MonthChart months={home.months} />
        </section>

        <section>
          <SectionHead>School Goal</SectionHead>
          <SchoolGoal total={home.totalHours} goal={home.schoolGoal} onEdit={() => setGoalOpen(true)} />
        </section>
      </div>

      <div className="admin-home-row admin-home-row-even">
        <section>
          <SectionHead action={<Switch label="Public" checked={isPublic} onChange={togglePublic} />}>
            Club Leaderboard
          </SectionHead>
          <Leaderboard
            rows={home.clubLeaders}
            href={(id) => `/club/${id}`}
            empty="Clubs show up here once their hours are approved."
          />
        </section>

        <section>
          <SectionHead>Student Leaderboard</SectionHead>
          <Leaderboard rows={home.studentLeaders} empty="Students show up here once their hours are approved." />
        </section>
      </div>

      {goalOpen && (
        <EditGoalDialog
          goal={home.schoolGoal}
          onClose={() => setGoalOpen(false)}
          onSaved={() => {
            setGoalOpen(false);
            showToast("School goal saved.");
          }}
        />
      )}
    </div>
  );
}

//--------------------------------------------------------------------------------------//
//                                       Sections                                       //
//--------------------------------------------------------------------------------------//

// One series, so one color and no legend; this month is solid blue and earlier months light blue.
// Every bar has a tooltip, and the table underneath is what screen readers get.
function MonthChart({ months }: { months: AdminHome["months"] }) {
  const max = Math.max(0, ...months.map((m) => m.hours));
  const last = months.length - 1;

  return (
    <div className="admin-chart">
      <div className="admin-chart-plot" aria-hidden="true">
        {months.map((m, i) => (
          <div
            key={m.month}
            className={`admin-chart-col${i === last ? " admin-chart-col-current" : ""}`}
            title={`${m.label}: ${formatHours(m.hours)}`}
          >
            <div className="admin-chart-bar-area">
              {m.hours > 0 && <span className="admin-chart-value">{formatNumber(Math.round(m.hours))}</span>}
              <div className="admin-chart-bar" style={{ height: `${max ? (m.hours / max) * 100 : 0}%` }} />
            </div>
            <span className="admin-chart-label">{m.label}</span>
          </div>
        ))}
      </div>
      <table className="visually-hidden">
        <caption>Approved hours by month this school year</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Hours</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <td>{m.label}</td>
              <td>{formatHours(m.hours)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {max === 0 && <p className="admin-chart-empty">No approved hours yet this school year.</p>}
    </div>
  );
}

function SchoolGoal({ total, goal, onEdit }: { total: number; goal: number | null; onEdit: () => void }) {
  if (goal === null) {
    return (
      <EmptyState
        size="sm"
        icon="bullseye"
        message="No school goal yet. Set one to track this year's hours."
        action={
          <SaveButton size="sm" icon="plus-lg" onClick={onEdit}>
            Set School Goal
          </SaveButton>
        }
      />
    );
  }

  return (
    <div className="admin-goal">
      <ProgressRing value={total} goal={goal} size={190} label={`${percent(total, goal)}%`} sublabel="of goal" met={total >= goal} />
      <p className="admin-goal-line">
        {formatNumber(total)} of {formatHours(goal)}
      </p>
      <SaveButton size="sm" variant="secondary" icon="pencil" onClick={onEdit}>
        Edit School Goal
      </SaveButton>
    </div>
  );
}

// Borderless ranked rows; ties share a rank
function Leaderboard({ rows, href, empty }: { rows: LeaderRow[]; href?: (id: number) => string; empty: string }) {
  if (rows.length === 0) return <EmptyState size="sm" message={empty} />;

  return (
    <ol className="admin-home-list">
      {rows.map((r) => {
        const body = (
          <>
            <span className="admin-home-rank">{r.rank}</span>
            <span className="admin-home-list-name">{r.name}</span>
            <span className="admin-home-list-value">{formatHours(r.hours)}</span>
          </>
        );
        return (
          <li key={r.id} className="admin-home-list-row">
            {href ? (
              <Link href={href(r.id)} className="admin-home-rank-row admin-home-list-link">
                {body}
              </Link>
            ) : (
              <div className="admin-home-rank-row">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

//--------------------------------------------------------------------------------------//
//                                        Dialog                                        //
//--------------------------------------------------------------------------------------//

function EditGoalDialog({ goal, onClose, onSaved }: { goal: number | null; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(goal === null ? "" : String(goal));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const value = Number(draft);

  async function save() {
    setSaving(true);
    try {
      const result = await saveSchoolGoal(value);
      if (result.success) onSaved();
      else setError(result.error);
    } catch {
      setError("Could not save the goal. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      title={goal === null ? "Set School Goal" : "Edit School Goal"}
      width="480px"
      onClose={onClose}
      footer={
        <>
          <SaveButton variant="secondary" onClick={onClose}>
            Cancel
          </SaveButton>
          <SaveButton disabled={!draft.trim() || saving} onClick={save}>
            Save Goal
          </SaveButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() && !saving) void save();
        }}
      >
        <Input
          label="School Goal (Hours)"
          type="number"
          step={1}
          suffix="hrs"
          hint="Approved hours the whole school aims for this school year."
          value={draft}
          error={error || undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setError("");
          }}
        />
      </form>
    </ModalShell>
  );
}
