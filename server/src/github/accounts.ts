import { ErrorCode, type GithubAccountDto, type GithubInstallationDto, type GithubRepoDto } from "@atlas/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { githubAccounts } from "../db/schema.js";
import { fail } from "../lib/errors.js";
import { open, seal } from "../lib/secretbox.js";
import { GithubClient, GithubError, type GithubTokens } from "./client.js";

type Account = typeof githubAccounts.$inferSelect;

export interface GithubConfig {
  appSlug: string;
  clientId: string;
  clientSecret: string;
  webUrl: string;
  apiUrl: string;
  secretKey: Buffer;
  testMode: boolean;
}

/** GitHub failures in the user's language; the cause stays out of the response. */
export function githubFail(err: unknown): never {
  if (err instanceof GithubError) {
    if (err.kind === "rate_limited") throw fail(ErrorCode.GithubRateLimited, 503, "GitHub rate limit reached.");
    if (err.kind === "not_found" || err.kind === "forbidden") throw fail(ErrorCode.RepoNotAccessible, 404, "Repository not accessible.");
    if (err.kind === "unauthorized") throw fail(ErrorCode.GithubReauth, 409, "Connect GitHub again.");
    throw fail(ErrorCode.GithubUnavailable, 503, "GitHub is unavailable.");
  }
  throw err;
}

const REFRESH_MARGIN_MS = 60_000;

export class GithubAccounts {
  readonly client: GithubClient;
  // shortcut: one server process. Two parallel refreshes would spend the same single-use refresh token.
  private readonly refreshing = new Map<string, Promise<string>>();

  constructor(
    private readonly db: Db,
    readonly config: GithubConfig,
  ) {
    this.client = new GithubClient(config);
  }

  get installUrl() {
    return `${this.config.webUrl}/apps/${this.config.appSlug}/installations/new`;
  }

  // Token ciphertexts are bound to the Atlas user and the field: a copied value does not decrypt elsewhere.
  private seal = (userId: string, field: string, v: string) => seal(this.config.secretKey, v, `github:${userId}:${field}`);
  private open = (userId: string, field: string, v: string) => open(this.config.secretKey, v, `github:${userId}:${field}`);

  private sealed(userId: string, t: GithubTokens) {
    return {
      accessToken: this.seal(userId, "access", t.accessToken),
      accessExpiresAt: t.accessExpiresAt,
      refreshToken: t.refreshToken ? this.seal(userId, "refresh", t.refreshToken) : null,
      refreshExpiresAt: t.refreshExpiresAt,
    };
  }

  find(userId: string) {
    return this.db.query.githubAccounts.findFirst({ where: eq(githubAccounts.userId, userId) });
  }

  static toDto(a: Account): GithubAccountDto {
    return { login: a.login, avatarUrl: a.avatarUrl, status: a.status, connectedAt: a.createdAt.toISOString() };
  }

