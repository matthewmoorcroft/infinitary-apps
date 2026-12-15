import type { ForgeSignInView } from "@shared/forges";
import { CommitsAs } from "./CommitsAs";
import { forgeRowView } from "./ForgeSection";

/**
 * The GitHub CLI accounts a sign-in holds, one line each with its own health
 * and, for each account but the sign-in's own, its own Commits as row
 * (docs/forge.md, "An account for each project"). The sign-in's own account
 * is edited on the sign-in's row. Nothing draws with fewer than two accounts.
 */
export function AccountIdentities({
  signIn,
  deviceId,
  where,
}: {
  signIn: Pick<ForgeSignInView, "host" | "name" | "login" | "accounts">;
  deviceId?: string;
  /** The computer that keeps the identities, as the sign-in's own Commits as row words it. */
  where: string;
}) {
  const accounts = signIn.accounts ?? [];
  if (accounts.length < 2) return null;
  return (
    <div data-forge-accounts={signIn.host}>
      {accounts.map((account) => (
        <div key={account.login} data-forge-account={account.login}>
          <span className="fm-forges-state">
            {account.login}: {forgeRowView({ state: account.state, name: signIn.name }).label}
          </span>
          {account.login !== signIn.login && (
            <CommitsAs
              connection={{
                host: signIn.host,
                commitIdentity: account.commitIdentity,
                identityRevision: account.identityRevision,
              }}
              deviceId={deviceId}
              hostName={signIn.name}
              where={where}
              login={account.login}
            />
          )}
        </div>
      ))}
    </div>
  );
}
