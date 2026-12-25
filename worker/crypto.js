import { hash } from "./git.js";
export function createHash() {
  return {
    update: (s) => ({ digest: () => hash(new TextEncoder().encode(s)) }),
  };
}
