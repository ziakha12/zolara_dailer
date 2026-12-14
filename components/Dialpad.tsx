"use client";
import { useRef } from "react";

const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
  ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];
const ROWS: Record<string, number> = { "1": 697, "2": 697, "3": 697, "4": 770, "5": 770, "6": 770, "7": 852, "8": 852, "9": 852, "*": 941, "0": 941, "#": 941 };
const COLS = [1209, 1336, 1477];

/** touch: disables double-tap zoom, text selection and the long-press menu */
export const touch = "touch-manipulation select-none [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]";

/** Short press = tap, 0.5 s press = hold */
export function useLongPress() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  return (tap: () => void, hold?: () => void) => ({
    onPointerDown: () => {
      held.current = false;
      cancel();
      if (hold) timer.current = setTimeout(() => { held.current = true; navigator.vibrate?.(30); hold(); }, 500);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => { if (!held.current) tap(); held.current = false; },
  });
}

export default function Dialpad({ onKey, onPlus }: { onKey: (k: string) => void; onPlus?: () => void }) {
  const audio = useRef<AudioContext | null>(null);
  const press = useLongPress();

  /** phone-style DTMF tone plus a light vibration (where supported) */
  function feedback(key: string) {
    navigator.vibrate?.(15);
    const ctx = (audio.current ??= new AudioContext());
    ctx.resume();
    const gain = ctx.createGain();
    gain.gain.value = 0.06;
    gain.connect(ctx.destination);
    const col = COLS[KEYS.findIndex(([k]) => k === key) % 3];
    for (const frequency of [ROWS[key], col]) {
      const osc = ctx.createOscillator();
      osc.frequency.value = frequency;
      osc.connect(gain);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-72 grid-cols-3 justify-items-center gap-x-4 gap-y-3">
      {KEYS.map(([key, letters]) => (
        <button
          key={key}
          type="button"
          aria-label={key}
          {...press(() => { feedback(key); onKey(key); }, key === "0" && onPlus ? () => { feedback(key); onPlus(); } : undefined)}
          className={`${touch} flex h-[72px] w-[72px] flex-col items-center justify-center rounded-full bg-surface-2 transition duration-100 hover:bg-line active:scale-90 active:bg-line`}
        >
          <span className="text-[28px] font-normal leading-none">{key}</span>
          <span className="mt-1 h-3 text-[10px] font-semibold leading-3 tracking-[0.15em] text-muted">{letters}</span>
        </button>
      ))}
    </div>
  );
}
