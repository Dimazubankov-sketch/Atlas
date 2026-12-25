import { createHash, randomBytes } from "node:crypto";

/** 256-bit URL-safe random token (session cookies, emailed links). */
export const randomToken = () => randomBytes(32).toString("base64url");

/** Plain SHA-256 is enough for high-entropy random tokens; only the hash is stored. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
