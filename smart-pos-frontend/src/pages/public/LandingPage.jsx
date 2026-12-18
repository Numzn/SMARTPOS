import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// The public front page, shown at the site root to people who are not signed in.
// It says only what the working app does today, does not promise that selling is
// open to new businesses (it is not yet), and makes no compliance, certification
// or approval claim. Everything, including the moving pictures, is drawn here:
// no scripts, fonts or images from outside the app, and nothing tracks a visitor.
// Motion is switched off for people who ask their device to reduce it.

// --- motion helpers ------------------------------------------------------------

function useReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

// Slides its content in the first time it scrolls into view. Without motion (or
// without IntersectionObserver) the content is simply there.
const Reveal = ({ children, delay = 0, className = '' }) => {
  const ref = useRef(null);
  const reduced = useReducedMotion();
  const canObserve = typeof IntersectionObserver !== 'undefined';
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (reduced || !canObserve || !ref.current) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 }
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [reduced, canObserve]);
  const shown = reduced || !canObserve || seen;
  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={`transition duration-700 ease-out ${shown ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'} ${className}`}
    >
      {children}
    </div>
  );
};

// --- the moving till -----------------------------------------------------------

const ITEMS = [
  { name: 'Bread', qty: '2 × 12.00', amount: 24 },
  { name: 'Cooking oil', qty: '1 × 58.00', amount: 58 },
  { name: 'Sugar', qty: '2 × 21.00', amount: 42 },
];
// How long each step of the loop lasts: empty, three items, paid, rest.
const STEP_MS = [900, 1000, 1000, 1200, 1800, 1600];
const money = (n) => n.toFixed(2);

