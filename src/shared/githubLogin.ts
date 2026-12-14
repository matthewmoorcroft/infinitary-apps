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

/**
 * The project a working-copy order clones: where it lives, where work is
 * pushed when that differs, and the GitHub CLI account the project names, for
 * the receiving computer's own GitHub CLI to act as (`project-github-login.md`).
 */
export const projectOriginShape = {
  origin: z.string().min(1).max(4096),
  pushOrigin: z.string().min(1).max(4096).optional(),
  githubLogin: githubLoginSchema.optional(),
};
