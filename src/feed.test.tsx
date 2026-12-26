import { test, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Feed } from "./feed";
test("feed renders a nonempty server catalogue with subscriptions", () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  try {
    const client = new QueryClient();
    client.setQueryData(
      ["feed"],
      [
        {
          author: "alan",
          title: "Hello World",
          id: "1",
          following: true,
          active: false,
          about: "Example",
          count: 3,
        },
      ],
    );
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <Feed
            user={{
              id: "2",
              username: "guest",
              displayName: "Guest",
              bio: "",
              createdAt: "",
            }}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain("Hello World");
    expect(html).toContain("Профиль @alan");
    expect(html).toContain("Поставить звезду");
    expect(html).not.toContain("Личная заметка");
    expect(html).toContain("/author/alan");
  } finally {
    vi.unstubAllGlobals();
  }
});
