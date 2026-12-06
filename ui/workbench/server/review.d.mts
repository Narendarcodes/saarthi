export declare const DECISIONS: Record<string, {action: 'accept' | 'reject' | 'comment'; noteRequired: boolean}>;
export declare function reviewArgs(body: unknown, reviewer: string): {ok: true; args: Record<string, unknown>} | {ok: false; error: string};
export declare function historyArgs(url: string): {ok: true; args: Record<string, unknown>} | {ok: false; error: string};
export declare function handleReview(method: string | undefined, url: string | undefined, rawBody: string, reviewer: string,
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>): Promise<[number, unknown]>;