  /** OAuth callback: code → tokens → GitHub user → stored (encrypted) authorisation. */
  async connect(userId: string, code: string, redirectUri: string): Promise<Account> {
    let tokens: GithubTokens;
    let gh;
    try {
      tokens = await this.client.exchangeCode(code, redirectUri);
      gh = await this.client.user(tokens.accessToken);
    } catch (err) {
      githubFail(err);
    }
    const taken = await this.db.query.githubAccounts.findFirst({ where: eq(githubAccounts.githubUserId, gh.id) });
    if (taken && taken.userId !== userId) {
      // Not stored, so revoke it: nobody would ever use or revoke it later.
      await this.client.revoke(tokens.accessToken).catch(() => {});
      throw fail(ErrorCode.GithubAccountInUse, 409, "This GitHub account is connected to another Atlas account.");
    }
    const values = { githubUserId: gh.id, login: gh.login, avatarUrl: gh.avatar_url, status: "active" as const, updatedAt: new Date(), ...this.sealed(userId, tokens) };
    const previous = await this.find(userId);
    const [row] = await this.db
      .insert(githubAccounts)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: githubAccounts.userId, set: values })
      .returning();
    // Reconnecting with another GitHub account: the old authorisation is no longer reachable from Atlas.
    if (previous && previous.githubUserId !== gh.id) await this.revokeStored(previous);
    return row!;
  }

  /** A working access token for the user, refreshed when it is about to expire. */
  async token(userId: string): Promise<string> {
    const a = await this.find(userId);
    if (!a) throw fail(ErrorCode.GithubNotConnected, 409, "GitHub is not connected.");
    if (a.status === "reauth") throw fail(ErrorCode.GithubReauth, 409, "Connect GitHub again.");
    if (!a.accessExpiresAt || a.accessExpiresAt.getTime() - REFRESH_MARGIN_MS > Date.now()) {
      return this.open(userId, "access", a.accessToken);
    }
    let pending = this.refreshing.get(userId);
    if (!pending) {
      pending = this.refreshNow(a).finally(() => this.refreshing.delete(userId));
      this.refreshing.set(userId, pending);
    }
    return pending;
  }

  private async refreshNow(a: Account): Promise<string> {
    if (!a.refreshToken || (a.refreshExpiresAt && a.refreshExpiresAt.getTime() < Date.now())) {
      await this.markReauth(a.userId);
      throw fail(ErrorCode.GithubReauth, 409, "Connect GitHub again.");
    }
    let t: GithubTokens;
    try {
      t = await this.client.refresh(this.open(a.userId, "refresh", a.refreshToken));
    } catch (err) {
      if (err instanceof GithubError && err.kind === "unauthorized") {
        // A parallel request may have refreshed first with the same single-use token: then its result stands.
        const now = await this.find(a.userId);
        if (now && now.status === "active" && now.accessToken !== a.accessToken) return this.open(a.userId, "access", now.accessToken);
        await this.markReauth(a.userId);
        throw fail(ErrorCode.GithubReauth, 409, "Connect GitHub again.");
      }
      githubFail(err);
    }
    await this.db.update(githubAccounts).set({ ...this.sealed(a.userId, t), updatedAt: new Date() }).where(eq(githubAccounts.id, a.id));
    return t.accessToken;
  }

  /** Runs a GitHub call with the user's token; a token GitHub rejects marks the account for reconnection. */
  async withToken<T>(userId: string, fn: (token: string) => Promise<T>): Promise<T> {
    const token = await this.token(userId);
    try {
      return await fn(token);
    } catch (err) {
      if (err instanceof GithubError && err.kind === "unauthorized") await this.markReauth(userId);
      throw err;
    }
  }

  private markReauth(userId: string) {
    return this.db.update(githubAccounts).set({ status: "reauth", updatedAt: new Date() }).where(eq(githubAccounts.userId, userId));
  }

  async repos(userId: string): Promise<{ installations: GithubInstallationDto[]; repos: GithubRepoDto[] }> {
    try {
      return await this.withToken(userId, async (token) => {
        const installations = await this.client.installations(token);
        const repos: GithubRepoDto[] = [];
        for (const inst of installations) {
          for (const r of await this.client.installationRepos(token, inst.id)) {
            repos.push({
              id: r.id,
              fullName: r.full_name,
              description: r.description ?? "",
              private: r.private,
              defaultBranch: r.default_branch,
              pushedAt: r.pushed_at,
              installationId: inst.id,
            });
          }
        }
        return {
          installations: installations.map((i) => ({
            id: i.id,
            account: i.account?.login ?? "",
            settingsUrl: `${this.config.webUrl}/settings/installations/${i.id}`,
          })),
          repos: repos.sort((a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "")),
        };
      });
    } catch (err) {
      githubFail(err);
    }
  }

  /** Revokes the authorisation at GitHub (best effort) and forgets it here. Imported trees stay. */
  async disconnect(userId: string): Promise<{ revokedAtGithub: boolean }> {
    const a = await this.find(userId);
    if (!a) return { revokedAtGithub: true };
    const revokedAtGithub = await this.revokeStored(a);
    await this.db.delete(githubAccounts).where(eq(githubAccounts.id, a.id));
    return { revokedAtGithub };
  }

  private async revokeStored(a: Account): Promise<boolean> {
    try {
      await this.client.revoke(this.open(a.userId, "access", a.accessToken));
      return true;
    } catch {
      return false;
    }
  }
}
