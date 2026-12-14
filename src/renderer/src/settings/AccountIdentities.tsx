import type { ForgeSignInView } from "@shared/forges";
import { CommitIdentity } from "./CommitIdentity";
import { forgeRowView } from "./ForgeSection";

/**
 * The GitHub CLI accounts a sign-in holds, one line each with its own health
 * and, for each account but the sign-in's own, its own commit identity
 * (docs/forge.md, "An account for each project"). The sign-in's own account
 * is edited on the sign-in's row. Nothing draws with fewer than two accounts.
 */
export function AccountIdentities({
  signIn,
  deviceId,
}: {
  signIn: Pick<ForgeSignInView, "host" | "name" | "login" | "accounts">;
  deviceId?: string;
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
            <CommitIdentity
              key={`${account.login}:${account.identityRevision}:${JSON.stringify(account.commitIdentity)}`}
              connection={{
                host: signIn.host,
                commitIdentity: account.commitIdentity,
                identityRevision: account.identityRevision,
              }}
              deviceId={deviceId}
              login={account.login}
            />
          )}
        </div>
      ))}
    </div>
  );
}
