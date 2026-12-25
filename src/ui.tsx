import { RiEyeLine, RiEyeOffLine, RiLoader4Line } from "@remixicon/react";
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

export function Logo({ size = 46, wordmark = false }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      {/* multiply hides the white background of the official PNG on tinted surfaces without editing the file */}
      <img src="/atlas.png" width={size} height={size} alt="Atlas" className="mix-blend-multiply" />
      {wordmark && <span className="text-[19px] font-bold tracking-[0.08em]">Atlas</span>}
    </span>
  );
}

const BUTTON = {
  primary: "bg-brand text-white shadow-[0_6px_16px_rgb(117_36_245/0.28)] hover:bg-brand-strong",
  secondary: "border border-line bg-white text-ink hover:border-brand-soft hover:bg-brand-wash",
  danger: "border border-danger/30 bg-danger-wash text-danger hover:border-danger/60",
};

export function Button({
  variant = "primary",
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        "inline-flex h-11 shrink-0 items-center whitespace-nowrap justify-center gap-2 rounded-control px-5 text-[15px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        BUTTON[variant],
        className,
      )}
    >
      {loading && <RiLoader4Line size={18} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  type = "text",
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      <div className="relative">
        <input
          {...rest}
          id={id}
          type={isPassword && shown ? "text" : type}
          aria-invalid={!!error}
          aria-describedby={note ? `${id}-note` : undefined}
          className={cx(
            "h-11 w-full rounded-control border bg-white px-3.5 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-brand focus:ring-4 focus:ring-brand-tint/70",
            error ? "border-danger" : "border-line",
            isPassword && "pr-11",
          )}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={shown ? "Скрыть пароль" : "Показать пароль"}
            className="absolute right-1 top-1 grid h-9 w-9 place-items-center rounded-lg text-muted hover:text-ink"
          >
            {shown ? <RiEyeOffLine size={18} /> : <RiEyeLine size={18} />}
          </button>
        )}
      </div>
      {note && (
        <p id={`${id}-note`} className={cx("mt-1.5 text-[13px]", error ? "text-danger" : "text-muted")}>
          {note}
        </p>
      )}
    </div>
  );
}

export function Alert({ tone = "danger", children }: { tone?: "danger" | "success" | "info"; children: ReactNode }) {
  const tones = {
    danger: "border-danger/25 bg-danger-wash text-danger",
    success: "border-success/25 bg-success-wash text-success",
    info: "border-brand-tint bg-brand-wash text-ink",
  };
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("rounded-control border px-3.5 py-2.5 text-sm font-medium", tones[tone])}>
      {children}
    </div>
  );
}

export function Card({ title, description, action, children }: { title?: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-white p-5 shadow-card sm:p-6">
      {(title || action) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[17px] font-bold">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Initials on the brand gradient. Uploaded avatars come later. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]?.toUpperCase()).join("");
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      className="grid shrink-0 place-items-center rounded-full bg-linear-to-br from-brand-soft to-brand font-bold text-white"
    >
      {initials}
    </span>
  );
}

export { cx };

/**
 * Closed preview: a small label with the running revision, so a test environment is never taken for the real
 * service and the owner sees which build is open. Never shown elsewhere: the server reports `preview` only there.
 */
export function PreviewRibbon({ info }: { info?: { preview: boolean; revision: string } }) {
  if (!info?.preview) return null;
  return (
    <div
      role="status"
      data-testid="preview-ribbon"
      className="pointer-events-none fixed right-2 z-[60] rounded-full bg-[#b3261e]/90 px-2.5 py-[3px] text-[10.5px] font-semibold tracking-wide text-white shadow-md"
      style={{ bottom: "max(env(safe-area-inset-bottom, 0px), 6px)" }}
    >
      ПРЕДПРОСМОТР · {info.revision.slice(0, 7)}
    </div>
  );
}
