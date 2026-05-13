import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

// ============================================================================
//  CONSTANTS
// ============================================================================

const DAYS = [
  { key: 'sat', ar: 'السبت',   en: 'Sat', full: 'Saturday',  jsDay: 6 }, // JS getDay() returns 6 for Saturday
  { key: 'sun', ar: 'الأحد',   en: 'Sun', full: 'Sunday',    jsDay: 0 },
  { key: 'mon', ar: 'الإثنين', en: 'Mon', full: 'Monday',    jsDay: 1 },
  { key: 'tue', ar: 'الثلاثاء',en: 'Tue', full: 'Tuesday',   jsDay: 2 },
  { key: 'wed', ar: 'الأربعاء',en: 'Wed', full: 'Wednesday', jsDay: 3 },
  { key: 'thu', ar: 'الخميس',  en: 'Thu', full: 'Thursday',  jsDay: 4 },
  { key: 'fri', ar: 'الجمعة',  en: 'Fri', full: 'Friday',    jsDay: 5 },
];

// Returns the 7 days of the week in order, starting from the weekday the month begins on.
// Example: if month starts on Friday, returns [Fri, Sat, Sun, Mon, Tue, Wed, Thu]
function getOrderedDays(year, month) {
  const firstDay = new Date(year, month - 1, 1).getDay(); // 0=Sun ... 6=Sat
  const startIdx = DAYS.findIndex(d => d.jsDay === firstDay);
  if (startIdx < 0) return DAYS;
  return [...DAYS.slice(startIdx), ...DAYS.slice(0, startIdx)];
}

// Returns the calendar day-of-month for a given week (1..5) and day-position (0..6)
// Returns null if that cell falls outside the month (e.g. week 5 day 5 in a 30-day month).
function getCellDayNumber(year, month, weekNum, dayPosition) {
  const dayNum = (weekNum - 1) * 7 + dayPosition + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  return dayNum > daysInMonth ? null : dayNum;
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June',
                   'July', 'August', 'September', 'October', 'November', 'December'];

const TIMES = (() => {
  const slots = [];
  for (let half = 12; half < 47; half++) {
    const h24 = Math.floor(half / 2);
    const min = half % 2 === 0 ? '00' : '30';
    let h12, sfx;
    if (h24 === 0)       { h12 = 12;       sfx = 'AM'; }
    else if (h24 < 12)   { h12 = h24;      sfx = 'AM'; }
    else if (h24 === 12) { h12 = 12;       sfx = 'PM'; }
    else                 { h12 = h24 - 12; sfx = 'PM'; }
    slots.push({
      key: `${String(h24).padStart(2,'0')}${min}`,
      label: `${String(h12).padStart(2,'0')}:${min} ${sfx}`,
      ampm: sfx,
      hour24: h24,
    });
  }
  return slots;
})();

const WEEK_RANGES = {
  1: [1, 7],
  2: [8, 14],
  3: [15, 21],
  4: [22, 28],
  5: [29, null],
};

const DEFAULT_CONFIG = {
  year: 2026,
  month: 5,
  managerPassword: 'FT2026',
  trainers: [],
  nextTrainerId: 1,
};

// Brand palette — All Blue, Dark
const C = {
  bg:      '#050B1A',                                              // deepest blue-black
  bgGrad:  'linear-gradient(135deg, #050B1A 0%, #0A1530 100%)',    // page background
  card:    '#0E1A35',                                              // card surface
  cardHi:  '#152448',                                              // elevated surface
  border:  '#1E2F5C',                                              // subtle border
  text:    '#E8F0FF',                                              // primary text (icy white-blue)
  muted:   '#7FA0D4',                                              // secondary text
  faint:   '#3A547F',                                              // tertiary text
  accent:  '#3B82F6',                                              // bright blue (primary action)
  accentHi:'#60A5FA',                                              // lighter accent
  gold:    '#5FA8FF',                                              // (was gold) → sky blue for time chips
  green:   '#22D3EE',                                              // (was green) → cyan for success/totals
  blue:    '#1E40AF',                                              // deep blue accent
};

// ============================================================================
//  HELPERS
// ============================================================================

function getWeekRange(year, month, weekNum) {
  const [startDay, endDayMaybe] = WEEK_RANGES[weekNum];
  const daysInMonth = new Date(year, month, 0).getDate();
  if (startDay > daysInMonth) return null;
  const endDay = endDayMaybe || daysInMonth;
  return {
    from: new Date(year, month - 1, startDay),
    to:   new Date(year, month - 1, endDay),
  };
}

function fmtDate(d) {
  if (!d) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const m = MONTHS_EN[d.getMonth()].slice(0, 3);
  return `${day} ${m}`;
}

async function sgGet(key, shared = true) {
  try {
    const r = await window.storage.get(key, shared);
    return r ? r.value : null;
  } catch { return null; }
}
async function sgSet(key, value, shared = true) {
  try {
    const v = typeof value === 'string' ? value : JSON.stringify(value);
    await window.storage.set(key, v, shared);
    return true;
  } catch (e) { console.error('storage set fail', e); return false; }
}

function parseJSON(s, fallback) {
  if (!s) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}

// AutoFitText: shrinks its font-size until the text fits within the parent box on 2 lines.
// No ellipsis ever. Names always show in full, just smaller if very long.
function AutoFitText({ text, maxSize = 13, minSize = 7, color }) {
  const wrapperRef = useRef(null);
  const textRef = useRef(null);
  const [size, setSize] = useState(maxSize);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const el = textRef.current;
    if (!wrapper || !el) return;

    // Reset to max then shrink down until it fits
    let current = maxSize;
    el.style.fontSize = current + 'px';

    // Allow 2 lines: shrink while the text height exceeds the box
    // OR while the text would wrap into more than 2 lines.
    let safety = 30;
    while (safety-- > 0 && current > minSize) {
      const overflowsHeight = el.scrollHeight > wrapper.clientHeight + 1;
      // measure if text needs more than 2 lines: compare actual lines
      const lineH = current * 1.2;
      const numLines = Math.round(el.scrollHeight / lineH);
      if (!overflowsHeight && numLines <= 2) break;
      current -= 1;
      el.style.fontSize = current + 'px';
    }
    setSize(current);
  }, [text, maxSize, minSize]);

  return (
    <div ref={wrapperRef}
         style={{
           width: '100%',
           height: '100%',
           display: 'flex',
           alignItems: 'center',
           justifyContent: 'center',
           overflow: 'hidden',
         }}>
      <div ref={textRef}
           dir="rtl"
           style={{
             fontSize: size,
             lineHeight: 1.2,
             color,
             fontWeight: 700,
             fontFamily: '"Cairo", sans-serif',
             textAlign: 'center',
             width: '100%',
             wordBreak: 'break-word',
             padding: '0 2px',
           }}>
        {text}
      </div>
    </div>
  );
}

// ============================================================================
//  MODULE-LEVEL CACHE — survives re-renders & component remounts.
//  Acts as the SINGLE SOURCE OF TRUTH for trainer data. Storage is a backup.
// ============================================================================

const sessionCache = new Map();        // "trainerId:week" → { dayKey_timeKey: "name" }
const notesCache   = new Map();        // "trainerId:week" → "notes string"
const monthlyCache = new Map();        // trainerId → { 1:n, 2:n, 3:n, 4:n, 5:n }
let hasLoadedFromStorage = new Set();  // "trainerId:week" keys that we've already loaded

function ck(trainerId, week) { return `${trainerId}:${week}`; }

function getCachedSessions(trainerId, week) {
  return sessionCache.get(ck(trainerId, week)) || {};
}
function setCachedSessions(trainerId, week, sessions) {
  sessionCache.set(ck(trainerId, week), sessions);
}

function getCachedNotes(trainerId, week) {
  return notesCache.get(ck(trainerId, week)) || '';
}
function setCachedNotes(trainerId, week, notes) {
  notesCache.set(ck(trainerId, week), notes);
}

function recomputeMonthlyCounts(trainerId) {
  const counts = { 1:0, 2:0, 3:0, 4:0, 5:0 };
  for (let w = 1; w <= 5; w++) {
    const s = sessionCache.get(ck(trainerId, w)) || {};
    counts[w] = Object.values(s).filter(v => v && String(v).trim()).length;
  }
  monthlyCache.set(trainerId, counts);
  return counts;
}

function getMonthlyTotal(trainerId) {
  const counts = monthlyCache.get(trainerId);
  if (!counts) return 0;
  return counts[1] + counts[2] + counts[3] + counts[4] + counts[5];
}

