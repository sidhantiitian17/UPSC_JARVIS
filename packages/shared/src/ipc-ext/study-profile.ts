export type StudyDatabase = {
  id: string;
  path: string;
  bytes: number;
  /** ISO time of the last change. */
  changedAt: string;
  inUse: boolean;
  previous: boolean;
};

export type StudyProfileStatus = {
  databases: StudyDatabase[];
  /** A restored database made in this run that can be used without choosing a file. */
  restored: string | null;
  /** `failed`: the last switch did not start. `unreadable` and `missing`: another database was opened. */
  notice: "failed" | "unreadable" | "missing" | null;
  /** A running full copy or restore. */
  job: { done: number; total: number } | null;
  /** Why the last full copy or restore was refused. */
  message: string | null;
};

export type FullCopyPlan = {
  database_bytes: number;
  pdfs: number;
  pdf_bytes: number;
  missing_pdfs: number;
  vault_found: boolean;
  notes: number;
  note_bytes: number;
  skipped_notes: number;
  /** Lectures in this app's saved list. */
  lectures: number;
};
export type FullCopyChoices = { pdfs: boolean; notes: boolean };
export type FullCopyResult =
  | {
      kind: "saved";
      path: string;
      pdfs: number;
      notes: number;
      left_out: number;
    }
  | {
      kind: "cancelled" | "busy" | "exists" | "invalid" | "unavailable";
    }
  | { kind: "error"; message?: string };

export type SwitchResult =
  | { kind: "restarting" | "cancelled" | "busy" | "unavailable" }
  | { kind: "invalid" | "error"; message?: string };

/** Paths come from native dialogs or this app's own list; the page never supplies one. */
export type StudyProfileApi = {
  status: () => Promise<StudyProfileStatus>;
  plan: () => Promise<FullCopyPlan | null>;
  exportFull: (choices: FullCopyChoices) => Promise<FullCopyResult>;
  /** `last`: the one restored in this run. `choose`: a native file dialog. */
  useRestored: (which: "last" | "choose") => Promise<SwitchResult>;
  /** Open a database of `status().databases`. */
  use: (id: string) => Promise<SwitchResult>;
};

declare module "./index" {
  interface IpcExtensions {
    "study-profile": StudyProfileApi;
  }
}
