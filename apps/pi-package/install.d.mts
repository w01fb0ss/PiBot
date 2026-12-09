export declare const STATUS_FILE: string;
export interface InstallResult {
  state: "installed" | "already";
  path: string;
  version?: string;
}
export interface InstallFailure {
  code: string;
  detail: Record<string, string>;
}
export interface InstallStatus extends Partial<InstallResult>, Partial<InstallFailure> {
  state: "installed" | "already" | "failed" | "skipped";
  reported?: boolean;
  at?: string;
}
export declare function findInstalled(): Promise<string | undefined>;
export declare function launch(path: string): void;
export declare function installPiBot(options?: {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  open?: boolean;
}): Promise<InstallResult>;
export declare function failureOf(error: unknown): InstallFailure;
export declare function writeStatus(status: Record<string, unknown>): void;
export declare function readStatus(): InstallStatus | undefined;
