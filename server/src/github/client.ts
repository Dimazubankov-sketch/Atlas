// Thin GitHub client for a GitHub App acting on behalf of a user (user-to-server tokens).
// Response bodies are never logged: for private repositories they describe private code.

export type GithubFailure = "unauthorized" | "not_found" | "forbidden" | "rate_limited" | "unavailable" | "empty" | "conflict";

export class GithubError extends Error {
  constructor(readonly kind: GithubFailure, readonly status: number) {
    super(`GitHub: ${kind} (${status})`);
  }
}

export interface GithubTokens {
  accessToken: string;
  accessExpiresAt: Date | null;
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
}

export interface GithubUser {
  id: number;
  login: string;
  avatar_url: string | null;
}
export interface GithubInstallation {
  id: number;
  account: { login: string } | null;
}
export interface GithubRepo {
  id: number;
  full_name: string;
  html_url: string;
  description: string | null;
  private: boolean;
  default_branch: string;
  pushed_at: string | null;
  size: number;
  topics?: string[];
  license?: { spdx_id: string | null; name: string } | null;
}
export interface GithubTreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

export interface GithubSettings {
  clientId: string;
  clientSecret: string;
  webUrl: string;
  apiUrl: string;
}

const TIMEOUT_MS = 15_000;
const PAGE = 100;
const MAX_PAGES = 20;

export class GithubClient {
  constructor(private readonly s: GithubSettings) {}

  authorizeUrl(state: string, redirectUri: string) {
    const q = new URLSearchParams({ client_id: this.s.clientId, redirect_uri: redirectUri, state });
    return `${this.s.webUrl}/login/oauth/authorize?${q}`;
  }

  exchangeCode(code: string, redirectUri: string) {
    return this.token({ code, redirect_uri: redirectUri });
  }

  refresh(refreshToken: string) {
    return this.token({ grant_type: "refresh_token", refresh_token: refreshToken });
  }

  /** Revokes the user's authorisation of this app token at GitHub. */
  async revoke(accessToken: string): Promise<void> {
    const basic = Buffer.from(`${this.s.clientId}:${this.s.clientSecret}`).toString("base64");
    const res = await this.send(`${this.s.apiUrl}/applications/${this.s.clientId}/token`, {
      method: "DELETE",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/json" },
      body: JSON.stringify({ access_token: accessToken }),
    });
    // 404: already revoked or expired. Either way it no longer works.
    if (!res.ok && res.status !== 404) throw classify(res);
  }

  user(token: string) {
    return this.get<GithubUser>(token, "/user");
  }

  async installations(token: string): Promise<GithubInstallation[]> {
    return this.pages(token, "/user/installations", (r: { installations: GithubInstallation[] }) => r.installations);
  }

  /** Repositories of one installation that this user may see (GitHub intersects both). */
  installationRepos(token: string, installationId: number): Promise<GithubRepo[]> {
    return this.pages(token, `/user/installations/${installationId}/repositories`, (r: { repositories: GithubRepo[] }) => r.repositories);
  }

  /** By numeric id, so a renamed repository is still found. */
  repo(token: string, repoId: number) {
    return this.get<GithubRepo>(token, `/repositories/${repoId}`);
  }

  languages(token: string, fullName: string) {
    return this.get<Record<string, number>>(token, `/repos/${fullName}/languages`);
  }

  async branchHead(token: string, fullName: string, branch: string): Promise<{ commit: string; tree: string }> {
    const b = await this.get<{ commit: { sha: string; commit: { tree: { sha: string } } } }>(
      token,
      `/repos/${fullName}/branches/${encodeURIComponent(branch)}`,
    );
    return { commit: b.commit.sha, tree: b.commit.commit.tree.sha };
  }

  tree(token: string, fullName: string, treeSha: string) {
    return this.get<{ tree: GithubTreeEntry[]; truncated: boolean }>(token, `/repos/${fullName}/git/trees/${treeSha}?recursive=1`);
  }

  // ── stage 7: writing, only ever to Atlas's own task branches (tasks/git.ts guards every call) ──

  /** A full tree with its own id (for the commit whose tree it is). */
  async commitTree(token: string, fullName: string, commit: string): Promise<string> {
    const c = await this.get<{ tree: { sha: string } }>(token, `/repos/${fullName}/git/commits/${commit}`);
    return c.tree.sha;
  }

  async createBlob(token: string, fullName: string, content: string): Promise<string> {
    return (await this.write<{ sha: string }>(token, "POST", `/repos/${fullName}/git/blobs`, { content: Buffer.from(content, "utf8").toString("base64"), encoding: "base64" })).sha;
  }

