import type { ForgeSignInView } from "@shared/forges";
import { CommitIdentity } from "./CommitIdentity";
import { forgeRowView } from "./ForgeSection";

/**
 * The GitHub CLI accounts a sign-in holds, one line each with its own health
 * and its own commit identity (docs/forge.md, "An account for each project").
 * Nothing draws with fewer than two: one account is the sign-in's own row.
 */
export function AccountIdentities({
  signIn,
  deviceId,
}: {
  signIn: Pick<ForgeSignInView, "host" | "name" | "accounts">;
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
        </div>
      ))}
    </div>
  );
}
