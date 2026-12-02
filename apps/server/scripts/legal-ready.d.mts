/** The legal pages the cloud deploys with (apps/site/terms.html, privacy.html), as built files. */
export const LEGAL_PAGES: string[];
/** What's wrong with the legal pages built into the folder `dist`, or nothing. */
export function legalProblems(dist: string): string[];
