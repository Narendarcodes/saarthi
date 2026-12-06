import type {Plugin} from 'vite';
export declare const ASK_TOOLS: readonly string[];
export declare function dprBridge(): Plugin;
export declare const DOC_ID: RegExp;
export declare function serveDoc(url: string, res: import('node:http').ServerResponse, resolvePath: (id: string) => Promise<string | null>): Promise<void>;
export declare function reviewerName(): string;
