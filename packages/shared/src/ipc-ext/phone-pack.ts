import type {
  PhoneRevisionExportRequest,
  PhoneRevisionExportResult,
} from "../ipc";

export type PhonePackApi = {
  /** Save the reviewed cards as an Anki deck. The owner picks the file in a system dialog. */
  save: (
    request: PhoneRevisionExportRequest,
  ) => Promise<PhoneRevisionExportResult>;
};

declare module "./index" {
  interface IpcExtensions {
    "phone-pack": PhonePackApi;
  }
}
