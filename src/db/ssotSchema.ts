import { pgTable, serial, integer, text, varchar, boolean, timestamp, jsonb, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ============================================================
//  HSE-SSOT (shared student database)
// ============================================================

// These tables live in the separate hse-ssot Neon project, which is owned and migrated by
// the HSE Admin App (src/lib/ssot/schema.js there). This file only mirrors them so Outreach
// gets typed queries through ssotDb (src/db/ssot.ts). Outreach must NEVER push or migrate
// this schema: it is left out of drizzle.config.ts on purpose, and the royals_outreach role
// could not change the tables anyway. When the Admin App changes a table, copy it here.
//
// Outreach code reads and writes students through src/lib/ssot.ts, not these tables directly.

// ---------------- roster_uploads ----------------
// One row per roster file applied in the Admin App.
export const rosterUploads = pgTable("roster_uploads", {
  id:                serial("id").primaryKey(),
  uploadedAt:        timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  uploadedBy:        text("uploaded_by").notNull(),
  fileName:          text("file_name").notNull(),
  rowCount:          integer("row_count").notNull().default(0),
  addedCount:        integer("added_count").notNull().default(0),
  updatedCount:      integer("updated_count").notNull().default(0),
  deactivatedCount:  integer("deactivated_count").notNull().default(0),
  reactivatedCount:  integer("reactivated_count").notNull().default(0),
}, (t) => [
  index("roster_uploads_uploaded_at_idx").on(t.uploadedAt),
]);

// ---------------- student_data ----------------
// The shared student list. Students are never deleted, only set inactive (graduated or left).
// student_id is exactly 6 digits as text (leading zeros kept); email is always lowercase.
export const studentData = pgTable("student_data", {
  studentId:    varchar("student_id", { length: 6 }).primaryKey(),
  fName:        text("f_name").notNull(),
  lName:        text("l_name").notNull(),
  email:        text("email").notNull(),
  gradYear:     integer("grad_year").notNull(),
  active:       boolean("active").notNull().default(true),
  source:       text("source").notNull().default("roster"), // 'roster' | 'manual'
  addedBy:      text("added_by"),
  addedAt:      timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  lastUploadId: integer("last_upload_id").references(() => rosterUploads.id, { onDelete: "set null" }),
}, (t) => [
  uniqueIndex("student_data_email_key").on(t.email),
  index("student_data_active_idx").on(t.active),
  check("student_data_id_6_digits", sql`${t.studentId} ~ '^[0-9]{6}$'`),
  check("student_data_email_lowercase", sql`${t.email} = lower(${t.email})`),
  check("student_data_source", sql`${t.source} in ('roster', 'manual')`),
]);

// ---------------- student_changes ----------------
// Changes other apps make to student_data, applied right away and queued for admin review.
// details holds old -> new values with snake_case keys, e.g. { "f_name": ["Jon", "John"] }.
export const studentChanges = pgTable("student_changes", {
  id:            serial("id").primaryKey(),
  studentId:     varchar("student_id", { length: 6 }).notNull().references(() => studentData.studentId, { onDelete: "restrict" }),
  action:        text("action").notNull(), // 'manual_add' | 'reactivate' | 'correction'
  changedBy:     text("changed_by").notNull(),
  app:           text("app").notNull(),
  changedAt:     timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  details:       jsonb("details").$type<Record<string, [unknown, unknown]>>().notNull().default(sql`'{}'::jsonb`),
  reviewedAt:    timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy:    text("reviewed_by"),
  reviewOutcome: text("review_outcome"), // 'approved' | 'edited' | 'reverted'
}, (t) => [
  index("student_changes_unreviewed_idx").on(t.changedAt).where(sql`${t.reviewedAt} is null`),
  index("student_changes_student_idx").on(t.studentId),
  check("student_changes_action", sql`${t.action} in ('manual_add', 'reactivate', 'correction')`),
  check("student_changes_outcome", sql`${t.reviewOutcome} is null or ${t.reviewOutcome} in ('approved', 'edited', 'reverted')`),
  check("student_changes_review_complete", sql`(${t.reviewedAt} is null) = (${t.reviewOutcome} is null)`),
]);

// ---------------- school_admin_data ----------------
// School administrators, who are Outreach's admins. admin_id is entered by hand in the Admin App.
export const schoolAdminData = pgTable("school_admin_data", {
  adminId: text("admin_id").primaryKey(),
  email:   text("email").notNull(), // lowercase, ends in @hse.k12.in.us
  fName:   text("f_name").notNull(),
  lName:   text("l_name").notNull(),
}, (t) => [
  uniqueIndex("school_admin_data_email_key").on(t.email),
  check("school_admin_data_email_domain", sql`${t.email} like '%@hse.k12.in.us'`),
]);

// ---------------- other_app_admin ----------------
// Admins of the apps built on the SSOT (not the school's main admins). Outreach can only read
// this table; it emails these people when image storage nears the free 10 GB limit.
export const otherAppAdmin = pgTable("other_app_admin", {
  id:     text("id").primaryKey(),
  email:  text("email").notNull(),
  fName:  text("f_name").notNull(),
  lName:  text("l_name").notNull(),
});
