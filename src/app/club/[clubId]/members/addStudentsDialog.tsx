"use client";

// Add Students dialog: search, paste a list or upload a spreadsheet, review matches, then add the
// students to the club.

import { useEffect, useRef, useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import ModalShell from "@/app/components/ModalShell";
import Tabs from "@/app/components/tabs";
import Input from "@/app/components/input";
import SaveButton from "@/app/components/saveButton";
import "@/app/css/club.css";
import { downloadSheet, readSheet } from "@/lib/excel";
import { fullName } from "@/lib/personName";
import { plural } from "@/lib/plural";
import { STUDENT_EMAIL_DOMAIN } from "@/lib/studentEmail";

import type {
  AddStudentsResult,
  CheckNewStudentResult,
  CheckedStudent,
  IncomingStudent,
  ListedStudent,
  NewStudentForm,
  StudentListInfo,
  StudentReview,
  StudentSearchResult,
} from "@/actions/members";

type AddStudentsDialogProps = {
  studentList: StudentListInfo;
  onAdd: (students: IncomingStudent[]) => Promise<AddStudentsResult>;
  onSearch: (query: string) => Promise<StudentSearchResult[]>;
  onCheckNew: (student: NewStudentForm) => Promise<CheckNewStudentResult>;
  onAddNew: (student: NewStudentForm) => Promise<AddStudentsResult>;
  onReactivate: (studentId: number) => Promise<AddStudentsResult>;
  onClose: () => void;
};

type NotFoundReview = Extract<StudentReview, { kind: "notFound" }>;
type InactiveReview = Extract<StudentReview, { kind: "inactive" }>;
type AmbiguousReview = Extract<StudentReview, { kind: "ambiguous" }>;

// Search waits this long after the last key press before asking the server
const SEARCH_DELAY_MS = 250;
const SEARCH_MIN_LENGTH = 2;

const NAME_WARNING =
  "Matching by name isn't recommended. Two students can share a name, and names are easy to misspell. Use student IDs or emails when you can.";

type Step =
  | { name: "entry" }
  | { name: "review" }
  | { name: "form"; item: NotFoundReview; form: NewStudentForm }
  | {
      name: "confirm";
      item: NotFoundReview;
      form: NewStudentForm;
      student: CheckedStudent;
      sameName: ListedStudent[];
    }
  | { name: "reactivate"; item: InactiveReview };

type Field = keyof NewStudentForm;

// Upload columns in template order
const FIELDS: Field[] = ["studentId", "fName", "lName", "email", "gradClass"];
const TEMPLATE_HEADERS = [
  "Student ID",
  "First Name",
  "Last Name",
  "Email",
  "Grad Class",
];

// Accepted spellings of each upload column, compared lowercase with spaces and symbols removed
const HEADER_ALIASES: Record<Field, string[]> = {
  studentId: ["studentid", "id", "studentnumber"],
  fName: ["firstname", "fname", "first"],
  lName: ["lastname", "lname", "last"],
  email: ["email", "emailaddress", "studentemail"],
  gradClass: ["gradclass", "graduationyear", "gradyear", "classof", "class"],
};

const normalizeHeader = (header: string) =>
  header.toLowerCase().replace(/[^a-z]/g, "");

// A typed or pasted value: digits are a student ID, anything else an email
const toIncoming = (token: string): IncomingStudent =>
  /^\d+$/.test(token) ? { studentId: token } : { email: token };

// One pasted name per line: "First Last", "Last, First", or two columns copied from Excel
const toNamed = (line: string): IncomingStudent | null => {
  const text = line.trim();
  if (!text) return null;
  if (text.includes("\t")) {
    const [fName, lName] = text.split("\t").map((part) => part.trim());
    return { fName, lName };
  }
  if (text.includes(",")) {
    const [lName, ...first] = text.split(",").map((part) => part.trim());
    return { fName: first.join(" "), lName };
  }
  return { name: text };
};

// What the new student form starts with when a search found nobody
const formFromSearch = (query: string): NewStudentForm => {
  const text = query.trim().replace(/\s+/g, " ");
  if (/^\d+$/.test(text))
    return { studentId: text, fName: "", lName: "", email: "", gradClass: "" };
  if (text.includes("@"))
    return { studentId: "", fName: "", lName: "", email: text, gradClass: "" };
  const [fName, ...rest] = text.split(" ");
  return { studentId: "", fName, lName: rest.join(" "), email: "", gradClass: "" };
};

// Maps sheet rows onto IncomingStudent. Only a Student ID or Email column is required; the
// server reports bad values by row.
function parseSheetRows(rows: Record<string, unknown>[]): {
  students: IncomingStudent[];
  errors: string[];
} {
  if (rows.length === 0)
    return { students: [], errors: ["The file has no rows."] };

  const columnFor: Partial<Record<Field, string>> = {};
  const headers = Object.keys(rows[0]);
  FIELDS.forEach((field) => {
    const header = headers.find((h) =>
      HEADER_ALIASES[field].includes(normalizeHeader(h)),
    );
    if (header) columnFor[field] = header;
  });
  if (
    !columnFor.studentId &&
    !columnFor.email &&
    !(columnFor.fName && columnFor.lName)
  )
    return {
      students: [],
      errors: [
        "The file needs a Student ID or Email column, or First Name and Last Name columns.",
      ],
    };

  const students = rows
    .map((row) =>
      Object.fromEntries(
        FIELDS.map((f) => [
          f,
          columnFor[f] ? String(row[columnFor[f]] ?? "").trim() : "",
        ]),
      ) as NewStudentForm,
    )
    .filter((cells) => FIELDS.some((f) => cells[f]));

  return {
    students,
    errors: students.length === 0 ? ["The file has no student rows."] : [],
  };
}

function StudentLine({ student }: { student: ListedStudent }) {
  return (
    <span className="members-review-match-text">
      <span className="members-review-match-name">{fullName(student)}</span>
      <span className="club-muted-line">
        {" "}
        · ID {student.studentId} · Class Of {student.gradClass}
        {!student.active && " · Left School"}
      </span>
    </span>
  );
}

export default function AddStudentsDialog({
  studentList,
  onAdd,
  onSearch,
  onCheckNew,
  onAddNew,
  onReactivate,
  onClose,
}: AddStudentsDialogProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState("one");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<{
    query: string;
    results: StudentSearchResult[];
    failed: boolean;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestSearch = useRef("");
  const [paste, setPaste] = useState("");
  const [names, setNames] = useState("");
  const [upload, setUpload] = useState<{
    fileName: string;
    students: IncomingStudent[];
  } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [review, setReview] = useState<StudentReview[]>([]);
  const [step, setStep] = useState<Step>({ name: "entry" });
  const [busy, setBusy] = useState(false);

  // Stop a pending search when the dialog closes
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  const { canAddStudents, uploadedOn } = studentList;
  const listName = uploadedOn
    ? `the student list uploaded on ${uploadedOn}`
    : "the student list";

  // Runs a server call, disabling the buttons until it finishes
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      setErrors(["Something went wrong. Please try again."]);
    } finally {
      setBusy(false);
    }
  };

  // Shows what is left to check after a result. `resolved` is the student it settled.
  const applyResult = (result: AddStudentsResult, resolved?: string) => {
    const next = [
      ...review.filter(
        (r) =>
          r.key !== resolved && !result.review.some((n) => n.key === r.key),
      ),
      ...result.review,
    ];
    setReview(next);
    setErrors(result.errors);
    if (next.length === 0 && result.errors.length === 0) onClose();
    else setStep(next.length > 0 ? { name: "review" } : { name: "entry" });
  };

  const skip = (key: string) => {
    const next = review.filter((r) => r.key !== key);
    setReview(next);
    if (next.length === 0) onClose();
  };

  const submit = (students: IncomingStudent[]) =>
    run(async () => {
      applyResult(await onAdd(students));
      setUpload(null);
    });

  // Search-as-you-type: waits for a pause in typing, and only shows the latest query's results
  const handleSearch = (value: string) => {
    setQuery(value);
    clearTimeout(searchTimer.current);
    const text = value.trim();
    latestSearch.current = text;
    if (text.length < SEARCH_MIN_LENGTH) {
      setSearch(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      let results: StudentSearchResult[] = [];
      let failed = false;
      try {
        results = await onSearch(text);
      } catch {
        failed = true;
      }
      if (latestSearch.current !== text) return;
      setSearch({ query: text, results, failed });
      setSearching(false);
    }, SEARCH_DELAY_MS);
  };

  const addFromSearch = (student: ListedStudent) =>
    submit([{ studentId: student.studentId }]);

  const handleMatchNames = () => {
    const students = names
      .split(/\r?\n/)
      .map(toNamed)
      .filter((s): s is IncomingStudent => s !== null);
    if (students.length > 0) submit(students);
  };

  const handleAddPasted = () => {
    const tokens = [...new Set(paste.split(/[\s,;]+/).filter(Boolean))];
    if (tokens.length === 0) return;
    submit(tokens.map(toIncoming));
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = parseSheetRows(await readSheet(file));
      setErrors(parsed.errors);
      setUpload(
        parsed.students.length > 0
          ? { fileName: file.name, students: parsed.students }
          : null,
      );
    } catch {
      setErrors([
        "Could not read that file. Upload an .xlsx, .xls or .csv file.",
      ]);
      setUpload(null);
    }
  };

  // Picks a student from the list instead of the one that was typed
  const pick = (item: { key: string }, student: ListedStudent) =>
    run(async () =>
      applyResult(await onAdd([{ studentId: student.studentId }]), item.key),
    );

  const checkForm = (item: NotFoundReview, form: NewStudentForm) =>
    run(async () => {
      const result = await onCheckNew(form);
      if (!result.ok) {
        setErrors(result.errors);
        return;
      }
      setErrors([]);
      setStep({
        name: "confirm",
        item,
        form,
        student: result.student,
        sameName: result.sameName,
      });
    });

  const addNew = (item: NotFoundReview, form: NewStudentForm) =>
    run(async () => {
      const result = await onAddNew(form);
      const settled =
        result.added + result.reactivated + result.alreadyMembers > 0 ||
        result.review.length > 0;
      if (!settled) {
        // Back to the form so the details can be fixed
        setErrors(result.errors);
        setStep({ name: "form", item, form });
        return;
      }
      applyResult(result, item.key);
    });

  const reactivate = (item: InactiveReview) =>
    run(async () =>
      applyResult(await onReactivate(item.student.studentId), item.key),
    );

  //--------------------------------------------------------------------------------------//
  //                                        Steps                                         //
  //--------------------------------------------------------------------------------------//

  const searchResults = (() => {
    if (query.trim().length < SEARCH_MIN_LENGTH) {
      return (
        <p className="club-muted-line">
          Type at least 2 letters or numbers of a name, student ID or email.
        </p>
      );
    }
    if (!search) {
      return <p className="club-muted-line">Searching…</p>;
    }
    if (search.failed) {
      return (
        <p className="club-muted-line">
          Couldn&apos;t search the student list. Please try again.
        </p>
      );
    }
    if (search.results.length === 0) {
      return (
        <div className="members-review-question">
          <span>
            {searching ? "Searching… " : ""}No students on {listName} match
            &ldquo;{search.query}&rdquo;.
          </span>
          {canAddStudents && (
            <div className="members-review-actions">
              <SaveButton
                size="sm"
                icon="person-plus"
                disabled={busy}
                onClick={() => {
                  const form = formFromSearch(search.query);
                  setErrors([]);
                  setStep({
                    name: "form",
                    item: {
                      kind: "notFound",
                      key: `search:${search.query.toLowerCase()}`,
                      label: search.query,
                      form,
                      nearMatches: [],
                    },
                    form,
                  });
                }}
              >
                Add A New Student
              </SaveButton>
            </div>
          )}
        </div>
      );
    }
    return (
      <div
        className="members-review-matches members-search-results"
        aria-busy={searching}
      >
        {search.results.map(({ student, isMember }) => (
          <div key={student.studentId} className="members-review-match">
            <StudentLine student={student} />
            {isMember ? (
              <span className="club-muted-line">Already A Member</span>
            ) : student.active ? (
              <SaveButton
                size="sm"
                variant="secondary"
                icon="person-plus"
                disabled={busy}
                onClick={() => addFromSearch(student)}
              >
                Add
              </SaveButton>
            ) : canAddStudents ? (
              <SaveButton
                size="sm"
                variant="secondary"
                icon="arrow-counterclockwise"
                disabled={busy}
                onClick={() => {
                  setErrors([]);
                  setStep({
                    name: "reactivate",
                    item: { kind: "inactive", key: `id:${student.studentId}`, student },
                  });
                }}
              >
                Reactivate
              </SaveButton>
            ) : (
              <span className="club-muted-line">Ask a staff sponsor</span>
            )}
          </div>
        ))}
      </div>
    );
  })();

  const entryBody = (
    <>
      <Tabs
        tabs={[
          { value: "one", label: "Search" },
          { value: "paste", label: "Paste A List" },
          { value: "names", label: "Match By Name" },
          { value: "upload", label: "Upload Excel" },
        ]}
        value={tab}
        onChange={(value) => {
          setTab(value);
          setErrors([]);
        }}
        ariaLabel="How to add students"
      />

      {tab === "one" && (
        /* Search the student list as you type */
        <div className="members-search">
          <Input
            label="Search The Student List"
            icon="search"
            placeholder="Name, student ID or email"
            value={query}
            onChange={(e) => handleSearch(e.target.value)}
          />
          {searchResults}
        </div>
      )}

      {tab === "paste" && (
        /* Pasted list */
        <Input
          label="Student IDs Or Emails"
          multiline
          rows={5}
          placeholder={`304512, klopez@${STUDENT_EMAIL_DOMAIN}, 304530`}
          hint="Separate with commas, spaces or new lines."
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
        />
      )}

      {tab === "names" && (
        /* Pasted names */
        <>
          <p className="members-name-warning">
            <i className="bi bi-exclamation-triangle" aria-hidden="true" />
            {NAME_WARNING}
          </p>
          <Input
            label="Student Names"
            multiline
            rows={5}
            placeholder={"Aang Smith\nLopez, Katara"}
            hint="One student per line: First Last, or Last, First. Two columns copied from Excel work too."
            value={names}
            onChange={(e) => setNames(e.target.value)}
          />
        </>
      )}

      {tab === "upload" && (
        /* Excel upload */
        <div className="members-upload">
          <p className="club-muted-line">
            Upload an Excel or CSV file with a Student ID or Email column.
            First Name, Last Name and Grad Class are only used for students
            who aren&apos;t on the student list yet. A file with only First
            Name and Last Name columns is matched by name, which isn&apos;t
            recommended.
          </p>
          <div className="members-upload-buttons">
            <SaveButton
              variant="dashed"
              icon="file-earmark-arrow-up"
              onClick={() => fileRef.current?.click()}
            >
              Choose File
            </SaveButton>
            <SaveButton
              variant="ghost"
              icon="download"
              onClick={() =>
                downloadSheet(
                  [],
                  "Member Upload Template.xlsx",
                  TEMPLATE_HEADERS,
                )
              }
            >
              Download Template
            </SaveButton>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            hidden
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              // Let the same file be picked again after fixing it
              e.target.value = "";
            }}
          />
          {upload && (
            <div className="members-upload-file">
              <i
                className="bi bi-file-earmark-spreadsheet"
                aria-hidden="true"
              />
              {upload.fileName} · {plural(upload.students.length, "student")}{" "}
              found
            </div>
          )}
        </div>
      )}
    </>
  );

  const notFoundItem = (item: NotFoundReview) => (
    <div key={item.key} className="members-review-item">
      <p className="members-review-title">
        {item.label} was not found in {listName}.
      </p>

      {/* Likely typos */}
      {item.nearMatches.length > 0 && (
        <div className="members-review-matches">
          <span className="club-muted-line">
            Did you mean one of these students?
          </span>
          {item.nearMatches.map((s) => (
            <div key={s.studentId} className="members-review-match">
              <StudentLine student={s} />
              <SaveButton
                size="sm"
                variant="secondary"
                icon="person-plus"
                disabled={busy}
                onClick={() => pick(item, s)}
              >
                Add This Student
              </SaveButton>
            </div>
          ))}
        </div>
      )}

      {canAddStudents ? (
        <div className="members-review-question">
          <span>
            {item.nearMatches.length > 0 && "None of these? "}
            {uploadedOn
              ? "Did this student join the school after that?"
              : "Is this a new student at the school?"}
          </span>
          <div className="members-review-actions">
            <SaveButton size="sm" variant="ghost" onClick={() => skip(item.key)}>
              Skip
            </SaveButton>
            <SaveButton
              size="sm"
              icon="person-plus"
              disabled={busy}
              onClick={() => {
                setErrors([]);
                setStep({ name: "form", item, form: item.form });
              }}
            >
              Yes, Add New Student
            </SaveButton>
          </div>
        </div>
      ) : (
        <div className="members-review-question">
          <span className="club-muted-line">
            Ask a staff sponsor to add this student to the student list.
          </span>
          <div className="members-review-actions">
            <SaveButton size="sm" variant="ghost" onClick={() => skip(item.key)}>
              Skip
            </SaveButton>
          </div>
        </div>
      )}
    </div>
  );

  const ambiguousItem = (item: AmbiguousReview) => {
    const leftSchool = item.candidates.every((s) => !s.active);
    return (
      <div key={item.key} className="members-review-item">
        <p className="members-review-title">
          {item.candidates.length} students
          {leftSchool ? " who left school" : ""} are named {item.name}. Which
          one did you mean?
        </p>
        <p className="members-name-warning">
          <i className="bi bi-exclamation-triangle" aria-hidden="true" />
          {NAME_WARNING}
        </p>
        <div className="members-review-matches">
          {item.candidates.map((s) => (
            <div key={s.studentId} className="members-review-match">
              <span className="members-review-match-text">
                <span className="members-review-match-name">
                  {fullName(s)}
                </span>
                <span className="club-muted-line">
                  {" "}
                  · ID {s.studentId} · Class Of {s.gradClass} · {s.email}
                  {!s.active && " · Left School"}
                </span>
              </span>
              {s.active ? (
                <SaveButton
                  size="sm"
                  variant="secondary"
                  icon="person-plus"
                  disabled={busy}
                  onClick={() => pick(item, s)}
                >
                  Add This Student
                </SaveButton>
              ) : (
                canAddStudents && (
                  <SaveButton
                    size="sm"
                    variant="secondary"
                    icon="arrow-counterclockwise"
                    disabled={busy}
                    onClick={() => {
                      setErrors([]);
                      setStep({
                        name: "reactivate",
                        item: { kind: "inactive", key: item.key, student: s },
                      });
                    }}
                  >
                    Reactivate
                  </SaveButton>
                )
              )}
            </div>
          ))}
        </div>
        <div className="members-review-question">
          {leftSchool && !canAddStudents && (
            <span className="club-muted-line">
              Ask a staff sponsor to reactivate this student.
            </span>
          )}
          <div className="members-review-actions">
            <SaveButton size="sm" variant="ghost" onClick={() => skip(item.key)}>
              Skip
            </SaveButton>
          </div>
        </div>
      </div>
    );
  };

  const inactiveItem = (item: InactiveReview) => (
    <div key={item.key} className="members-review-item">
      <p className="members-review-title">
        {fullName(item.student)} ({item.student.studentId}) isn&apos;t on the
        current student list
        {uploadedOn ? ` (uploaded ${uploadedOn})` : ""}. They may have
        graduated or left.
      </p>
      <div className="members-review-question">
        {!canAddStudents && (
          <span className="club-muted-line">
            Ask a staff sponsor to reactivate this student.
          </span>
        )}
        <div className="members-review-actions">
          <SaveButton size="sm" variant="ghost" onClick={() => skip(item.key)}>
            Skip
          </SaveButton>
          {canAddStudents && (
            <SaveButton
              size="sm"
              variant="secondary"
              icon="arrow-counterclockwise"
              disabled={busy}
              onClick={() => {
                setErrors([]);
                setStep({ name: "reactivate", item });
              }}
            >
              Reactivate
            </SaveButton>
          )}
        </div>
      </div>
    </div>
  );

  const reviewBody = (
    <>
      <p className="club-muted-line">
        {review.length === 1
          ? "This student needs a decision before they can join the club."
          : `These ${review.length} students need a decision before they can join the club.`}
      </p>
      <div className="members-review-list">
        {review.map((item) =>
          item.kind === "notFound"
            ? notFoundItem(item)
            : item.kind === "ambiguous"
              ? ambiguousItem(item)
              : inactiveItem(item),
        )}
      </div>
    </>
  );

  const formField = (
    form: NewStudentForm,
    item: NotFoundReview,
    key: Field,
    label: string,
    extra?: { type?: string; placeholder?: string; hint?: string },
  ) => (
    <Input
      label={label}
      value={form[key]}
      type={extra?.type}
      placeholder={extra?.placeholder}
      hint={extra?.hint}
      onChange={(e) =>
        setStep({
          name: "form",
          item,
          form: { ...form, [key]: e.target.value },
        })
      }
    />
  );

  const formBody = (s: Extract<Step, { name: "form" }>) => (
    <>
      <p className="club-muted-line">
        Enter the new student&apos;s details. They are added to the student
        list and this club right away.
      </p>
      <div className="members-add-grid">
        {formField(s.form, s.item, "fName", "First Name")}
        {formField(s.form, s.item, "lName", "Last Name")}
        {formField(s.form, s.item, "studentId", "Student ID", {
          hint: "6 digits",
        })}
        {formField(s.form, s.item, "gradClass", "Grad Class", {
          placeholder: "Ex. 2027",
        })}
        <div className="members-add-wide">
          {formField(s.form, s.item, "email", "Email", {
            type: "email",
            placeholder: `name@${STUDENT_EMAIL_DOMAIN}`,
          })}
        </div>
      </div>
    </>
  );

  const confirmBody = (s: Extract<Step, { name: "confirm" }>) => (
    <>
      <p className="members-review-title">
        Please double-check this information is correct.
      </p>
      <dl className="members-confirm-list">
        <dt>First Name</dt>
        <dd>{s.student.fName}</dd>
        <dt>Last Name</dt>
        <dd>{s.student.lName}</dd>
        <dt>Student ID</dt>
        <dd>{s.form.studentId.trim()}</dd>
        <dt>Grad Class</dt>
        <dd>{s.student.gradClass}</dd>
        <dt>Email</dt>
        <dd>{s.student.email}</dd>
      </dl>

      {/* Students already on the list with the same name */}
      {s.sameName.length > 0 && (
        <div className="members-review-matches">
          <span className="club-muted-line">
            {s.sameName.length === 1
              ? "A student with this name is already on the student list. Is it them?"
              : "Students with this name are already on the student list. Is it one of them?"}
          </span>
          {s.sameName.map((match) => (
            <div key={match.studentId} className="members-review-match">
              <StudentLine student={match} />
              <SaveButton
                size="sm"
                variant="secondary"
                icon="person-plus"
                disabled={busy}
                onClick={() => pick(s.item, match)}
              >
                Add This Student Instead
              </SaveButton>
            </div>
          ))}
        </div>
      )}
    </>
  );

  const reactivateBody = (s: Extract<Step, { name: "reactivate" }>) => (
    <>
      <p className="members-review-title">
        Are you sure you want to reactivate {fullName(s.item.student)} (
        {s.item.student.studentId})?
      </p>
      <p className="club-muted-line">
        They will be back on the current student list and added to this club.
        Only do this if they still go to the school.
      </p>
    </>
  );

  //--------------------------------------------------------------------------------------//
  //                                       Footers                                        //
  //--------------------------------------------------------------------------------------//

  const entryFooter = (
    <>
      <SaveButton variant="secondary" onClick={onClose}>
        Cancel
      </SaveButton>
      {tab === "names" && (
        <SaveButton
          icon="person-plus"
          disabled={busy || !names.trim()}
          onClick={handleMatchNames}
        >
          Match Names
        </SaveButton>
      )}
      {tab === "paste" && (
        <SaveButton
          icon="person-plus"
          disabled={busy || !paste.trim()}
          onClick={handleAddPasted}
        >
          Add Pasted List
        </SaveButton>
      )}
      {tab === "upload" && (
        <SaveButton
          icon="person-plus"
          disabled={busy || !upload}
          onClick={() => upload && submit(upload.students)}
        >
          {upload
            ? `Add ${plural(upload.students.length, "Student")}`
            : "Add Students"}
        </SaveButton>
      )}
    </>
  );

  // Back to the review list, or to the start when the step came from a search
  const backToReview = () => {
    setErrors([]);
    setStep(review.length > 0 ? { name: "review" } : { name: "entry" });
  };

  let title = "Add Students";
  let body = entryBody;
  let footer = entryFooter;

  if (step.name === "review") {
    title = "Check Students";
    body = reviewBody;
    footer = (
      <SaveButton variant="secondary" onClick={onClose}>
        Close
      </SaveButton>
    );
  } else if (step.name === "form") {
    title = "Add A New Student";
    body = formBody(step);
    footer = (
      <>
        <SaveButton variant="secondary" onClick={backToReview}>
          Back
        </SaveButton>
        <SaveButton
          icon="arrow-right"
          disabled={busy}
          onClick={() => checkForm(step.item, step.form)}
        >
          Continue
        </SaveButton>
      </>
    );
  } else if (step.name === "confirm") {
    title = "Check New Student";
    body = confirmBody(step);
    footer = (
      <>
        <SaveButton
          variant="secondary"
          onClick={() =>
            setStep({ name: "form", item: step.item, form: step.form })
          }
        >
          Edit
        </SaveButton>
        <SaveButton
          icon="check-lg"
          disabled={busy}
          onClick={() => addNew(step.item, step.form)}
        >
          Add Student
        </SaveButton>
      </>
    );
  } else if (step.name === "reactivate") {
    title = "Reactivate Student";
    body = reactivateBody(step);
    footer = (
      <>
        <SaveButton variant="secondary" onClick={backToReview}>
          Back
        </SaveButton>
        <SaveButton
          icon="arrow-counterclockwise"
          disabled={busy}
          onClick={() => reactivate(step.item)}
        >
          Reactivate And Add
        </SaveButton>
      </>
    );
  }

  return (
    <ModalShell title={title} width="600px" onClose={onClose} footer={footer}>
      <div className="members-dialog">
        {/* Errors */}
        {errors.length > 0 && (
          <ul className="members-error-list" role="alert">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
        {body}
      </div>
    </ModalShell>
  );
}
