export const ALGORITHM_VERSION: string;
export function analyzeGraph(input: any, options: any): Promise<{
  algorithmVersion: string;
  inputHash: string;
  graph: unknown;
  state: string;
  monteCarlo: unknown | null;
  validationIssues: Array<{ code: string }>;
}>;
export function businessDaysRemaining(capturedAt: string, deadline: string | null): number | null;
export function canonicalJson(value: unknown): string;
export function sha256(value: string): Promise<string>;