  /** A tree from `base` with these paths set to a blob (or removed: sha null). */
  async createTree(token: string, fullName: string, base: string, entries: { path: string; sha: string | null }[]): Promise<string> {
    const tree = entries.map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: e.sha }));
    return (await this.write<{ sha: string }>(token, "POST", `/repos/${fullName}/git/trees`, { base_tree: base, tree })).sha;
  }

  async createCommit(token: string, fullName: string, message: string, tree: string, parent: string): Promise<string> {
    return (await this.write<{ sha: string }>(token, "POST", `/repos/${fullName}/git/commits`, { message, tree, parents: [parent] })).sha;
  }

  /** A new branch at a commit. A branch of that name already there: "conflict". */
  async createBranch(token: string, fullName: string, branch: string, sha: string): Promise<void> {
    await this.write(token, "POST", `/repos/${fullName}/git/refs`, { ref: `refs/heads/${branch}`, sha });
  }

  /** Moves a branch forward only (never forced): a branch that moved meanwhile answers "conflict". */
  async advanceBranch(token: string, fullName: string, branch: string, sha: string): Promise<void> {
    await this.write(token, "PATCH", `/repos/${fullName}/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, { sha, force: false });
  }

  async createPull(token: string, fullName: string, p: { title: string; head: string; base: string; body: string }): Promise<{ number: number; html_url: string }> {
    return this.write(token, "POST", `/repos/${fullName}/pulls`, { ...p, maintainer_can_modify: false });
  }

  pull(token: string, fullName: string, n: number) {
    return this.get<{ number: number; state: "open" | "closed"; merged: boolean; mergeable: boolean | null; html_url: string }>(token, `/repos/${fullName}/pulls/${n}`);
  }

  checkRuns(token: string, fullName: string, sha: string) {
    return this.get<{ check_runs: { name: string; status: string; conclusion: string | null; html_url: string | null }[] }>(token, `/repos/${fullName}/commits/${sha}/check-runs?per_page=50`);
  }

  private async write<T>(token: string, method: "POST" | "PATCH", path: string, body: unknown): Promise<T> {
    // Never retried: a write that may have happened is not repeated blindly.
    const res = await this.send(`${this.s.apiUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw classify(res);
    return (await res.json()) as T;
  }

  // ── transport ──

  /** The contents of one file by its blob id (the tree lists them). Null: too large for the API or not text. */
  async blob(token: string, fullName: string, sha: string): Promise<string | null> {
    const b = await this.get<{ content?: string; encoding?: string }>(token, `/repos/${fullName}/git/blobs/${sha}`);
    if (b.encoding !== "base64" || typeof b.content !== "string") return null;
    const bytes = Buffer.from(b.content, "base64");
    return bytes.includes(0) ? null : bytes.toString("utf8");
  }

  private async token(params: Record<string, string>): Promise<GithubTokens> {
    const res = await this.send(`${this.s.webUrl}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ client_id: this.s.clientId, client_secret: this.s.clientSecret, ...params }),
    });
    if (!res.ok) throw classify(res);
    const r = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      refresh_token_expires_in?: number;
      error?: string;
    };
    // GitHub answers 200 with {error: "bad_verification_code" | "bad_refresh_token" | …} for a rejected grant.
    if (!r.access_token) throw new GithubError("unauthorized", 401);
    const at = (s?: number) => (s ? new Date(Date.now() + s * 1000) : null);
    return {
      accessToken: r.access_token,
      accessExpiresAt: at(r.expires_in),
      refreshToken: r.refresh_token ?? null,
      refreshExpiresAt: at(r.refresh_token_expires_in),
    };
  }

  private async get<T>(token: string, path: string): Promise<T> {
    const url = `${this.s.apiUrl}${path}`;
    const init = { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } };
    let res: Response;
    try {
      res = await this.send(url, init);
      // One retry for a GitHub hiccup; anything else is reported to the user as it is.
      if (res.status >= 500) res = await this.send(url, init);
    } catch (err) {
      if (err instanceof GithubError) res = await this.send(url, init);
      else throw err;
    }
    if (!res.ok) throw classify(res);
    return (await res.json()) as T;
  }

  private async pages<R, T>(token: string, path: string, pick: (r: R) => T[]): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items = pick(await this.get<R>(token, `${path}?per_page=${PAGE}&page=${page}`));
      all.push(...items);
      if (items.length < PAGE) break;
    }
    return all;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "Atlas", ...init.headers } });
    } catch {
      // DNS, refused connection, TLS, timeout: GitHub is out of reach.
      throw new GithubError("unavailable", 0);
    }
  }
}

function classify(res: Response): GithubError {
  const s = res.status;
  if (s === 401) return new GithubError("unauthorized", s);
  if (s === 429 || (s === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")))) {
    return new GithubError("rate_limited", s);
  }
  if (s === 403) return new GithubError("forbidden", s);
  if (s === 404) return new GithubError("not_found", s);
  if (s === 409) return new GithubError("empty", s); // Git Repository is empty
  if (s === 422) return new GithubError("conflict", s); // a branch that exists, or moved meanwhile
  return new GithubError("unavailable", s);
}
