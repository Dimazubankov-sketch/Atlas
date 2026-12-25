export let account = "";
export async function cloud(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const response = await fetch("/workspace-api" + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Atlas-User": account },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message);
  return data;
}
export async function connect() {
  if (import.meta.env.VITE_LOCAL && !import.meta.env.DEV)
    account = (await cloud("/session")).user?.id || "";
}
