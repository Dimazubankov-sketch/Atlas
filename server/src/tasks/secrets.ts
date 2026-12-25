// What must never go into a repository through Atlas: keys, tokens, private keys. Found by shape, reported by kind
// and line, never echoed back.

const PATTERNS: [string, RegExp][] = [
  ["закрытый ключ", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ["ключ AWS", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["токен GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ["ключ агента Atlas", /\batlas_at_[A-Za-z0-9_-]{30,}/],
  ["токен Slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["ключ API", /\b(?:sk-(?:live|proj|ant)?[-_]?[A-Za-z0-9_-]{24,}|AIza[0-9A-Za-z_-]{35})\b/],
  ["пароль в адресе", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{6,}@[^\s]+/i],
];

/** The first secret-looking things in a text: kind and line. */
export function findSecrets(text: string): { kind: string; line: number }[] {
  const out: { kind: string; line: number }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length && out.length < 5; i++) {
    const l = lines[i]!;
    if (l.length > 5000) continue;
    for (const [kind, re] of PATTERNS) if (re.test(l)) out.push({ kind, line: i + 1 });
  }
  return out;
}

/** Files Atlas never changes for a task, whatever its area: CI, Git internals, environment and key files. */
export function protectedPath(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (path.startsWith(".github/workflows/") || path.startsWith(".github/actions/")) return "настройки CI";
  if (path === ".git" || path.startsWith(".git/") || name === ".gitmodules") return "служебные файлы Git";
  if ((name === ".env" || name.startsWith(".env.")) && !/\.(example|sample|template)$/.test(name)) return "файл окружения";
  if (/\.(pem|key|p12|pfx|jks|keystore)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name)) return "файл ключа";
  return null;
}
