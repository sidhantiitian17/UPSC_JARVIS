export type OcrEngineApi = {
  /** The owner picks the Tesseract program file. Null when nothing was picked. */
  pick: () => Promise<string | null>;
};

declare module "./index" {
  interface IpcExtensions {
    "ocr-engine": OcrEngineApi;
  }
}