// Hydrate a single trainer/week from storage into the cache.
// Returns true if it was loaded (or already loaded), false on failure.
async function hydrateWeek(trainerId, week) {
  const cacheKey = ck(trainerId, week);
  if (hasLoadedFromStorage.has(cacheKey)) return true; // already loaded once
  try {
    const s = parseJSON(await sgGet(`sched:${trainerId}:w${week}`), {});
    const n = (await sgGet(`notes:${trainerId}:w${week}`)) || '';
    // Merge instead of replace, so any in-flight saves aren't lost
    const existing = sessionCache.get(cacheKey) || {};
    sessionCache.set(cacheKey, { ...s, ...existing });
    if (!notesCache.has(cacheKey)) notesCache.set(cacheKey, n);
    hasLoadedFromStorage.add(cacheKey);
    return true;
  } catch (e) {
    console.error('[hydrate] failed', cacheKey, e);
    return false;
  }
}

async function hydrateAllWeeks(trainerId) {
  for (let w = 1; w <= 5; w++) {
    await hydrateWeek(trainerId, w);
  }
  recomputeMonthlyCounts(trainerId);
}

// ============================================================================
//  SHARED UI BITS
// ============================================================================

function Spinner({ size = 32 }) {
  return (
    <div
      className="animate-spin rounded-full border-2"
      style={{
        width: size, height: size,
        borderColor: C.border,
        borderTopColor: C.accent,
      }}
    />
  );
}

function Btn({ children, onClick, variant = 'primary', className = '', disabled, style = {}, type = 'button' }) {
  const styles = {
    primary: { background: C.accent, color: C.text, boxShadow: '0 4px 16px rgba(255,61,90,0.35)' },
    ghost:   { background: 'transparent', color: C.text, border: `1px solid ${C.border}` },
    gold:    { background: C.gold, color: C.bg },
    dark:    { background: C.card, color: C.text, border: `1px solid ${C.border}` },
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`px-5 py-3 rounded-2xl font-bold transition-all active:scale-95 disabled:opacity-40 disabled:active:scale-100 ${className}`}
      style={{
        fontFamily: '"Cairo", sans-serif',
        ...styles[variant],
        ...style,
      }}
    >
      {children}
    </button>
  );
}

function Input({ value, onChange, placeholder, type = 'text', dir, className = '', style = {}, autoFocus, onKeyDown }) {
  return (
    <input
      type={type}
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      dir={dir}
      autoFocus={autoFocus}
      className={`w-full px-4 py-3 rounded-2xl text-base outline-none transition-all focus:scale-[1.01] ${className}`}
      style={{
        background: C.bg,
        color: C.text,
        border: `1px solid ${C.border}`,
        fontFamily: '"Cairo", sans-serif',
        fontWeight: 500,
        ...style,
      }}
    />
  );
}

// ============================================================================
//  LOGIN / IDENTITY SCREEN
// ============================================================================

