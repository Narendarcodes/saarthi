/** Spec 01 AC1.9: say "Connected" only when the bridge is up and the model passed a live check. */
export type AskHealth = {llm?: string | null; llm_ok?: boolean | null; llm_reason?: string | null} | null;
export type AskStatus = {label: string; on: boolean; useModel: boolean; detail: string};

export function askStatus(h: AskHealth): AskStatus {
  if (!h) return {label: 'Offline', on: false, useModel: false, detail: 'The review engine is not running.'};
  if (!h.llm) return {label: 'Tools only', on: true, useModel: false, detail: 'No language model is configured; answers come straight from the review tools.'};
  if (h.llm_ok === false) return {label: 'Model offline', on: false, useModel: false, detail: `${h.llm}: ${h.llm_reason ?? 'live check failed'}. Answers come straight from the review tools.`};
  if (h.llm_ok === true) return {label: 'Connected', on: true, useModel: true, detail: `${h.llm}, checked in the last 5 minutes.`};
  return {label: 'Checking model…', on: false, useModel: false, detail: `${h.llm}: not checked yet.`};
}
