import { BARRAGE_LIMITS } from '../lib/workspace.ts';
import { useDeck } from '../state/deck.ts';

export function SettingsPanel() {
  const barrage = useDeck((state) => state.barrage);
  const singleSource = useDeck((state) => state.singleSource);
  const closeToTray = useDeck((state) => state.closeToTray);
  const app = useDeck((state) => state.app);
  const { setBarrage, setSingleSource, setCloseToTray } = useDeck.getState();

  return (
    <div className="no-drag absolute right-2 top-12 z-20 w-72 rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl">
      <h2 className="mb-2 text-xs font-semibold tracking-wider text-ink-400">弹幕</h2>
      <Toggle label="显示弹幕" value={barrage.enabled} onChange={(enabled) => setBarrage({ enabled })} />
      <Slider label="不透明度" display={`${Math.round(barrage.opacity * 100)}%`} value={barrage.opacity} limits={BARRAGE_LIMITS.opacity} step={0.05} onChange={(opacity) => setBarrage({ opacity })} />
      <Slider label="速度" display={`${barrage.speed} px/秒`} value={barrage.speed} limits={BARRAGE_LIMITS.speed} step={10} onChange={(speed) => setBarrage({ speed })} />
      <Slider label="字号" display={`${barrage.fontSize} px`} value={barrage.fontSize} limits={BARRAGE_LIMITS.fontSize} step={1} onChange={(fontSize) => setBarrage({ fontSize })} />
      <Slider label="行距" display={`${barrage.gap} px`} value={barrage.gap} limits={BARRAGE_LIMITS.gap} step={2} onChange={(gap) => setBarrage({ gap })} />

      <h2 className="mb-2 mt-5 text-xs font-semibold tracking-wider text-ink-400">声音</h2>
      <Toggle label="单声源" hint="打开一个房间的声音时自动关掉其它房间" value={singleSource} onChange={setSingleSource} />

      <h2 className="mb-2 mt-5 text-xs font-semibold tracking-wider text-ink-400">窗口</h2>
      <Toggle label="关闭到托盘" hint="点关闭只是隐藏窗口，直播和声音继续" value={closeToTray} onChange={setCloseToTray} />

      {app && (
        <p className="mt-5 border-t border-ink-700 pt-3 text-xs text-ink-400">
          观澜 {app.version} · Electron {app.electron}
        </p>
      )}
    </div>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-ink-400">{hint}</span>}
      </span>
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} className="peer sr-only" />
      <span className={value ? 'relative h-5 w-9 rounded-full bg-brand' : 'relative h-5 w-9 rounded-full bg-ink-600'}>
        <span className={value ? 'absolute right-0.5 top-0.5 h-4 w-4 rounded-full bg-ink-950' : 'absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-ink-200'} />
      </span>
    </label>
  );
}

function Slider({
  label,
  display,
  value,
  limits,
  step,
  onChange,
}: {
  label: string;
  display: string;
  value: number;
  limits: readonly [number, number];
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-3 py-1.5">
      <span className="w-12 shrink-0 text-sm">{label}</span>
      <input
        type="range"
        min={limits[0]}
        max={limits[1]}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="min-w-0 flex-1 accent-brand"
      />
      <span className="w-16 shrink-0 text-right text-xs tabular-nums text-ink-400">{display}</span>
    </label>
  );
}
