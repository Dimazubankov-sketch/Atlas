import { describe, expect, it } from "vitest";
import { highlight, langOf, langOfFence, type Token } from "./highlight";

const join = (t: Token[]) => t.map((x) => x[1]).join("");
const kinds = (t: Token[], k: string) => t.filter((x) => x[0] === k).map((x) => x[1].trim());

describe("syntax highlighting", () => {
  it("knows languages by path", () => {
    expect(langOf("apps/web/src/x.tsx")).toBe("js");
    expect(langOf("deploy/Dockerfile")).toBe("docker");
    expect(langOf("db/0001_init.sql")).toBe("sql");
    expect(langOf("README.md")).toBe("md");
    expect(langOf("LICENSE")).toBeNull();
    expect(langOfFence("typescript")).toBe("js");
    expect(langOfFence("bash")).toBe("sh");
  });

  it("never changes the text: tokens join back into the line", () => {
    const src = [
      'import { a } from "./b"; // note',
      "const x = `multi",
      "line ${y}` + 0x1f + 3.5e2;",
      "/* block",
      "   still */ export class Foo<T> extends Bar {}",
      "function go(n: number): string { return 'it\\'s'; }",
    ];
    const out = highlight(src, "js")!;
    out.forEach((t, i) => expect(join(t)).toBe(src[i]));
  });

  it("colours keywords, strings, comments, numbers, types and calls", () => {
    const [l1, l2] = highlight(['import { a } from "./b"; // note', "const v = new Map<string, Foo>(); go(42);"], "js")!;
    expect(kinds(l1!, "k")).toEqual(["import", "from"]);
    expect(kinds(l1!, "s")).toEqual(['"./b"']);
    expect(kinds(l1!, "c")).toEqual(["// note"]);
    expect(kinds(l2!, "k")).toEqual(["const", "new", "string"]);
    expect(kinds(l2!, "t")).toEqual(["Map", "Foo"]);
    expect(kinds(l2!, "n")).toEqual(["42"]);
    expect(kinds(l2!, "f")).toContain("go");
  });

  it("carries block comments and multi-line strings across lines", () => {
    const out = highlight(["/* one", "two */ let a", "x = `a", "b` ; y"], "js")!;
    expect(out[1]![0]).toEqual(["c", "two */"]);
    expect(kinds(out[1]!, "k")).toEqual(["let"]);
    expect(out[3]![0]).toEqual(["s", "b`"]);
  });

  it("other families: JSON keys, SQL, Python, YAML, shell, HTML", () => {
    expect(kinds(highlight(['  "name": "atlas",'], "json")![0]!, "a")).toEqual(['"name"']);
    expect(kinds(highlight(["SELECT id FROM users WHERE x = 1; -- c"], "sql")![0]!, "k")).toEqual(["SELECT", "FROM", "WHERE"]);
    const py = highlight(['def f(x):', '    """doc', '    end"""', "    return None  # c"], "py")!;
    expect(kinds(py[0]!, "k")).toEqual(["def"]);
    expect(py[1]![1]![0]).toBe("s");
    expect(py[2]![0]![0]).toBe("s");
    expect(kinds(py[3]!, "c")).toEqual(["# c"]);
    expect(kinds(highlight(["services:", "  web:", "    image: node:22 # pinned"], "yaml")![0]!, "a")).toEqual(["services"]);
    expect(kinds(highlight(['echo "$HOME" ${X} # done'], "sh")![0]!, "c")).toEqual(["# done"]);
    const html = highlight(['<a href="/x" class=y>text</a>'], "html")![0]!;
    expect(join(html)).toBe('<a href="/x" class=y>text</a>');
    expect(kinds(html, "k")).toEqual(["a", "a"]);
    expect(kinds(html, "a")).toEqual(["href", "class", "y"]);
  });

  it("stays plain for unknown languages and very large files", () => {
    expect(highlight(["x"], null)).toBeNull();
    expect(highlight(new Array(20_001).fill("x"), "js")).toBeNull();
  });
});