// A drawn till that rings up three sample items, takes payment and starts again.
const TillLive = () => {
  const reduced = useReducedMotion();
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (reduced) return undefined;
    const t = setTimeout(() => setStep((s) => (s + 1) % STEP_MS.length), STEP_MS[step]);
    return () => clearTimeout(t);
  }, [step, reduced]);

  const shownStep = reduced ? 3 : step;
  const lines = ITEMS.slice(0, Math.min(shownStep, 3));
  const total = lines.reduce((sum, i) => sum + i.amount, 0);
  const paid = !reduced && step >= 4;

  return (
    <div className="relative mx-auto w-full max-w-sm animate-floaty motion-reduce:animate-none" aria-hidden="true">
      <div className="rounded-2xl border border-white/10 bg-slate-800/80 p-4 shadow-2xl shadow-black/40 backdrop-blur">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-semibold text-slate-200">Till 1</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400 motion-safe:animate-pulse" />Shift open
          </span>
        </div>
        <ul className="mt-3 min-h-[9.5rem] divide-y divide-white/5 text-sm">
          {lines.length === 0 && <li className="py-2.5 text-slate-500">Ready for the next customer…</li>}
          {lines.map((line) => (
            <li key={line.name} className="flex animate-popin items-center justify-between py-2.5 motion-reduce:animate-none">
              <span>
                <span className="block text-slate-100">{line.name}</span>
                <span className="text-xs text-slate-400">{line.qty}</span>
              </span>
              <span className="tabular-nums text-slate-100">{money(line.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-end justify-between border-t border-white/10 pt-3">
          <span className="text-xs uppercase tracking-wider text-slate-400">Total</span>
          <span key={total} className="animate-popin text-2xl font-semibold tabular-nums text-white motion-reduce:animate-none">{money(total)}</span>
        </div>
        <div
          className={`mt-4 rounded-lg py-2.5 text-center text-sm font-semibold transition-colors duration-500 ${
            paid ? 'bg-emerald-400 text-slate-900' : 'bg-amber-400 text-slate-900'
          } ${!paid && shownStep === 3 && !reduced ? 'animate-glow' : ''}`}
        >
          {paid ? 'Paid ✓' : 'Take payment'}
        </div>
      </div>
      <div
        className={`absolute -right-3 -top-9 hidden items-center gap-2 rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-slate-200 shadow-xl transition duration-500 sm:flex ${
          paid || reduced ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
        }`}
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300">✓</span>
        Receipt ready
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">Illustration with sample items</p>
    </div>
  );
};

// --- small live pictures inside the feature cards ------------------------------

const MiniFrame = ({ children }) => (
  <div className="mt-5 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200" aria-hidden="true">{children}</div>
);

const MiniReceipt = () => (
  <MiniFrame>
    <div className="space-y-1.5">
      {['w-3/4', 'w-2/3', 'w-4/5'].map((w, i) => (
        <div key={w} className={`h-1.5 rounded bg-slate-300 ${w} animate-linein motion-reduce:animate-none`} style={{ animationDelay: `${i * 0.5}s` }} />
      ))}
      <div className="h-2 w-1/3 rounded bg-amber-400 animate-linein motion-reduce:animate-none" style={{ animationDelay: '1.6s' }} />
    </div>
  </MiniFrame>
);

const MiniStock = () => (
  <MiniFrame>
    <div className="space-y-2">
      {[['w-full', '0s'], ['w-2/3', '0.4s'], ['w-1/3', '0.8s']].map(([w, d]) => (
        <div key={d} className="h-2 rounded-full bg-slate-200">
          <div className={`h-2 origin-left rounded-full bg-amber-400 ${w} animate-bars motion-reduce:animate-none`} style={{ animationDelay: d }} />
        </div>
      ))}
    </div>
  </MiniFrame>
);

const MiniCash = () => (
  <MiniFrame>
    <div className="space-y-1.5 text-[11px] tabular-nums text-slate-600">
      <div className="flex justify-between"><span>Expected</span><span>1,240.00</span></div>
      <div className="flex justify-between animate-linein motion-reduce:animate-none" style={{ animationDelay: '0.8s' }}>
        <span>Counted</span><span className="font-semibold text-emerald-600">1,240.00 ✓</span>
      </div>
    </div>
  </MiniFrame>
);

const MiniRoles = () => (
  <MiniFrame>
    <div className="space-y-2 text-[11px] text-slate-600">
      {[['Cashier', '0s'], ['Manager', '1s']].map(([role, d]) => (
        <div key={role} className="flex items-center justify-between">
          <span>{role}</span>
          <span className="h-4 w-8 rounded-full bg-slate-300 p-0.5 animate-trackon motion-reduce:animate-none" style={{ animationDelay: d }}>
            <span className="block h-3 w-1/2 rounded-full bg-white shadow animate-knob motion-reduce:animate-none" style={{ animationDelay: d }} />
          </span>
        </div>
      ))}
    </div>
  </MiniFrame>
);

const Icon = ({ children }) => (
  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const FEATURES = [
  {
    title: 'Sales and receipts',
    text: 'Ring up items at the till, take payment and print a receipt. Look back at past sales whenever you need to.',
    icon: <path d="M9 14l6-6M9.5 8.5h.01M14.5 14.5h.01M5 21V4a1 1 0 011-1h12a1 1 0 011 1v17l-3-2-3 2-3-2-3 2z" />,
    mini: <MiniReceipt />,
  },
  {
    title: 'Stock and products',
    text: 'Keep your products, categories and stock levels in one place, so you know what is on the shelf.',
    icon: <path d="M21 7.5l-9-5-9 5v9l9 5 9-5v-9zM3 7.5l9 5m0 0l9-5m-9 5V21" />,
    mini: <MiniStock />,
  },
  {
    title: 'Cash drawer and shifts',
    text: 'Open and close shifts, record cash in and out, and count the drawer against what the system expects.',
    icon: <path d="M3 7h18v10H3zM12 14a2 2 0 100-4 2 2 0 000 4zM6 10v.01M18 14v.01" />,
    mini: <MiniCash />,
  },
  {
    title: 'Staff roles and permissions',
    text: 'Give each person only the access their job needs. Cashiers sell, managers see reports, and you decide the rest.',
    icon: <path d="M17 20v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 10a4 4 0 100-8 4 4 0 000 8zM21 20v-2a4 4 0 00-3-3.87M16 2.13a4 4 0 010 7.75" />,
    mini: <MiniRoles />,
  },
];

const STEPS = [
  { title: 'Send the form', text: 'A short registration form. It takes a couple of minutes.' },
  { title: 'NUMZ checks it', text: 'We review it and email you a one-time link.' },
  { title: 'Choose your password', text: 'Open the link and set your own password.' },
];

const AMBER_BUTTON =
  'inline-flex items-center justify-center whitespace-nowrap rounded-lg bg-amber-400 px-5 py-3 text-base font-semibold text-slate-900 shadow-lg shadow-amber-500/20 transition hover:-translate-y-0.5 hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900';

// --- the page ------------------------------------------------------------------

const LandingPage = () => {
  const heroRef = useRef(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const previous = document.title;
    document.title = 'NUMZ POS: a point of sale for shops in Zambia';
    return () => {
      document.title = previous;
    };
  }, []);

  // A soft amber spotlight follows the pointer over the dark hero.
  const onMove = (event) => {
    if (reduced || !heroRef.current) return;
    const box = heroRef.current.getBoundingClientRect();
    heroRef.current.style.setProperty('--mx', `${event.clientX - box.left}px`);
    heroRef.current.style.setProperty('--my', `${event.clientY - box.top}px`);
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 antialiased">
      <div ref={heroRef} onMouseMove={onMove} className="relative overflow-hidden bg-slate-900 text-white" style={{ '--mx': '70%', '--my': '30%' }}>
        {/* drifting colour glows, a faint dot grid and the pointer spotlight */}
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-32 h-[28rem] w-[28rem] rounded-full bg-amber-400/20 blur-3xl animate-drift motion-reduce:animate-none" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-40 -left-24 h-[26rem] w-[26rem] rounded-full bg-blue-500/20 blur-3xl animate-drift motion-reduce:animate-none" style={{ animationDelay: '-7s' }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-40" style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.14) 1px, transparent 1px)', backgroundSize: '26px 26px', maskImage: 'linear-gradient(to bottom, black, transparent 85%)', WebkitMaskImage: 'linear-gradient(to bottom, black, transparent 85%)' }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'radial-gradient(420px circle at var(--mx) var(--my), rgba(251,191,36,0.13), transparent 60%)' }} />

        <header className="relative">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
            <div className="flex items-center gap-2.5 whitespace-nowrap text-lg font-semibold tracking-tight">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-400 text-sm font-bold text-slate-900" aria-hidden="true">N</span>
              NUMZ POS
            </div>
            <nav aria-label="Account" className="flex items-center gap-2">
              <Link to="/login" className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">Sign in</Link>
              <Link to="/register" aria-label="Register your interest" className="whitespace-nowrap rounded-lg bg-amber-400 px-3.5 py-2 text-sm font-semibold text-slate-900 transition hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
                <span className="hidden sm:inline">Register your interest</span>
                <span className="sm:hidden" aria-hidden="true">Register</span>
              </Link>
            </nav>
          </div>
        </header>

        <section className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pb-24 pt-10 sm:pt-16 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <p className="inline-flex animate-popin items-center gap-2 rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs font-medium text-amber-200 motion-reduce:animate-none">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-300 motion-safe:animate-pulse" />
              Opening to new businesses gradually
            </p>
            <h1 className="mt-5 animate-popin text-4xl font-bold leading-[1.1] tracking-tight motion-reduce:animate-none sm:text-5xl lg:text-6xl" style={{ animationDelay: '0.12s' }}>
              A simple point of sale for{' '}
              <span className="bg-gradient-to-r from-amber-300 to-orange-400 bg-clip-text text-transparent">shops in Zambia</span>
            </h1>
            <p className="mt-5 max-w-xl animate-popin text-lg leading-relaxed text-slate-300 motion-reduce:animate-none" style={{ animationDelay: '0.24s' }}>
              Ring up sales, print receipts, keep track of your stock and balance the cash drawer at the end of each shift.
            </p>
            <div className="mt-8 flex animate-popin flex-wrap items-center gap-3 motion-reduce:animate-none" style={{ animationDelay: '0.36s' }}>
              <Link to="/register" className={AMBER_BUTTON}>Register your interest</Link>
              <Link to="/login" className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-white/20 px-5 py-3 text-base font-medium text-white transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">Sign in</Link>
            </div>
          </div>
          <TillLive />
        </section>
      </div>

      <main>
        <section aria-labelledby="what-it-does" className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <Reveal>
            <h2 id="what-it-does" className="text-3xl font-bold tracking-tight">What it does</h2>
            <p className="mt-2 max-w-2xl text-base text-slate-600">Everything a shop needs at the till and behind it, in one place.</p>
          </Reveal>
          <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f, i) => (
              <li key={f.title}>
                <Reveal delay={i * 110} className="h-full">
                  <div className="group h-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:border-amber-300 hover:shadow-xl">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700 transition group-hover:rotate-6 group-hover:bg-amber-400 group-hover:text-slate-900">
                      <Icon>{f.icon}</Icon>
                    </div>
                    <h3 className="mt-5 text-lg font-semibold">{f.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.text}</p>
                    {f.mini}
                  </div>
                </Reveal>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how-it-works" className="bg-slate-50 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4">
            <Reveal>
              <h2 id="how-it-works" className="text-3xl font-bold tracking-tight">How to get started</h2>
            </Reveal>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <Reveal delay={i * 140} className="h-full">
                    <div className="relative h-full rounded-2xl border border-slate-200 bg-white p-6">
                      <span className="flex h-10 w-10 animate-glow items-center justify-center rounded-full bg-slate-900 text-base font-bold text-amber-300 motion-reduce:animate-none" style={{ animationDelay: `${i * 0.7}s` }} aria-hidden="true">{i + 1}</span>
                      <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600">{s.text}</p>
                    </div>
                  </Reveal>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-sm text-slate-600">NUMZ never asks for your password by email.</p>
          </div>
        </section>

        <section aria-labelledby="status" className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <Reveal>
            <div className="relative overflow-hidden rounded-3xl bg-slate-900 p-8 text-white sm:p-12">
              <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-amber-400/25 blur-3xl animate-drift motion-reduce:animate-none" />
              <div className="relative">
                <h2 id="status" className="text-2xl font-bold tracking-tight sm:text-3xl">Where things stand</h2>
                <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-300">
                  New businesses can register. NUMZ checks each application and sends the first administrator a one-time link.
                  Each business then sets up its own ZRA tax device before it can sell.
                  Support for ZRA Smart Invoice is in development.
                </p>
                <div className="mt-6">
                  <Link to="/register" className={AMBER_BUTTON}>Register your interest</Link>
                </div>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-sm text-slate-500">
          <span>NUMZ POS</span>
          <span className="flex gap-5">
            <Link to="/login" className="text-slate-700 hover:text-amber-700 hover:underline">Sign in</Link>
            <Link to="/register" className="text-slate-700 hover:text-amber-700 hover:underline">Register your interest</Link>
          </span>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
