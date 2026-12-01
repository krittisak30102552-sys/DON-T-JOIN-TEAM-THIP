import type { ReactNode } from "react";

export const ACCENT = "#f0743e";

export function Section({ title, icon, children }: { title: string; icon?: string; children: ReactNode }) {
  return (
    <section className="border border-white/10 bg-white/[0.03] p-4 sm:p-5">
      <h3 className="mb-4 flex items-center gap-2 font-['Chakra_Petch'] text-[0.7rem] font-semibold uppercase tracking-[0.05em] text-[#f0743e]">
        {icon && <span className="text-base leading-none">{icon}</span>}
        {title}
      </h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block">
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[0.8rem] text-white/85">
        <span>
          {label}
          {hint && <span className="ml-2 text-[0.68rem] text-white/40">{hint}</span>}
        </span>
        <strong className="font-['Chakra_Petch'] text-[0.78rem] font-semibold tracking-wider text-white">
          {format ? format(value) : value}
        </strong>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="gx-range w-full"
        style={{ ["--pct" as string]: `${pct}%` }}
      />
    </label>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 text-left text-[0.8rem] text-white/85"
    >
      <span>
        {label}
        {hint && <span className="ml-2 text-[0.68rem] text-white/40">{hint}</span>}
      </span>
      <span
        className={`relative h-5 w-10 shrink-0 rounded-full border transition-colors ${
          checked ? "border-[#f0743e] bg-[#f0743e]/40" : "border-white/25 bg-white/10"
        }`}
      >
        <i
          className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${checked ? "left-[22px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[0.8rem] text-white/85">{label}</div>
      <div className="grid auto-cols-fr grid-flow-col gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`border px-2 py-2 font-['Chakra_Petch'] text-[0.74rem] font-semibold tracking-normal transition-colors ${
              value === o.value
                ? "border-[#f0743e] bg-[#f0743e]/25 text-white"
                : "border-white/15 bg-white/5 text-white/60 hover:border-white/40"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = "ghost",
  className = "",
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: "primary" | "ghost" | "danger";
  className?: string;
}) {
  const v =
    variant === "primary"
      ? "bg-[#f5f0e7] text-[#171919] hover:bg-white border-transparent"
      : variant === "danger"
        ? "border-[#c74a37]/60 bg-[#c74a37]/15 text-[#ffb4a6] hover:bg-[#c74a37]/30"
        : "border-white/20 bg-white/[0.06] text-white hover:border-[#f0743e] hover:bg-[#f0743e]/15";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`border px-4 py-3 text-left font-['Chakra_Petch'] text-[0.78rem] font-semibold tracking-[0.02em] transition-colors ${v} ${className}`}
    >
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-block min-w-[1.8rem] border border-white/25 bg-white/10 px-1.5 py-0.5 text-center font-['Chakra_Petch'] text-[0.66rem] font-semibold tracking-wider text-white">
      {children}
    </kbd>
  );
}
