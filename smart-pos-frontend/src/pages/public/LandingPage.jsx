import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

// The public front page, shown at the site root to people who are not signed in.
// It says only what the working app does today, does not promise that selling is
// open to every business (each application is checked by hand), and makes no
// compliance, certification or approval claim. Everything is drawn here: no scripts,
// fonts or images from outside the app, and nothing tracks a visitor.
// Deliberately plain: no animation, no stock icons, no marketing numbers.

const FEATURES = [
  {
    title: 'Sales and receipts',
    text: 'Find items by name or barcode, take cash, card, a digital wallet or a bank transfer, and print the receipt. Past sales can be looked up again, and only people you give the refund permission to can refund one.',
  },
  {
    title: 'Stock and products',
    text: 'Your products, prices and categories live in one list. Stock goes down as you sell and up when a delivery is booked in, so the number on screen is the number on the shelf.',
  },
  {
    title: 'Cash drawer and shifts',
    text: 'A cashier opens a shift with a float and closes it by counting the drawer. The system shows what it expected next to what was counted, and the difference is written down.',
  },
  {
    title: 'Staff roles and permissions',
    text: 'Cashiers sign in on the till with a PIN. Managers and owners use a password. You choose what each role is allowed to do, and anything sensitive leaves a record of who did it.',
  },
];

const STEPS = [
  'Fill in the registration form with your business name, tax number and contact details.',
  'We read through it. If it looks right, we email the person you named a one-time link.',
  'They open the link and choose a password. After that they can add the rest of the staff.',
];

const SAMPLE_LINES = [
  ['Bread', '2 x 12.00', '24.00'],
  ['Cooking oil', '1 x 58.00', '58.00'],
  ['Sugar', '2 x 21.00', '42.00'],
];

// A till receipt, drawn in HTML. It is an example, and says so.
const SampleReceipt = () => (
  <figure className="mx-auto w-full max-w-xs lg:mx-0 lg:ml-auto">
    <div
      className="bg-white px-6 pb-9 pt-6 font-mono text-[13px] leading-6 text-stone-800 shadow-[0_1px_2px_rgba(0,0,0,0.08),0_12px_30px_-12px_rgba(0,0,0,0.25)]"
      style={{
        clipPath:
          'polygon(0 0, 100% 0, 100% calc(100% - 8px), 95% 100%, 90% calc(100% - 8px), 85% 100%, 80% calc(100% - 8px), 75% 100%, 70% calc(100% - 8px), 65% 100%, 60% calc(100% - 8px), 55% 100%, 50% calc(100% - 8px), 45% 100%, 40% calc(100% - 8px), 35% 100%, 30% calc(100% - 8px), 25% 100%, 20% calc(100% - 8px), 15% 100%, 10% calc(100% - 8px), 5% 100%, 0 calc(100% - 8px))',
      }}
    >
      <p className="text-center font-bold uppercase tracking-wide">Sample Shop</p>
      <p className="text-center text-stone-500">Receipt 000123</p>
      <hr className="my-3 border-dashed border-stone-300" />
      <ul>
        {SAMPLE_LINES.map(([name, qty, amount]) => (
          <li key={name} className="mb-1.5">
            <div className="flex justify-between"><span>{name}</span><span>{amount}</span></div>
            <div className="text-xs leading-4 text-stone-500">{qty}</div>
          </li>
        ))}
      </ul>
      <hr className="my-3 border-dashed border-stone-300" />
      <div className="flex justify-between font-bold"><span>TOTAL</span><span>124.00</span></div>
      <div className="flex justify-between text-stone-600"><span>Cash</span><span>150.00</span></div>
      <div className="flex justify-between text-stone-600"><span>Change</span><span>26.00</span></div>
    </div>
    <figcaption className="mt-3 text-sm text-stone-500">An example receipt, with made-up items.</figcaption>
  </figure>
);

const LINK_FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-2 focus-visible:ring-offset-stone-50';
const PRIMARY = `inline-flex items-center justify-center whitespace-nowrap rounded-md bg-green-800 px-5 py-3 text-base font-medium text-white hover:bg-green-900 ${LINK_FOCUS}`;