function LoginScreen({ config, onLogin, onBootstrap }) {
  const [mode, setMode] = useState('home'); // 'home' | 'trainer' | 'manager' | 'pin'
  const [pw, setPw] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [selectedTrainer, setSelectedTrainer] = useState(null);
  const [pin, setPin] = useState('');
  const [pinErr, setPinErr] = useState('');

  const trainers = config?.trainers || [];

  function tryManager() {
    if (pw === config.managerPassword) {
      onLogin({ type: 'manager' });
    } else {
      setPwErr('كلمة السر خاطئة / Wrong password');
      setTimeout(() => setPwErr(''), 2500);
    }
  }

  function tryPin() {
    if (!selectedTrainer) return;
    if (pin === selectedTrainer.pin) {
      onLogin({ type: 'trainer', trainerId: selectedTrainer.id });
    } else {
      setPinErr('PIN غير صحيح / Wrong PIN');
      setPin('');
      setTimeout(() => setPinErr(''), 2500);
    }
  }

  function selectTrainer(t) {
    setSelectedTrainer(t);
    setPin('');
    setPinErr('');
    setMode('pin');
  }

  // Auto-verify when PIN reaches 4 digits
  useEffect(() => {
    if (mode !== 'pin' || pin.length !== 4 || !selectedTrainer) return;

    const timer = setTimeout(() => {
      // Find the freshest version of this trainer from config in case it was just updated
      const fresh = (config?.trainers || []).find(t => t.id === selectedTrainer.id) || selectedTrainer;

      if (!fresh.pin) {
        setPinErr('لم يتم إعداد PIN — تواصل مع المدير');
        setPin('');
        setTimeout(() => setPinErr(''), 3500);
        return;
      }

      if (pin === String(fresh.pin)) {
        onLogin({ type: 'trainer', trainerId: fresh.id });
      } else {
        setPinErr('PIN غير صحيح / Wrong PIN');
        setPin('');
        setTimeout(() => setPinErr(''), 2500);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [pin, mode, selectedTrainer, config, onLogin]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 relative overflow-hidden"
      style={{ background: C.bgGrad }}>

      {/* Decorative blurs */}
      <div className="absolute -top-20 -right-20 w-72 h-72 rounded-full opacity-20 blur-3xl"
           style={{ background: C.accent }} />
      <div className="absolute -bottom-20 -left-20 w-72 h-72 rounded-full opacity-15 blur-3xl"
           style={{ background: C.gold }} />

      <div className="relative z-10 w-full max-w-md">

        {/* Logo / Title */}
        <div className="text-center mb-10">
          <h1 className="text-4xl mb-1 leading-none"
              style={{ fontFamily: '"Bebas Neue", sans-serif', color: C.text, letterSpacing: '0.03em' }}>
            PERSONAL TRAINER<br/>
            <span style={{ color: C.accent }}>SCHEDULE</span>
          </h1>
        </div>

        {/* Card */}
        <div className="rounded-3xl p-6 backdrop-blur"
          style={{ background: 'rgba(20,26,46,0.7)', border: `1px solid ${C.border}` }}>

          {mode === 'home' && (
            <>
              <button onClick={() => setMode('trainer')}
                className="w-full p-5 rounded-2xl mb-3 flex items-center justify-end transition-all active:scale-[0.98]"
                style={{ background: C.bg, border: `1px solid ${C.border}` }}>
                <div className="text-right" style={{ fontFamily: '"Cairo", sans-serif' }}>
                  <div className="font-black text-lg" style={{ color: C.text }}>مدرب شخصي</div>
                  <div className="text-xs" style={{ color: C.muted }}>Personal Trainer</div>
                </div>
              </button>

              <button onClick={() => setMode('manager')}
                className="w-full p-5 rounded-2xl flex items-center justify-end transition-all active:scale-[0.98]"
                style={{ background: C.bg, border: `1px solid ${C.border}` }}>
                <div className="text-right" style={{ fontFamily: '"Cairo", sans-serif' }}>
                  <div className="font-black text-lg" style={{ color: C.text }}>مدير رياضي</div>
                  <div className="text-xs" style={{ color: C.muted }}>Fitness Manager</div>
                </div>
              </button>
            </>
          )}

          {mode === 'trainer' && (
            <>
              <button onClick={() => setMode('home')}
                className="text-xs mb-4 opacity-60" style={{ color: C.text }}>← رجوع</button>
              <h2 className="text-xl mb-4 font-bold text-center" style={{ color: C.text, fontFamily: '"Cairo", sans-serif' }}>
                اختر اسمك
              </h2>

              {trainers.length === 0 && (
                <div className="text-center py-8 mb-2"
                     style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
                  <div className="text-4xl mb-3 opacity-50">🔒</div>
                  لا يوجد مدربين مسجلين بعد.<br/>
                  <span className="text-xs opacity-70">تواصل مع المدير لإضافتك للنظام.</span>
                  <div className="text-[10px] opacity-50 mt-2">Contact the manager to be added.</div>
                </div>
              )}

              <div className="space-y-2 max-h-[55vh] overflow-y-auto">
                {trainers.map(t => (
                  <button key={t.id}
                    onClick={() => selectTrainer(t)}
                    className="w-full p-4 rounded-2xl flex items-center gap-3 text-right transition-all active:scale-[0.98]"
                    style={{ background: C.bg, border: `1px solid ${C.border}` }}>
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center font-black"
                         style={{ background: C.accent, color: C.text }}>
                      {t.name.charAt(0)}
                    </div>
                    <div className="flex-1 text-right" style={{ fontFamily: '"Cairo", sans-serif' }}>
                      <div className="font-bold" style={{ color: C.text }}>{t.name}</div>
                      <div className="text-xs" style={{ color: C.muted }}>{t.club}</div>
                    </div>
                    <div className="opacity-30" style={{ color: C.text }}>🔒</div>
                  </button>
                ))}
              </div>
            </>
          )}

          {mode === 'pin' && selectedTrainer && (
            <>
              <button onClick={() => { setMode('trainer'); setPin(''); setPinErr(''); }}
                className="text-xs mb-4 opacity-60" style={{ color: C.text }}>← رجوع</button>

              <div className="text-center mb-5">
                <div className="w-16 h-16 rounded-2xl mx-auto mb-3 flex items-center justify-center font-black text-2xl"
                     style={{ background: C.accent, color: C.text }}>
                  {selectedTrainer.name.charAt(0)}
                </div>
                <div className="font-black text-lg mb-1" style={{ color: C.text, fontFamily: '"Cairo", sans-serif' }}>
                  {selectedTrainer.name}
                </div>
                <div className="text-xs" style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
                  أدخل الرقم السري للدخول
                </div>
              </div>

              {/* PIN display dots */}
              <div className="flex justify-center gap-3 mb-5">
                {[0,1,2,3].map(i => (
                  <div key={i} className="w-4 h-4 rounded-full transition-all"
                       style={{
                         background: i < pin.length ? C.accent : 'transparent',
                         border: `2px solid ${i < pin.length ? C.accent : C.border}`,
                         transform: pinErr ? `translateX(${(i % 2 === 0 ? -4 : 4)}px)` : 'none',
                       }} />
                ))}
              </div>

              {pinErr && (
                <div className="text-sm mb-3 text-center font-bold" style={{ color: C.accent, fontFamily: '"Cairo", sans-serif' }}>
                  {pinErr}
                </div>
              )}

              {/* Numpad */}
              <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto">
                {['1','2','3','4','5','6','7','8','9'].map(n => (
                  <button key={n}
                    onClick={() => setPin(prev => prev.length < 4 ? prev + n : prev)}
                    className="aspect-square rounded-2xl text-2xl font-black active:scale-95 transition-all"
                    style={{
                      background: C.bg,
                      color: C.text,
                      border: `1px solid ${C.border}`,
                      fontFamily: '"Bebas Neue", sans-serif',
                    }}>
                    {n}
                  </button>
                ))}
                <div /> {/* empty cell */}
                <button onClick={() => setPin(prev => prev.length < 4 ? prev + '0' : prev)}
                  className="aspect-square rounded-2xl text-2xl font-black active:scale-95"
                  style={{ background: C.bg, color: C.text, border: `1px solid ${C.border}`, fontFamily: '"Bebas Neue", sans-serif' }}>
                  0
                </button>
                <button onClick={() => setPin(prev => prev.slice(0, -1))}
                  className="aspect-square rounded-2xl text-xl font-bold active:scale-95"
                  style={{ background: C.bg, color: C.muted, border: `1px solid ${C.border}` }}>
                  ⌫
                </button>
              </div>
            </>
          )}

          {mode === 'manager' && (
            <>
              <button onClick={() => { setMode('home'); setPw(''); setPwErr(''); }}
                className="text-xs mb-4 opacity-60" style={{ color: C.text }}>← رجوع</button>
              <h2 className="text-xl mb-4 font-bold text-center" style={{ color: C.text, fontFamily: '"Cairo", sans-serif' }}>
                دخول المدير
              </h2>
              <label className="block text-xs mb-1 px-1" style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
                كلمة السر / Password
              </label>
              <Input type="password" value={pw} onChange={e => setPw(e.target.value)}
                placeholder="••••••" autoFocus className="mb-3"
                onKeyDown={e => e.key === 'Enter' && tryManager()} />
              {pwErr && (
                <div className="text-sm mb-3 text-center" style={{ color: C.accent, fontFamily: '"Cairo", sans-serif' }}>
                  {pwErr}
                </div>
              )}
              <Btn className="w-full" onClick={tryManager}>دخول</Btn>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
//  SLOT INPUT MODAL
// ============================================================================

function SlotModal({ open, onClose, dayLabel, timeLabel, value, onSave, onDelete }) {
  const [v, setV] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setV(value || '');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open, value]);

  if (!open) return null;

  function handleSave() {
    const trimmed = v.trim();
    if (trimmed) onSave(trimmed);
    else onDelete();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center p-0 sm:p-4"
         style={{ background: 'rgba(0,0,0,0.7)' }}
         onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6 animate-[slideUp_0.2s_ease-out]"
           style={{ background: C.card, border: `1px solid ${C.border}` }}
           onClick={e => e.stopPropagation()}>

        <div className="flex items-center gap-3 mb-5">
          <div className="px-3 py-2 rounded-xl font-bold text-sm"
               style={{ background: C.gold, color: C.bg, fontFamily: '"Cairo", sans-serif' }}>
            {timeLabel}
          </div>
          <div className="px-3 py-2 rounded-xl font-bold text-sm"
               style={{ background: C.bg, color: C.text, fontFamily: '"Cairo", sans-serif' }}>
            {dayLabel}
          </div>
        </div>

        <label className="block text-xs mb-2 px-1" style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
          اسم العميل / Client Name
        </label>
        <input
          ref={inputRef}
          value={v}
          onChange={e => setV(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSave()}
          placeholder="مثال: محمد أحمد ★"
          dir="rtl"
          className="w-full px-4 py-4 rounded-2xl text-lg outline-none mb-5"
          style={{
            background: C.bg,
            color: C.text,
            border: `2px solid ${C.accent}`,
            fontFamily: '"Cairo", sans-serif',
            fontWeight: 700,
          }}
        />

        <div className="flex gap-2">
          {value && (
            <Btn variant="ghost" onClick={() => { onDelete(); onClose(); }}
                 style={{ color: C.accent }}>
              حذف
            </Btn>
          )}
          <Btn variant="ghost" onClick={onClose} className="flex-1">إلغاء</Btn>
          <Btn onClick={handleSave} className="flex-1">حفظ</Btn>
        </div>
      </div>

      <style>{`
        @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
      `}</style>
    </div>
  );
}

// ============================================================================
//  TRAINER VIEW
// ============================================================================

function TrainerView({ config, trainer, onLogout }) {
  const [week, setWeek] = useState(1);
  // sessions and notes mirror the cache; updates trigger re-render
  const [sessions, setSessions] = useState(() => getCachedSessions(trainer.id, 1));
  const [notes, setNotes] = useState(() => getCachedNotes(trainer.id, 1));
  const [loading, setLoading] = useState(!hasLoadedFromStorage.has(ck(trainer.id, 1)));
  const [slotModal, setSlotModal] = useState(null);
  const [saveFlash, setSaveFlash] = useState(false);
  const [monthlyTotal, setMonthlyTotal] = useState(() => getMonthlyTotal(trainer.id));
  const [weekCounts, setWeekCounts] = useState(() => monthlyCache.get(trainer.id) || {1:0,2:0,3:0,4:0,5:0});

  // Hydrate ALL weeks from storage on first mount for this trainer.
  // This populates the cache once. Subsequent week-switches read from cache instantly.
  useEffect(() => {
    let cancel = false;
    (async () => {
      await hydrateAllWeeks(trainer.id);
      if (cancel) return;
      // Sync local state from now-populated cache
      setSessions({ ...getCachedSessions(trainer.id, week) });
      setNotes(getCachedNotes(trainer.id, week));
      setMonthlyTotal(getMonthlyTotal(trainer.id));
      setWeekCounts({ ...(monthlyCache.get(trainer.id) || {1:0,2:0,3:0,4:0,5:0}) });
      setLoading(false);
    })();
    return () => { cancel = true; };
  }, [trainer.id]); // eslint-disable-line

  // When user switches week, read from cache instantly (no async wait)
  useEffect(() => {
    setSessions({ ...getCachedSessions(trainer.id, week) });
    setNotes(getCachedNotes(trainer.id, week));
  }, [week, trainer.id]);

  const range = useMemo(() => getWeekRange(config.year, config.month, week), [config, week]);

  // Days ordered by the weekday the month starts on (e.g., if month starts Friday, Fri is first)
  const orderedDays = useMemo(
    () => getOrderedDays(config.year, config.month),
    [config.year, config.month]
  );

  const dailyCounts = useMemo(() => {
    const counts = {};
    DAYS.forEach(d => { counts[d.key] = 0; });
    Object.keys(sessions).forEach(k => {
      if (sessions[k] && sessions[k].trim()) {
        const day = k.split('_')[0];
        if (counts[day] !== undefined) counts[day]++;
      }
    });
    return counts;
  }, [sessions]);

  const weeklyTotal = Object.values(dailyCounts).reduce((a, b) => a + b, 0);

  function saveSlot(dayKey, timeKey, value) {
    const key = `${dayKey}_${timeKey}`;
    const trimmed = value ? String(value).trim() : '';

    // ===== Step 1: SYNCHRONOUS cache update (single source of truth) =====
    const current = getCachedSessions(trainer.id, week);
    const next = { ...current };
    if (trimmed) next[key] = trimmed;
    else delete next[key];
    setCachedSessions(trainer.id, week, next);

    // Recompute the monthly counts from cache (instantly accurate)
    const newCounts = recomputeMonthlyCounts(trainer.id);

    // ===== Step 2: Trigger React re-render =====
    setSessions({ ...next });
    setMonthlyTotal(newCounts[1] + newCounts[2] + newCounts[3] + newCounts[4] + newCounts[5]);
    setWeekCounts({ ...newCounts });

    setSaveFlash(true);
    setTimeout(() => setSaveFlash(false), 1500);

    // ===== Step 3: Persist to storage in the background (best-effort) =====
    sgSet(`sched:${trainer.id}:w${week}`, next).catch(e =>
      console.error('[saveSlot] storage write failed (data still in memory):', e)
    );
  }

  const notesTimer = useRef(null);
  function updateNotes(v) {
    // Update cache + React state immediately
    setCachedNotes(trainer.id, week, v);
    setNotes(v);
    // Debounced storage persist
    clearTimeout(notesTimer.current);
    notesTimer.current = setTimeout(() => {
      sgSet(`notes:${trainer.id}:w${week}`, v).catch(e =>
        console.error('[updateNotes] storage write failed:', e)
      );
    }, 600);
  }

  if (!range) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6"
           style={{ background: C.bgGrad, color: C.text, fontFamily: '"Cairo", sans-serif' }}>
        <div className="text-6xl mb-4">📅</div>
        <div className="text-xl font-bold mb-2">الأسبوع 5 غير متاح هذا الشهر</div>
        <div className="text-sm opacity-60 mb-6">Week 5 is not available in {MONTHS_EN[config.month-1]}</div>
        <Btn onClick={() => setWeek(1)}>العودة للأسبوع 1</Btn>
      </div>
    );
  }

  return (
    <div className="flex flex-col" style={{ height: '100vh', background: C.bg, color: C.text, overflow: 'hidden' }}>

      {/* ── TOP: Header + Week tabs + Stats banner (does NOT scroll) ── */}
      <div className="flex-shrink-0" style={{ background: C.bg }}>
        <div className="px-4 py-3 flex items-center justify-between">
          <button onClick={onLogout} className="opacity-60 active:opacity-100 px-2 py-1 text-sm">
            ↩ خروج
          </button>
          <div className="text-center flex items-center gap-2">
            <div>
              <div className="text-[9px] tracking-[0.25em] opacity-50">PERSONAL TRAINER SCHEDULE</div>
              <div className="font-black text-sm" style={{ fontFamily: '"Cairo", sans-serif' }}>
                {trainer.name}
              </div>
            </div>
            <div className="px-2.5 py-1 rounded-lg flex flex-col items-center justify-center"
                 style={{ background: C.accent, minWidth: 58 }}
                 title="إجمالي حصص الشهر">
              <div className="text-[8px] opacity-90 leading-none" style={{ fontFamily: '"Bebas Neue", sans-serif', letterSpacing: '0.08em' }}>TOTAL PTC</div>
              <div className="font-black text-base leading-none mt-0.5" style={{ fontFamily: '"Bebas Neue", sans-serif' }}>
                {monthlyTotal}
              </div>
            </div>
          </div>
          <div className={`w-3 h-3 rounded-full transition-all ${saveFlash ? '' : 'opacity-30'}`}
               style={{ background: saveFlash ? C.green : C.faint }} />
        </div>

        {/* Week selector */}
        <div className="px-3 pb-3 flex gap-2 overflow-x-auto no-scrollbar">
          {[1,2,3,4,5].map(w => {
            const r = getWeekRange(config.year, config.month, w);
            const isActive = w === week;
            return (
              <button key={w}
                onClick={() => setWeek(w)}
                disabled={!r}
                className="flex-shrink-0 px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-30"
                style={{
                  background: isActive ? C.accent : C.card,
                  color: C.text,
                  border: `1px solid ${isActive ? C.accent : C.border}`,
                  fontFamily: '"Cairo", sans-serif',
                  boxShadow: isActive ? '0 4px 12px rgba(255,61,90,0.3)' : 'none',
                }}>
                W{w}
                {r && <div className="text-[9px] opacity-80 mt-0.5">
                  {fmtDate(r.from)} – {fmtDate(r.to)}
                </div>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Stats banner */}
      <div className="px-4 pt-4">
        <div className="rounded-3xl p-5 flex items-center justify-between"
             style={{ background: `linear-gradient(135deg, ${C.accent} 0%, ${C.accentHi} 100%)` }}>
          <div>
            <div className="text-xs opacity-80 mb-1" style={{ fontFamily: '"Cairo", sans-serif' }}>
              إجمالي حصص الأسبوع
            </div>
            <div className="text-[10px] opacity-70">Total Sessions This Week</div>
          </div>
          <div className="text-6xl leading-none font-black"
               style={{ fontFamily: '"Bebas Neue", sans-serif' }}>
            {weeklyTotal}
          </div>
        </div>
      </div>
      {/* ── END of fixed top section ── */}

      {/* ── MIDDLE: Scrollable area containing the schedule + notes ── */}
      <div className="flex-1 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}>

      {/* Schedule Grid — narrow columns so everything fits without nested scrolling */}
      <div className="px-2 pt-4 pb-4">
        {loading ? (
          <div className="flex justify-center py-16"><Spinner /></div>
        ) : (
          <div className="rounded-2xl overflow-hidden"
               style={{ background: C.card, border: `1px solid ${C.border}` }}>

            {/* ═══ STICKY HEADER ROW (stays visible while scrolling) ═══ */}
            <div className="flex sticky top-0 z-20" dir="rtl"
                 style={{ background: C.card, boxShadow: `0 2px 8px ${C.bg}cc` }}>
              {/* Time column header */}
              <div className="flex-shrink-0 flex items-center justify-center font-black"
                   style={{
                     width: 56,
                     height: 56,
                     background: C.accent,
                     color: C.text,
                     fontFamily: '"Cairo", sans-serif',
                     fontSize: 11,
                     borderLeft: `2px solid ${C.border}`,
                   }}>
                الوقت
              </div>
              {/* Day headers */}
              <div className="flex flex-1 min-w-0">
                {orderedDays.map((d, dayPos) => {
                  const dayNum = getCellDayNumber(config.year, config.month, week, dayPos);
                  return (
                    <div key={d.key}
                         className="flex-1 min-w-0 flex flex-col items-center justify-center text-center"
                         style={{
                           height: 56,
                           background: C.cardHi,
                           color: C.text,
                           fontFamily: '"Cairo", sans-serif',
                           opacity: dayNum ? 1 : 0.35,
                           padding: '4px 2px',
                           borderLeft: `1px solid ${C.border}`,
                         }}>
                      <div className="font-black" style={{ fontSize: 10 }}>{d.ar}</div>
                      {dayNum && (
                        <div className="px-1 rounded font-black mt-0.5"
                             style={{ background: C.accent, color: C.text, fontFamily: '"Bebas Neue", sans-serif', fontSize: 10, lineHeight: 1.2 }}>
                          {dayNum}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ═══ BODY (time labels + cells, row by row) ═══ */}
            <div dir="rtl">
              {TIMES.map((t, idx) => (
                <div key={t.key} className="flex">
                  {/* Time label */}
                  <div className="flex-shrink-0 flex items-center justify-center font-bold"
                       style={{
                         width: 56,
                         height: 78,
                         background: C.gold,
                         color: C.bg,
                         fontFamily: 'monospace',
                         fontSize: 11,
                         lineHeight: 1.1,
                         padding: '0 2px',
                         textAlign: 'center',
                         borderLeft: `2px solid ${C.border}`,
                       }}>
                    {t.label}
                  </div>
                  {/* Cells for each day */}
                  <div className="flex flex-1 min-w-0">
                    {orderedDays.map((d, dayPos) => {
                      const dayNum = getCellDayNumber(config.year, config.month, week, dayPos);
                      const outOfMonth = !dayNum;
                      const slotKey = `${d.key}_${t.key}`;
                      const client = sessions[slotKey];
                      const filled = !!client;
                      const rowBg = idx % 2 === 0 ? C.card : C.bg;

                      return (
                        <div key={d.key}
                             className="flex-1 min-w-0"
                             onClick={() => {
                               if (outOfMonth) return;
                               setSlotModal({
                                 dayKey: d.key,
                                 timeKey: t.key,
                                 timeLabel: t.label,
                                 value: client,
                               });
                             }}
                             style={{
                               height: 78,
                               padding: '5px 4px',
                               background: outOfMonth
                                 ? `${C.border}44`
                                 : filled ? `${C.accent}33` : rowBg,
                               color: filled ? C.text : C.faint,
                               fontFamily: '"Cairo", sans-serif',
                               borderTop: `1px solid ${C.border}`,
                               borderLeft: `1px solid ${C.border}`,
                               opacity: outOfMonth ? 0.4 : 1,
                               cursor: outOfMonth ? 'default' : 'pointer',
                               display: 'flex',
                               alignItems: 'center',
                               justifyContent: 'center',
                               overflow: 'hidden',
                             }}>
                          {outOfMonth ? (
                            <div style={{ color: C.faint, fontSize: 14 }}>—</div>
                          ) : filled ? (
                            <AutoFitText text={client} maxSize={13} minSize={7} color={C.text} />
                          ) : (
                            <div style={{ color: C.faint, fontSize: 14 }}>+</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

          </div>
        )}
      </div>

      {/* Notes */}
      <div className="px-3 mt-5 pb-8">
        <div className="text-xs mb-2 px-2 opacity-70" style={{ fontFamily: '"Cairo", sans-serif' }}>
          📝 ملاحظات الأسبوع · Weekly Notes
        </div>
        <textarea
          value={notes}
          onChange={e => updateNotes(e.target.value)}
          placeholder="اكتب أي ملاحظات هنا..."
          dir="rtl"
          rows={3}
          className="w-full px-4 py-3 rounded-2xl outline-none resize-none"
          style={{
            background: C.card,
            color: C.text,
            border: `1px solid ${C.border}`,
            fontFamily: '"Cairo", sans-serif',
          }}
        />
      </div>

      </div>
      {/* ── END of scrollable middle ── */}

      <SlotModal
        open={!!slotModal}
        onClose={() => setSlotModal(null)}
        dayLabel={DAYS.find(d => d.key === slotModal?.dayKey)?.ar}
        timeLabel={slotModal?.timeLabel}
        value={slotModal?.value}
        onSave={(v) => saveSlot(slotModal.dayKey, slotModal.timeKey, v)}
        onDelete={() => saveSlot(slotModal.dayKey, slotModal.timeKey, '')}
      />
    </div>
  );
}

// ============================================================================
//  MANAGER DASHBOARD
// ============================================================================

function ManagerDashboard({ config, onConfigChange, onLogout, onOpenTrainer }) {
  const [year, setYear] = useState(config.year);
  const [month, setMonth] = useState(config.month);
  const [showSettings, setShowSettings] = useState(false);
  const [allData, setAllData] = useState({}); // { [trainerId]: { w1: count, w2:..., total } }
  const [loading, setLoading] = useState(true);
  const [activeWeek, setActiveWeek] = useState(1);
  const [confirmDel, setConfirmDel] = useState(null);
  const [showAddTrainer, setShowAddTrainer] = useState(false);
  const [newName, setNewName] = useState('');
  const [newClub, setNewClub] = useState('');
  const [newPin, setNewPin] = useState('');
  const [resetPinFor, setResetPinFor] = useState(null);
  const [resetPinValue, setResetPinValue] = useState('');

  // Sync local controls to config when changed
  useEffect(() => { setYear(config.year); setMonth(config.month); }, [config.year, config.month]);

  // Aggregate all trainer data — uses the shared cache so it stays in sync
  // with any other open view of the app.
  async function loadAll() {
    setLoading(true);
    const data = {};
    for (const t of config.trainers) {
      // Make sure this trainer's data is hydrated into the cache
      await hydrateAllWeeks(t.id);
      const counts = monthlyCache.get(t.id) || { 1:0, 2:0, 3:0, 4:0, 5:0 };
      data[t.id] = {
        ...counts,
        total: counts[1] + counts[2] + counts[3] + counts[4] + counts[5],
      };
    }
    setAllData(data);
    setLoading(false);
  }
  useEffect(() => { loadAll(); }, [config.trainers.length]); // eslint-disable-line

  // Refresh aggregates every 5 seconds so the manager sees updates from trainers
  useEffect(() => {
    const id = setInterval(() => {
      // Mark every trainer's data as not-loaded so hydrateAllWeeks re-fetches
      for (const t of config.trainers) {
        for (let w = 1; w <= 5; w++) hasLoadedFromStorage.delete(ck(t.id, w));
      }
      loadAll();
    }, 5000);
    return () => clearInterval(id);
  }, [config.trainers.length]); // eslint-disable-line

  async function commitConfig() {
    const newCfg = { ...config, year: Number(year), month: Number(month) };
    await onConfigChange(newCfg);
    setShowSettings(false);
  }

  async function removeTrainer(id) {
    const newCfg = { ...config, trainers: config.trainers.filter(t => t.id !== id) };
    // Also clean up that trainer's storage
    for (let w = 1; w <= 5; w++) {
      try { await window.storage.delete(`sched:${id}:w${w}`, true); } catch {}
      try { await window.storage.delete(`notes:${id}:w${w}`, true); } catch {}
    }
    await onConfigChange(newCfg);
    setConfirmDel(null);
  }

  async function addTrainer() {
    const name = newName.trim();
    if (!name || newPin.length !== 4) return;
    const newId = `t${config.nextTrainerId}`;
    const newCfg = {
      ...config,
      trainers: [...config.trainers, { id: newId, name, club: newClub.trim() || '—', pin: newPin }],
      nextTrainerId: config.nextTrainerId + 1,
    };
    await onConfigChange(newCfg);
    setShowAddTrainer(false);
    setNewName(''); setNewClub(''); setNewPin('');
  }

  async function resetPin() {
    if (!resetPinFor || resetPinValue.length !== 4) return;
    const newCfg = {
      ...config,
      trainers: config.trainers.map(t =>
        t.id === resetPinFor.id ? { ...t, pin: resetPinValue } : t
      ),
    };
    await onConfigChange(newCfg);
    setResetPinFor(null);
    setResetPinValue('');
  }

  const totals = useMemo(() => {
    let grand = 0, weekT = 0;
    config.trainers.forEach(t => {
      grand += allData[t.id]?.total || 0;
      weekT += allData[t.id]?.[activeWeek] || 0;
    });
    return { grand, weekT };
  }, [allData, config.trainers, activeWeek]);

  const topTrainer = useMemo(() => {
    let best = null, bestCount = -1;
    config.trainers.forEach(t => {
      const c = allData[t.id]?.[activeWeek] || 0;
      if (c > bestCount) { best = t; bestCount = c; }
    });
    return bestCount > 0 ? { ...best, count: bestCount } : null;
  }, [allData, config.trainers, activeWeek]);

  return (
    <div className="min-h-screen pb-20" style={{ background: C.bg, color: C.text }}>

      {/* Header */}
      <div style={{
             background: C.bg,
             borderBottom: `1px solid ${C.border}`,
           }}>
        <div className="px-4 py-3 flex items-center justify-between">
          <button onClick={onLogout} className="opacity-60 active:opacity-100 px-2 py-1 text-sm">
            ↩ خروج
          </button>
          <div className="text-center">
            <div className="text-[9px] tracking-[0.25em] opacity-50">PERSONAL TRAINER SCHEDULE</div>
            <div className="font-black text-sm" style={{ fontFamily: '"Cairo", sans-serif' }}>
              مدير رياضي · Fitness Manager
            </div>
          </div>
          <button onClick={() => setShowSettings(true)}
                  className="opacity-70 active:opacity-100 px-2 py-1 text-lg">
            ⚙️
          </button>
        </div>
      </div>

      {/* Month banner */}
      <div className="px-4 pt-4">
        <div className="rounded-3xl p-5"
             style={{ background: `linear-gradient(135deg, ${C.card} 0%, ${C.cardHi} 100%)`, border: `1px solid ${C.border}` }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs opacity-60 mb-1" style={{ fontFamily: '"Cairo", sans-serif' }}>الشهر الحالي</div>
              <div className="text-3xl font-black" style={{ fontFamily: '"Bebas Neue", sans-serif', color: C.gold }}>
                {MONTHS_EN[config.month - 1]} {config.year}
              </div>
            </div>
            <button onClick={() => setShowSettings(true)}
              className="px-3 py-2 rounded-xl text-xs"
              style={{ background: C.bg, color: C.gold, border: `1px solid ${C.gold}66`, fontFamily: '"Cairo", sans-serif' }}>
              تغيير
            </button>
          </div>
        </div>
      </div>

      {/* Week selector */}
      <div className="px-3 pt-4 flex gap-2 overflow-x-auto no-scrollbar">
        {[1,2,3,4,5].map(w => {
          const r = getWeekRange(config.year, config.month, w);
          const isActive = w === activeWeek;
          return (
            <button key={w}
              onClick={() => setActiveWeek(w)}
              disabled={!r}
              className="flex-shrink-0 px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-30"
              style={{
                background: isActive ? C.accent : C.card,
                color: C.text,
                border: `1px solid ${isActive ? C.accent : C.border}`,
                fontFamily: '"Cairo", sans-serif',
              }}>
              W{w}
              {r && <div className="text-[9px] opacity-80 mt-0.5">{fmtDate(r.from)}–{fmtDate(r.to)}</div>}
            </button>
          );
        })}
      </div>

      {/* Stats row */}
      <div className="px-3 pt-4 grid grid-cols-3 gap-2">
        <div className="rounded-2xl p-3 text-center" style={{ background: C.card, border: `1px solid ${C.border}` }}>
          <div className="text-3xl font-black" style={{ fontFamily: '"Bebas Neue", sans-serif', color: C.green }}>
            {totals.weekT}
          </div>
          <div className="text-[10px] opacity-60 mt-1" style={{ fontFamily: '"Cairo", sans-serif' }}>
            حصص الأسبوع
          </div>
        </div>
        <div className="rounded-2xl p-3 text-center" style={{ background: C.card, border: `1px solid ${C.border}` }}>
          <div className="text-3xl font-black" style={{ fontFamily: '"Bebas Neue", sans-serif', color: C.gold }}>
            {totals.grand}
          </div>
          <div className="text-[10px] opacity-60 mt-1" style={{ fontFamily: '"Cairo", sans-serif' }}>
            إجمالي الشهر
          </div>
        </div>
        <div className="rounded-2xl p-3 text-center" style={{ background: C.card, border: `1px solid ${C.border}` }}>
          <div className="text-3xl font-black" style={{ fontFamily: '"Bebas Neue", sans-serif', color: C.accent }}>
            {config.trainers.length}
          </div>
          <div className="text-[10px] opacity-60 mt-1" style={{ fontFamily: '"Cairo", sans-serif' }}>
            عدد المدربين
          </div>
        </div>
      </div>

      {/* Top performer */}
      {topTrainer && (
        <div className="px-3 pt-4">
          <div className="rounded-2xl p-4 flex items-center gap-3"
               style={{ background: `linear-gradient(135deg, ${C.gold}22 0%, transparent 100%)`, border: `1px solid ${C.gold}55` }}>
            <div className="text-2xl">🏆</div>
            <div className="flex-1" style={{ fontFamily: '"Cairo", sans-serif' }}>
              <div className="text-[10px] opacity-70">الأفضل هذا الأسبوع · Top performer</div>
              <div className="font-black" style={{ color: C.gold }}>{topTrainer.name}</div>
            </div>
            <div className="text-2xl font-black" style={{ color: C.gold, fontFamily: '"Bebas Neue", sans-serif' }}>
              {topTrainer.count}
            </div>
          </div>
        </div>
      )}

      {/* Trainers list */}
      <div className="px-3 pt-5">
        <div className="flex items-center justify-between mb-3 px-1">
          <h3 className="font-black text-sm opacity-80" style={{ fontFamily: '"Cairo", sans-serif' }}>
            المدربين ({config.trainers.length})
          </h3>
          <button onClick={() => setShowAddTrainer(true)}
            className="px-3 py-1.5 rounded-xl text-xs font-bold active:scale-95"
            style={{ background: C.accent, color: C.text, fontFamily: '"Cairo", sans-serif' }}>
            + مدرب جديد
          </button>
        </div>

        {loading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : config.trainers.length === 0 ? (
          <div className="text-center py-12 rounded-2xl" style={{ background: C.card, border: `1px dashed ${C.border}`, fontFamily: '"Cairo", sans-serif' }}>
            <div className="text-5xl mb-3 opacity-40">👥</div>
            <div className="font-bold mb-2" style={{ color: C.text }}>ابدأ بإضافة مدربين</div>
            <div className="text-xs opacity-60 mb-4" style={{ color: C.muted }}>اضغط "+ مدرب جديد" لإضافة أول مدرب</div>
          </div>
        ) : (
          <div className="space-y-2">
            {[...config.trainers]
              .sort((a, b) => (allData[b.id]?.[activeWeek] || 0) - (allData[a.id]?.[activeWeek] || 0))
              .map(t => {
                const c = allData[t.id]?.[activeWeek] || 0;
                const maxC = Math.max(1, ...Object.values(allData).map(d => d?.[activeWeek] || 0));
                const pct = (c / maxC) * 100;
                return (
                  <div key={t.id}
                    className="rounded-2xl p-4 relative overflow-hidden"
                    style={{ background: C.card, border: `1px solid ${C.border}` }}>

                    {/* Progress bar background */}
                    <div className="absolute inset-y-0 right-0 transition-all"
                         style={{
                           width: `${pct}%`,
                           background: `linear-gradient(90deg, transparent 0%, ${C.accent}22 100%)`,
                         }} />

                    <div className="relative flex items-center gap-3">
                      <button
                        onClick={() => onOpenTrainer(t)}
                        className="w-11 h-11 rounded-xl flex items-center justify-center font-black active:scale-95"
                        style={{ background: C.accent, color: C.text }}>
                        {t.name.charAt(0)}
                      </button>
                      <button
                        onClick={() => onOpenTrainer(t)}
                        className="flex-1 text-right active:opacity-70 min-w-0"
                        style={{ fontFamily: '"Cairo", sans-serif' }}>
                        <div className="font-bold truncate" style={{ color: C.text }}>{t.name}</div>
                        {!t.pin ? (
                          <button
                            onClick={(e) => { e.stopPropagation(); setResetPinFor(t); setResetPinValue(''); }}
                            className="text-[10px] mt-0.5 px-2 py-0.5 rounded-md"
                            style={{ background: `${C.accent}33`, color: C.accent }}>
                            ⚠️ لم يتم تعيين PIN — اضغط لتعيينه
                          </button>
                        ) : (
                          <div className="text-[10px] opacity-60 truncate">{t.club}</div>
                        )}
                      </button>
                      <div className="text-center flex-shrink-0">
                        <div className="text-2xl font-black leading-none"
                             style={{ fontFamily: '"Bebas Neue", sans-serif',
                                      color: c > 0 ? C.green : C.faint }}>
                          {c}
                        </div>
                        <div className="text-[9px] opacity-60 mt-0.5">حصة</div>
                      </div>
                      <div className="flex flex-col gap-1 flex-shrink-0">
                        <button
                          onClick={() => { setResetPinFor(t); setResetPinValue(''); }}
                          className="w-7 h-7 rounded-lg opacity-50 active:opacity-100 text-xs flex items-center justify-center"
                          style={{ background: C.bg, border: `1px solid ${C.border}` }}
                          title="إعادة تعيين PIN">
                          🔑
                        </button>
                        <button
                          onClick={() => setConfirmDel(t)}
                          className="w-7 h-7 rounded-lg opacity-50 active:opacity-100 text-xs flex items-center justify-center"
                          style={{ background: C.bg, border: `1px solid ${C.border}`, color: C.accent }}
                          title="حذف">
                          ✕
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* Add Trainer modal */}
      {showAddTrainer && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
             style={{ background: 'rgba(0,0,0,0.75)' }}
             onClick={() => setShowAddTrainer(false)}>
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6 max-h-[90vh] overflow-y-auto"
               style={{ background: C.card, border: `1px solid ${C.border}` }}
               onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-black mb-1 text-center" style={{ fontFamily: '"Cairo", sans-serif' }}>
              👤 إضافة مدرب جديد
            </h2>
            <p className="text-xs text-center mb-5 opacity-60" style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
              Add a new trainer to the system
            </p>

            <label className="block text-xs mb-1 px-1 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              الاسم / Name
            </label>
            <Input value={newName} onChange={e => setNewName(e.target.value)}
              placeholder="مثال: أحمد حسن" dir="rtl" className="mb-3" />

            <label className="block text-xs mb-1 px-1 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              النادي / Club
            </label>
            <Input value={newClub} onChange={e => setNewClub(e.target.value)}
              placeholder="مثال: Fitness Time - Khobar" dir="rtl" className="mb-4" />

            <label className="block text-xs mb-2 px-1 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              الرقم السري (4 أرقام) / 4-digit PIN
            </label>

            {/* PIN dots */}
            <div className="flex justify-center gap-3 mb-4">
              {[0,1,2,3].map(i => (
                <div key={i} className="w-4 h-4 rounded-full"
                     style={{
                       background: i < newPin.length ? C.accent : 'transparent',
                       border: `2px solid ${i < newPin.length ? C.accent : C.border}`,
                     }} />
              ))}
            </div>

            {/* Numpad */}
            <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto mb-5">
              {['1','2','3','4','5','6','7','8','9'].map(n => (
                <button key={n}
                  onClick={() => setNewPin(prev => prev.length < 4 ? prev + n : prev)}
                  className="aspect-square rounded-2xl text-2xl font-black active:scale-95"
                  style={{ background: C.bg, color: C.text, border: `1px solid ${C.border}`, fontFamily: '"Bebas Neue", sans-serif' }}>
                  {n}
                </button>
              ))}
              <div />
              <button onClick={() => setNewPin(prev => prev.length < 4 ? prev + '0' : prev)}
                className="aspect-square rounded-2xl text-2xl font-black active:scale-95"
                style={{ background: C.bg, color: C.text, border: `1px solid ${C.border}`, fontFamily: '"Bebas Neue", sans-serif' }}>
                0
              </button>
              <button onClick={() => setNewPin(prev => prev.slice(0, -1))}
                className="aspect-square rounded-2xl text-xl active:scale-95"
                style={{ background: C.bg, color: C.muted, border: `1px solid ${C.border}` }}>
                ⌫
              </button>
            </div>

            <div className="flex gap-2">
              <Btn variant="ghost" onClick={() => { setShowAddTrainer(false); setNewName(''); setNewClub(''); setNewPin(''); }} className="flex-1">إلغاء</Btn>
              <Btn onClick={addTrainer} disabled={!newName.trim() || newPin.length !== 4} className="flex-1">إضافة</Btn>
            </div>

            <div className="text-[10px] mt-3 text-center opacity-50" style={{ color: C.muted, fontFamily: '"Cairo", sans-serif' }}>
              💡 سجّل الـ PIN في مكان آمن — المدرب سيحتاجه للدخول
            </div>
          </div>
        </div>
      )}

      {/* Reset PIN modal */}
      {resetPinFor && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
             style={{ background: 'rgba(0,0,0,0.75)' }}
             onClick={() => { setResetPinFor(null); setResetPinValue(''); }}>
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6"
               style={{ background: C.card, border: `1px solid ${C.border}` }}
               onClick={e => e.stopPropagation()}>
            <div className="text-center mb-4" style={{ fontFamily: '"Cairo", sans-serif' }}>
              <div className="text-4xl mb-2">🔑</div>
              <h2 className="text-xl font-black mb-1">إعادة تعيين PIN</h2>
              <p className="text-xs opacity-60" style={{ color: C.muted }}>
                للمدرب: <b style={{ color: C.text }}>{resetPinFor.name}</b>
              </p>
            </div>

            <label className="block text-xs mb-2 px-1 opacity-60 text-center" style={{ fontFamily: '"Cairo", sans-serif' }}>
              أدخل PIN جديد / New PIN
            </label>

            {/* PIN dots */}
            <div className="flex justify-center gap-3 mb-4">
              {[0,1,2,3].map(i => (
                <div key={i} className="w-4 h-4 rounded-full"
                     style={{
                       background: i < resetPinValue.length ? C.accent : 'transparent',
                       border: `2px solid ${i < resetPinValue.length ? C.accent : C.border}`,
                     }} />
              ))}
            </div>

            {/* Numpad */}
            <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto mb-5">
              {['1','2','3','4','5','6','7','8','9'].map(n => (
                <button key={n}
                  onClick={() => setResetPinValue(prev => prev.length < 4 ? prev + n : prev)}
                  className="aspect-square rounded-2xl text-2xl font-black active:scale-95"
                  style={{ background: C.bg, color: C.text, border: `1px solid ${C.border}`, fontFamily: '"Bebas Neue", sans-serif' }}>
                  {n}
                </button>
              ))}
              <div />
              <button onClick={() => setResetPinValue(prev => prev.length < 4 ? prev + '0' : prev)}
                className="aspect-square rounded-2xl text-2xl font-black active:scale-95"
                style={{ background: C.bg, color: C.text, border: `1px solid ${C.border}`, fontFamily: '"Bebas Neue", sans-serif' }}>
                0
              </button>
              <button onClick={() => setResetPinValue(prev => prev.slice(0, -1))}
                className="aspect-square rounded-2xl text-xl active:scale-95"
                style={{ background: C.bg, color: C.muted, border: `1px solid ${C.border}` }}>
                ⌫
              </button>
            </div>

            <div className="flex gap-2">
              <Btn variant="ghost" onClick={() => { setResetPinFor(null); setResetPinValue(''); }} className="flex-1">إلغاء</Btn>
              <Btn onClick={resetPin} disabled={resetPinValue.length !== 4} className="flex-1">حفظ</Btn>
            </div>
          </div>
        </div>
      )}

      {/* Settings sheet */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
             style={{ background: 'rgba(0,0,0,0.75)' }}
             onClick={() => setShowSettings(false)}>
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6"
               style={{ background: C.card, border: `1px solid ${C.border}` }}
               onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-black mb-5 text-center" style={{ fontFamily: '"Cairo", sans-serif' }}>
              ⚙️ إعدادات الشهر
            </h2>

            <label className="block text-xs mb-1 px-1 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              السنة / Year
            </label>
            <Input type="number" value={year} onChange={e => setYear(e.target.value)} className="mb-4" />

            <label className="block text-xs mb-1 px-1 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              الشهر / Month
            </label>
            <select
              value={month}
              onChange={e => setMonth(e.target.value)}
              className="w-full px-4 py-3 rounded-2xl text-base outline-none mb-5"
              style={{
                background: C.bg, color: C.text,
                border: `1px solid ${C.border}`,
                fontFamily: '"Cairo", sans-serif',
              }}>
              {MONTHS_EN.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>

            <div className="flex gap-2">
              <Btn variant="ghost" onClick={() => setShowSettings(false)} className="flex-1">إلغاء</Btn>
              <Btn onClick={commitConfig} className="flex-1">حفظ</Btn>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete dialog */}
      {confirmDel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
             style={{ background: 'rgba(0,0,0,0.75)' }}
             onClick={() => setConfirmDel(null)}>
          <div className="w-full max-w-sm rounded-3xl p-6"
               style={{ background: C.card, border: `1px solid ${C.accent}` }}
               onClick={e => e.stopPropagation()}>
            <div className="text-center mb-5" style={{ fontFamily: '"Cairo", sans-serif' }}>
              <div className="text-4xl mb-3">⚠️</div>
              <div className="font-black text-lg mb-2">حذف المدرب؟</div>
              <div className="text-sm opacity-70">سيتم حذف <b>{confirmDel.name}</b> وكل جداوله نهائياً.</div>
            </div>
            <div className="flex gap-2">
              <Btn variant="ghost" onClick={() => setConfirmDel(null)} className="flex-1">إلغاء</Btn>
              <Btn onClick={() => removeTrainer(confirmDel.id)} className="flex-1">حذف</Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
//  TRAINER DETAIL (manager viewing one trainer)
// ============================================================================

function TrainerDetail({ config, trainer, onBack }) {
  const [week, setWeek] = useState(1);
  const [sessions, setSessions] = useState(() => getCachedSessions(trainer.id, 1));
  const [notes, setNotes] = useState(() => getCachedNotes(trainer.id, 1));
  const [loading, setLoading] = useState(!hasLoadedFromStorage.has(ck(trainer.id, 1)));

  // Force re-fetch from storage when manager opens this view (so they see latest trainer data)
  useEffect(() => {
    let cancel = false;
    setLoading(true);
    (async () => {
      // Clear the "loaded" flag so hydrate fetches fresh data
      for (let w = 1; w <= 5; w++) hasLoadedFromStorage.delete(ck(trainer.id, w));
      await hydrateAllWeeks(trainer.id);
      if (cancel) return;
      setSessions({ ...getCachedSessions(trainer.id, week) });
      setNotes(getCachedNotes(trainer.id, week));
      setLoading(false);
    })();
    return () => { cancel = true; };
  }, [trainer.id]); // eslint-disable-line

  // Switching week within manager view — read from cache instantly
  useEffect(() => {
    setSessions({ ...getCachedSessions(trainer.id, week) });
    setNotes(getCachedNotes(trainer.id, week));
  }, [week, trainer.id]);

  const range = getWeekRange(config.year, config.month, week);
  const dailyCounts = useMemo(() => {
    const c = {};
    DAYS.forEach(d => c[d.key] = 0);
    Object.keys(sessions).forEach(k => {
      if (sessions[k]?.trim()) c[k.split('_')[0]]++;
    });
    return c;
  }, [sessions]);
  const total = Object.values(dailyCounts).reduce((a,b)=>a+b, 0);

  return (
    <div className="min-h-screen pb-10" style={{ background: C.bg, color: C.text }}>
      <div style={{
             background: C.bg,
             borderBottom: `1px solid ${C.border}`,
           }}>
        <div className="px-4 py-3 flex items-center justify-between">
          <button onClick={onBack} className="opacity-70 active:opacity-100 text-sm">← الرجوع</button>
          <div className="text-center">
            <div className="text-[10px] tracking-[0.3em] opacity-50">VIEWING</div>
            <div className="font-black text-sm" style={{ fontFamily: '"Cairo", sans-serif' }}>{trainer.name}</div>
          </div>
          <div className="w-12" />
        </div>
        <div className="px-3 pb-3 flex gap-2 overflow-x-auto no-scrollbar">
          {[1,2,3,4,5].map(w => {
            const r = getWeekRange(config.year, config.month, w);
            const isActive = w === week;
            return (
              <button key={w} onClick={() => setWeek(w)} disabled={!r}
                className="flex-shrink-0 px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-30"
                style={{
                  background: isActive ? C.accent : C.card, color: C.text,
                  border: `1px solid ${isActive ? C.accent : C.border}`,
                  fontFamily: '"Cairo", sans-serif',
                }}>
                W{w}{r && <div className="text-[9px] opacity-80 mt-0.5">{fmtDate(r.from)}–{fmtDate(r.to)}</div>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-4 pt-4">
        <div className="rounded-3xl p-5 flex items-center justify-between"
             style={{ background: `linear-gradient(135deg, ${C.green} 0%, #67E8F9 100%)`, color: C.bg }}>
          <div>
            <div className="text-xs opacity-80 mb-1" style={{ fontFamily: '"Cairo", sans-serif' }}>إجمالي حصص الأسبوع</div>
            <div className="text-[10px] opacity-70">Sessions This Week</div>
          </div>
          <div className="text-6xl leading-none font-black" style={{ fontFamily: '"Bebas Neue", sans-serif' }}>
            {total}
          </div>
        </div>
      </div>

      {/* Daily breakdown */}
      <div className="px-3 pt-4 grid grid-cols-7 gap-1">
        {DAYS.map(d => (
          <div key={d.key} className="rounded-xl p-2 text-center"
               style={{ background: C.card, border: `1px solid ${C.border}` }}>
            <div className="text-[10px] opacity-60 font-bold" style={{ fontFamily: '"Cairo", sans-serif' }}>
              {d.ar}
            </div>
            <div className="text-2xl font-black mt-1"
                 style={{ fontFamily: '"Bebas Neue", sans-serif',
                          color: dailyCounts[d.key] > 0 ? C.green : C.faint }}>
              {dailyCounts[d.key]}
            </div>
          </div>
        ))}
      </div>

      {/* Schedule (read-only) — grouped by DAY, only client names shown */}
      <div className="px-3 mt-4 space-y-3">
        {loading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : Object.keys(sessions).filter(k => sessions[k]?.trim()).length === 0 ? (
          <div className="rounded-3xl py-10 text-center opacity-50"
               style={{ background: C.card, border: `1px solid ${C.border}`, fontFamily: '"Cairo", sans-serif' }}>
            لا توجد حصص مسجلة هذا الأسبوع
          </div>
        ) : (
          DAYS.map(d => {
            // Collect sessions for this day, in time order
            const daySessions = TIMES
              .map(t => ({ time: t, name: sessions[`${d.key}_${t.key}`]?.trim() }))
              .filter(s => s.name);

            if (daySessions.length === 0) return null;

            return (
              <div key={d.key} className="rounded-2xl overflow-hidden"
                   style={{ background: C.card, border: `1px solid ${C.border}` }}>
                {/* Day header */}
                <div className="px-4 py-2.5 flex items-center justify-between"
                     style={{ background: `${C.accent}22`, borderBottom: `1px solid ${C.border}` }}>
                  <div className="font-black" style={{ color: C.text, fontFamily: '"Cairo", sans-serif' }}>
                    {d.ar} <span className="opacity-50 text-xs">· {d.full}</span>
                  </div>
                  <div className="text-xs px-2 py-0.5 rounded-md font-bold"
                       style={{ background: C.green, color: C.bg, fontFamily: '"Cairo", sans-serif' }}>
                    {daySessions.length}
                  </div>
                </div>
                {/* Sessions list */}
                <div>
                  {daySessions.map((s, idx) => (
                    <div key={s.time.key} className="px-4 py-2.5 flex items-center gap-3"
                         style={{ borderTop: idx === 0 ? 'none' : `1px solid ${C.border}` }}>
                      <div className="px-2 py-1 rounded-lg text-xs font-bold"
                           style={{ background: C.gold, color: C.bg, fontFamily: 'monospace', minWidth: 90 }}>
                        {s.time.label}
                      </div>
                      <div className="flex-1 font-bold"
                           style={{ color: C.text, fontFamily: '"Cairo", sans-serif' }} dir="rtl">
                        {s.name}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Notes */}
      {notes && (
        <div className="px-3 mt-4">
          <div className="rounded-2xl p-4" style={{ background: `${C.gold}11`, border: `1px solid ${C.gold}44` }}>
            <div className="text-[10px] mb-2 opacity-60" style={{ fontFamily: '"Cairo", sans-serif' }}>
              📝 ملاحظات المدرب
            </div>
            <div style={{ color: C.text, fontFamily: '"Cairo", sans-serif', whiteSpace: 'pre-wrap' }} dir="rtl">
              {notes}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
//  ROOT APP
// ============================================================================

export default function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [config, setConfig] = useState(null);
  const [me, setMe] = useState(null); // { type, trainerId? }
  const [viewingTrainer, setViewingTrainer] = useState(null);

  // Load Google Fonts
  useEffect(() => {
    // App / browser tab title
    document.title = 'PERSONAL TRAINER SCHEDULE';

    if (document.getElementById('ft-fonts')) return;
    const link = document.createElement('link');
    link.id = 'ft-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&family=Bebas+Neue&display=swap';
    document.head.appendChild(link);

    // hide scrollbars utility + iOS Safari scroll smoothing
    const style = document.createElement('style');
    style.textContent = `
      .no-scrollbar::-webkit-scrollbar { display: none; }
      .no-scrollbar { scrollbar-width: none; -ms-overflow-style: none; }
      html, body {
        background: ${C.bg};
        -webkit-text-size-adjust: 100%;
        -webkit-tap-highlight-color: transparent;
        overscroll-behavior-y: none;
      }
      /* Smooth momentum scrolling on iOS without GPU layer conflicts */
      body {
        -webkit-overflow-scrolling: touch;
      }
    `;
    document.head.appendChild(style);
  }, []);

  // Initial load
  useEffect(() => {
    (async () => {
      try {
        // Load shared config
        let cfgStr = await sgGet('config', true);
        let cfg = parseJSON(cfgStr, null);
        if (!cfg) {
          cfg = { ...DEFAULT_CONFIG };
          await sgSet('config', cfg, true);
        }
        setConfig(cfg);

        // Load personal "me"
        const meStr = await sgGet('me', false);
        setMe(parseJSON(meStr, null));
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Re-sync config periodically (lightweight polling so managers see new trainers)
  useEffect(() => {
    if (loading || !config) return;
    const id = setInterval(async () => {
      const s = await sgGet('config', true);
      const c = parseJSON(s, null);
      if (c && JSON.stringify(c) !== JSON.stringify(config)) setConfig(c);
    }, 8000);
    return () => clearInterval(id);
  }, [loading, config]);

  const handleLogin = useCallback(async (identity) => {
    setMe(identity);
    await sgSet('me', identity, false);
  }, []);

  const handleLogout = useCallback(async () => {
    setMe(null);
    setViewingTrainer(null);
    try { await window.storage.delete('me', false); } catch {}
  }, []);

  const handleConfigChange = useCallback(async (newCfg) => {
    setConfig(newCfg);
    await sgSet('config', newCfg, true);
  }, []);

  // Render
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: C.bgGrad }}>
        <Spinner size={48} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center"
           style={{ background: C.bgGrad, color: C.text, fontFamily: '"Cairo", sans-serif' }}>
        <div className="text-4xl mb-3">⚠️</div>
        <div className="font-bold mb-2">حدث خطأ</div>
        <div className="text-xs opacity-60 max-w-md mb-4">{error}</div>
        <Btn onClick={() => window.location.reload()}>إعادة المحاولة</Btn>
      </div>
    );
  }

  if (!me) {
    return <LoginScreen config={config} onLogin={handleLogin} onBootstrap={handleConfigChange} />;
  }

  if (me.type === 'trainer') {
    const trainer = config.trainers.find(t => t.id === me.trainerId);
    if (!trainer) {
      // trainer was deleted — log out
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center"
             style={{ background: C.bgGrad, color: C.text, fontFamily: '"Cairo", sans-serif' }}>
          <div className="text-4xl mb-3">😕</div>
          <div className="font-bold mb-2">لم يتم العثور على حسابك</div>
          <div className="text-xs opacity-60 mb-4">قد يكون قد تم حذف حسابك. تواصل مع المدير.</div>
          <Btn onClick={handleLogout}>الخروج</Btn>
        </div>
      );
    }
    return <TrainerView config={config} trainer={trainer} onLogout={handleLogout} />;
  }

  if (me.type === 'manager') {
    if (viewingTrainer) {
      return <TrainerDetail config={config} trainer={viewingTrainer}
                            onBack={() => setViewingTrainer(null)} />;
    }
    return <ManagerDashboard config={config}
                             onConfigChange={handleConfigChange}
                             onLogout={handleLogout}
                             onOpenTrainer={setViewingTrainer} />;
  }

  return null;
}
