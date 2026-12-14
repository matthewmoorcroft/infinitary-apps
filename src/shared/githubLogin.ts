import { z } from "zod";

/**
 * A GitHub login as the app keeps it for a project and passes to GitHub
 * CLI's `--user`: letters, digits and hyphens, and for an Enterprise
 * Managed Users account an underscore and its short code. A closed shape,
 * so a login can never carry an option, a path or a shell word.
 */
export const GITHUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export const githubLoginSchema = z.string().trim().regex(GITHUB_LOGIN, {
  // i18n-exempt: a tool answer served to the first mate
  message: "Not a GitHub login.",
});