const LandingPage = () => {
  useEffect(() => {
    const previous = document.title;
    document.title = 'NUMZ POS: a point of sale for shops in Zambia';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 antialiased">
      <header className="border-b border-stone-200">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4">
          <span className="whitespace-nowrap font-serif text-xl font-bold tracking-tight">NUMZ POS</span>
          <nav aria-label="Account" className="flex items-center gap-1">
            <Link to="/login" className={`whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-stone-700 hover:text-stone-900 hover:underline ${LINK_FOCUS}`}>Sign in</Link>
            <Link to="/register" aria-label="Register your interest" className={`whitespace-nowrap rounded-md border border-stone-300 px-3.5 py-2 text-sm font-medium text-stone-900 hover:border-stone-500 ${LINK_FOCUS}`}>
              <span className="hidden sm:inline">Register your interest</span>
              <span className="sm:hidden" aria-hidden="true">Register</span>
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-5xl gap-12 px-5 pb-16 pt-12 sm:pt-16 lg:grid-cols-[1fr_20rem] lg:items-start lg:gap-16">
          <div>
            <h1 className="font-serif text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
              Till software for shops in Zambia
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-stone-700">
              NUMZ POS handles your sales, receipts, stock and cash drawer. You use it in a web browser, on any
              computer at the till. It is made and looked after by NUMZ Technologies.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link to="/register" className={PRIMARY}>Register your interest</Link>
              <Link to="/login" className={`rounded-md py-2 text-base font-medium text-stone-800 underline underline-offset-4 hover:text-green-800 ${LINK_FOCUS}`}>Sign in</Link>
            </div>
            <p className="mt-4 max-w-md text-sm text-stone-600">
              We are taking on businesses a few at a time, and we read every application ourselves.
            </p>
          </div>
          <SampleReceipt />
        </section>

        <section aria-labelledby="what-it-does" className="border-t border-stone-200">
          <div className="mx-auto max-w-5xl px-5 py-14">
            <h2 id="what-it-does" className="font-serif text-2xl font-bold tracking-tight sm:text-3xl">What it does</h2>
            <ul className="mt-8 divide-y divide-stone-200 border-y border-stone-200">
              {FEATURES.map((f) => (
                <li key={f.title} className="grid gap-2 py-6 md:grid-cols-[16rem_1fr] md:gap-10">
                  <h3 className="text-lg font-semibold">{f.title}</h3>
                  <p className="max-w-2xl leading-relaxed text-stone-700">{f.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="how-it-works" className="border-t border-stone-200 bg-white">
          <div className="mx-auto max-w-5xl px-5 py-14">
            <h2 id="how-it-works" className="font-serif text-2xl font-bold tracking-tight sm:text-3xl">How to get started</h2>
            <ol className="mt-6 max-w-2xl list-decimal space-y-3 pl-5 text-stone-700 marker:font-semibold marker:text-stone-900">
              {STEPS.map((s) => (
                <li key={s} className="pl-2 leading-relaxed">{s}</li>
              ))}
            </ol>
            <p className="mt-6 max-w-2xl text-sm text-stone-600">We never ask for your password by email.</p>
          </div>
        </section>

        <section aria-labelledby="status" className="border-t border-stone-200">
          <div className="mx-auto max-w-5xl px-5 py-14">
            <h2 id="status" className="font-serif text-2xl font-bold tracking-tight sm:text-3xl">Where things stand</h2>
            <p className="mt-4 max-w-2xl leading-relaxed text-stone-700">
              New businesses can register. NUMZ checks each application and sends the first administrator a one-time link.
              Each business then sets up its own ZRA tax device before it can sell.
              Support for ZRA Smart Invoice is in development.
            </p>
            <div className="mt-6">
              <Link to="/register" className={PRIMARY}>Register your interest</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-6 text-sm text-stone-600">
          <span>NUMZ Technologies, Zambia</span>
          <span className="flex gap-5">
            <Link to="/login" className="text-stone-800 underline underline-offset-2 hover:text-green-800">Sign in</Link>
            <Link to="/register" className="text-stone-800 underline underline-offset-2 hover:text-green-800">Register your interest</Link>
          </span>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
