import { useCallback, useEffect, useRef, useState, type PointerEvent as RPE, type ReactNode } from "react";
import { GX, pressKey, tapKey } from "../systems/gx";
import { setButtonPos, useLayout, useSettings, type ButtonId } from "../systems/store";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** wrapper that positions a control by its saved layout and makes it draggable in edit mode */
function Movable({
  id,
  editing,
  size,
  children,
  visible = true,
}: {
  id: ButtonId;
  editing: boolean;
  size: number;
  children: ReactNode;
  visible?: boolean;
}) {
  const layout = useLayout();
  const p = layout[id];
  const drag = useRef(false);

  if (!visible && !editing) return null;

  const down = (e: RPE) => {
    if (!editing) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: RPE) => {
    if (!editing || !drag.current) return;
    setButtonPos(id, {
      x: clamp(e.clientX / window.innerWidth, 0.04, 0.96),
      y: clamp(e.clientY / window.innerHeight, 0.05, 0.95),
    });
  };
  const up = () => {
    drag.current = false;
  };

  return (
    <div
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      className={`absolute select-none ${editing ? "cursor-grab" : ""}`}
      style={{
        left: `${p.x * 100}%`,
        top: `${p.y * 100}%`,
        width: size,
        height: size,
        transform: "translate(-50%, -50%)",
        touchAction: "none",
        opacity: !visible && editing ? 0.45 : 1,
        outline: editing ? "2px dashed rgba(240,116,62,0.9)" : undefined,
        outlineOffset: 4,
        borderRadius: id === "stick" ? "50%" : 14,
        zIndex: editing ? 60 : 8,
      }}
    >
      <div className={editing ? "pointer-events-none h-full w-full" : "h-full w-full"}>{children}</div>
      {editing && (
        <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap font-['Chakra_Petch'] text-[0.6rem] tracking-widest text-[#f0743e]">
          {id.toUpperCase()}
        </span>
      )}
    </div>
  );
}

function Joystick({ size }: { size: number }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const pid = useRef<number | null>(null);
  const R = size / 2 - size * 0.2;

  const set = useCallback(
    (cx: number, cy: number) => {
      const el = ref.current!;
      const r = el.getBoundingClientRect();
      let dx = cx - (r.left + r.width / 2);
      let dy = cy - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > R) {
        dx = (dx / len) * R;
        dy = (dy / len) * R;
      }
      setKnob({ x: dx, y: dy });
      let mx = dx / R;
      let my = -dy / R;
      const mag = Math.hypot(mx, my);
      if (mag < 0.14) mx = my = 0;
      else {
        const k = (mag - 0.14) / 0.86 / mag;
        mx *= k;
        my *= k;
      }
      GX().move.x = mx;
      GX().move.y = my;
    },
    [R],
  );
  const end = () => {
    pid.current = null;
    setKnob({ x: 0, y: 0 });
    GX().move.x = 0;
    GX().move.y = 0;
  };
  useEffect(() => () => end(), []);

  return (
    <div
      ref={ref}
      className="relative h-full w-full rounded-full border border-white/30 bg-black/30 backdrop-blur-[2px]"
      style={{ touchAction: "none" }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pid.current = e.pointerId;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        set(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pid.current === e.pointerId) set(e.clientX, e.clientY);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="pointer-events-none absolute inset-[18%] rounded-full border border-white/15" />
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full border-2 border-[#f0743e] bg-[#f5f0e7]/85 shadow-[0_0_14px_rgba(240,116,62,0.55)]"
        style={{
          width: size * 0.4,
          height: size * 0.4,
          transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))`,
        }}
      />
    </div>
  );
}

function RoundBtn({
  label,
  sub,
  active,
  onDown,
  onUp,
  tone = "default",
}: {
  label: ReactNode;
  sub?: string;
  active?: boolean;
  onDown?: () => void;
  onUp?: () => void;
  tone?: "default" | "accent" | "cyan";
}) {
  const [held, setHeld] = useState(false);
  const on = active || held;
  const color =
    tone === "accent"
      ? "border-[#f0743e] text-[#ffd2b9]"
      : tone === "cyan"
        ? "border-cyan-300/70 text-cyan-100"
        : "border-white/35 text-white";
  return (
    <button
      type="button"
      className={`flex h-full w-full flex-col items-center justify-center rounded-2xl border-2 backdrop-blur-[2px] transition-colors ${color} ${
        on ? "bg-[#f0743e]/55" : "bg-black/35"
      }`}
      style={{ touchAction: "none", WebkitTapHighlightColor: "transparent" }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setHeld(true);
        onDown?.();
      }}
      onPointerUp={() => {
        setHeld(false);
        onUp?.();
      }}
      onPointerCancel={() => {
        setHeld(false);
        onUp?.();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="text-2xl font-bold leading-none">{label}</span>
      {sub && <span className="mt-1 font-['Chakra_Petch'] text-[0.55rem] font-semibold tracking-widest opacity-80">{sub}</span>}
    </button>
  );
}

export function MobileControls({
  editing,
  flying,
  onPause,
  onMap,
}: {
  editing: boolean;
  flying: boolean;
  onPause: () => void;
  onMap: () => void;
}) {
  const s = useSettings();
  const k = s.btnScale;
  const [run, setRun] = useState(false);
  const look = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    // leaving fly mode / unmounting resets held states
    GX().hold.down = false;
    GX().hold.boost = false;
  }, [flying]);
  useEffect(
    () => () => {
      GX().clearInput();
      pressKey("Space", false);
    },
    [],
  );

  const toggleRun = () => {
    const v = !GX().hold.run;
    GX().hold.run = v;
    setRun(v);
  };

  return (
    <div className="fixed inset-0 z-[8]" style={{ touchAction: "none" }}>
      {/* look layer */}
      {!editing && (
        <div
          className="absolute inset-0"
          style={{ touchAction: "none" }}
          onPointerDown={(e) => {
            if (look.current) return;
            look.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const l = look.current;
            if (!l || l.id !== e.pointerId) return;
            const f = 0.0019 * 1.8 * GX().sens;
            GX().look((e.clientX - l.x) * f, (e.clientY - l.y) * f);
            l.x = e.clientX;
            l.y = e.clientY;
          }}
          onPointerUp={() => (look.current = null)}
          onPointerCancel={() => (look.current = null)}
        />
      )}

      <Movable id="stick" editing={editing} size={140 * k}>
        <Joystick size={140 * k} />
      </Movable>

      <Movable id="up" editing={editing} size={74 * k}>
        <RoundBtn
          label="▲"
          sub={flying ? "UP" : "JUMP"}
          tone="accent"
          onDown={() => pressKey("Space", true)}
          onUp={() => pressKey("Space", false)}
        />
      </Movable>

      <Movable id="down" editing={editing} size={74 * k} visible={flying}>
        <RoundBtn label="▼" sub="DOWN" tone="cyan" onDown={() => (GX().hold.down = true)} onUp={() => (GX().hold.down = false)} />
      </Movable>

      <Movable id="fly" editing={editing} size={66 * k}>
        <RoundBtn label="✈\uFE0E" sub={flying ? "FLY ON" : "FLY"} active={flying} onDown={() => tapKey("KeyF")} />
      </Movable>

      <Movable id="run" editing={editing} size={62 * k} visible={!flying}>
        <RoundBtn label="⚡" sub="RUN" active={run} onDown={toggleRun} />
      </Movable>

      <Movable id="boost" editing={editing} size={62 * k} visible={flying}>
        <RoundBtn label="»" sub="BOOST" tone="accent" onDown={() => (GX().hold.boost = true)} onUp={() => (GX().hold.boost = false)} />
      </Movable>

      <Movable id="map" editing={editing} size={50 * k}>
        <RoundBtn label={<span className="font-['Chakra_Petch'] text-[0.7rem] tracking-widest">MAP</span>} onDown={onMap} />
      </Movable>

      <Movable id="pause" editing={editing} size={50 * k}>
        <RoundBtn label={<span className="text-lg">II</span>} onDown={onPause} />
      </Movable>
    </div>
  );
}
