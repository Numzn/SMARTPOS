import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Check, Minus } from 'lucide-react';
import tillShot from '../../assets/landing/till.webp';
import cartShot from '../../assets/landing/cart.webp';
import receiptShot from '../../assets/landing/receipt.webp';
import stockShot from '../../assets/landing/stock.webp';
import countShot from '../../assets/landing/shift-count.webp';
import pinShot from '../../assets/landing/pin.webp';

// The public front page, shown at the site root to people who are not signed in.
// It says only what the working app does today, does not promise that selling is
// open to every business (each application is checked by hand), and makes no
// compliance, certification or approval claim. The pictures are the app's own screens
// with made-up shop data, served from this site; nothing comes from outside the app
// and nothing tracks a visitor. No animation.

// The defaults in smart-pos-backend/lib/permissions.js. Keep the two in step.
const ROLES = ['Cashier', 'Supervisor', 'Manager', 'Admin'];
const ACCESS = [
  ['Sell and print receipts', [true, true, true, true]],
  ['Check a shift against the cash count', [false, true, true, true]],
  ['Refund a sale', [false, false, true, true]],
  ['Change products and prices', [false, false, true, true]],
  ['Decide who can do what', [false, false, false, true]],
];

const STEPS = [
  ['Send the form', 'Your business name, tax number and contact details.'],
  ['We read it', 'If it looks right, we email the person you named a one-time link.'],
  ['Choose a password', 'They open the link, set their own password and add the rest of the staff.'],
];

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2';
const ON_GREEN = `${FOCUS} focus-visible:ring-white focus-visible:ring-offset-[#0d3b2c]`;
const CTA = `inline-flex min-h-[48px] items-center justify-center whitespace-nowrap rounded-md bg-[#f7a531] px-6 text-base font-semibold text-[#13251d] hover:bg-[#ffb84f] ${ON_GREEN}`;
const FRAME = 'block h-auto w-full rounded-lg shadow-[0_24px_48px_-20px_rgba(6,32,23,0.55)] ring-1 ring-black/10';
const H3 = 'font-serif text-2xl font-bold leading-tight tracking-tight sm:text-[2rem]';
const BODY = 'mt-4 text-[17px] leading-relaxed text-[#3d4f46]';

const LandingPage = () => {
  useEffect(() => {
    const previous = document.title;
    document.title = 'NUMZ POS: a point of sale for shops in Zambia';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="min-h-screen overflow-x-clip bg-white text-[#13251d] antialiased">
      {/* Green runs behind the top of the till picture; the picture hangs out into the white below. */}
      <div className="bg-[linear-gradient(#0d3b2c_calc(100%-9rem),#ffffff_calc(100%-9rem))] sm:bg-[linear-gradient(#0d3b2c_calc(100%-13rem),#ffffff_calc(100%-13rem))]">
        <header className="border-b border-white/15 text-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3">
            <span className="whitespace-nowrap font-serif text-xl font-bold tracking-tight">NUMZ POS</span>
            <nav aria-label="Account" className="flex items-center gap-2">
              <Link to="/login" className={`inline-flex min-h-[44px] items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-white hover:underline ${ON_GREEN}`}>Sign in</Link>
              <Link to="/register" aria-label="Register your interest" className={`inline-flex min-h-[44px] items-center whitespace-nowrap rounded-md border border-white/40 px-4 text-sm font-medium text-white hover:border-white ${ON_GREEN}`}>
                <span className="hidden sm:inline">Register your interest</span>
                <span className="sm:hidden" aria-hidden="true">Register</span>
              </Link>
            </nav>
          </div>
        </header>

        <section className="mx-auto max-w-6xl px-5 pt-12 sm:pt-16">
          <div className="grid gap-6 text-white lg:grid-cols-[1.1fr_0.9fr] lg:items-end lg:gap-14">
            <h1 className="font-serif text-[2.6rem] font-bold leading-[1.05] tracking-tight [text-wrap:balance] sm:text-6xl">
              Till software for shops in Zambia
            </h1>
            <div>
              <p className="max-w-lg text-lg leading-relaxed text-[#d5e4dc]">
                Sell, print receipts, keep count of your stock and balance the cash drawer. It runs in a web browser
                on the computer at your counter.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Link to="/register" className={CTA}>Register your interest</Link>
                <Link to="/login" className={`inline-flex min-h-[44px] items-center rounded-md text-base font-medium text-white underline underline-offset-4 ${ON_GREEN}`}>Sign in</Link>
              </div>
            </div>
          </div>

          <figure className="mt-10 sm:mt-14">
            <div className="relative pb-10 sm:pb-14">
              <div className="w-[74%] sm:w-[79%]">
                <picture>
                  <source media="(min-width: 640px)" srcSet={tillShot} width="2360" height="1200" />
                  <img src={cartShot} width="720" height="1120" alt="The till screen: products to choose from, and a cart with cooking oil, washing paste and soft drinks ready for checkout" className={FRAME} />
                </picture>
              </div>
              <img src={receiptShot} width="640" height="904" alt="The printed receipt for the same sale, with each item, the VAT, the total and the change" className="absolute bottom-0 right-0 h-auto w-[46%] shadow-[0_20px_40px_-14px_rgba(6,32,23,0.55)] ring-1 ring-black/10 sm:w-[22.5%]" />
            </div>
            <figcaption className="mt-4 text-sm text-[#55675e]">
              One sale on the till, and the receipt for it. All pictures on this page show a made-up shop.
            </figcaption>
          </figure>
        </section>
      </div>

      <main>
        <section aria-labelledby="what-it-does" className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:pb-24 sm:pt-16">
          <h2 id="what-it-does" className="sr-only">What it does</h2>

          <div className="grid gap-x-14 gap-y-4 border-b border-[#d3ded7] pb-12 sm:pb-14 lg:grid-cols-[1.1fr_0.9fr]">
            <h3 className={H3}>Sales and receipts</h3>
            <p className="text-[17px] leading-relaxed text-[#3d4f46]">
              Scan a barcode, or search by name. Take cash, card, mobile money or a bank transfer, and the till works
              out the VAT and the change. Every past sale stays on record, so you can find it and print the receipt again.
            </p>
          </div>

          <div className="grid items-center gap-10 pt-12 sm:pt-16 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
            {/* On a phone the list is shown larger and cut off at the right, so it can be read. */}
            <div className="order-last overflow-hidden rounded-lg shadow-[0_24px_48px_-20px_rgba(6,32,23,0.55)] ring-1 ring-black/10 lg:order-first">
              <img src={stockShot} loading="lazy" width="1600" height="1068" alt="The stock list, showing how many of each product are left. Sugar is running low." className="block h-auto w-[165%] max-w-none sm:w-full" />
            </div>
            <div>
              <h3 className={H3}>Stock and products</h3>
              <p className={BODY}>
                Stock goes down when you sell and up when you receive a delivery. Set a reorder point for each product,
                and anything that falls to it is marked low, here and on the till.
              </p>
              <p className={BODY}>
                At stock-take, download the count sheet, fill it in and load it back.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-[#dfebe3]">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 sm:py-24 lg:grid-cols-2 lg:gap-16">
            <div>
              <h3 className={H3}>Cash drawer and shifts</h3>
              <p className={BODY}>
                At the end of a shift the cashier counts the drawer and enters the total, without being shown what the
                system expects. A supervisor then sees both figures side by side.
              </p>
              <p className={BODY}>
                Short, over or balanced, the result stays on record. Nobody can sign off their own shift.
              </p>
            </div>
            <img src={countShot} loading="lazy" width="1022" height="768" alt="Checking a shift: the expected cash, the amount the cashier counted, and a small shortage between them" className={FRAME} />
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16 sm:py-24">
          <div className="grid items-start gap-10 lg:grid-cols-[1fr_1.35fr] lg:gap-14">
            <div>
              <h3 className={H3}>Staff roles and permissions</h3>
              <p className={BODY}>
                Cashiers tap their name on the till and enter a PIN. Managers sign in with an email and password.
              </p>
              <img src={pinShot} loading="lazy" width="740" height="544" alt="The till asking who is selling, with a button for each cashier" className="mt-8 block h-auto w-full max-w-sm rounded-xl shadow-[0_18px_36px_-18px_rgba(6,32,23,0.5)] ring-1 ring-black/10" />
            </div>
            <div>
              <table className="w-full border-collapse text-left text-[15px] sm:text-base">
                <caption className="pb-4 text-left text-[15px] text-[#3d4f46]">
                  This is how the roles start out. You can change what each one is allowed to do.
                </caption>
                <thead>
                  <tr className="border-b-2 border-[#0d3b2c] align-bottom text-xs font-semibold sm:text-sm">
                    <td />
                    {ROLES.map((role) => (
                      <th key={role} scope="col" className="px-1 pb-3 text-center font-semibold sm:px-3">{role}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ACCESS.map(([task, allowed]) => (
                    <tr key={task} className="border-b border-[#d3ded7]">
                      <th scope="row" className="py-4 pr-2 font-medium leading-snug sm:py-5">{task}</th>
                      {allowed.map((yes, i) => (
                        <td key={ROLES[i]} className="px-1 text-center">
                          {yes
                            ? <Check className="mx-auto h-5 w-5 text-[#0d3b2c]" strokeWidth={2.75} aria-hidden="true" />
                            : <Minus className="mx-auto h-4 w-4 text-[#8fa197]" aria-hidden="true" />}
                          <span className="sr-only">{yes ? 'Yes' : 'No'}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <div className="bg-[#0d3b2c] text-white">
          <div className="mx-auto grid max-w-6xl gap-14 px-5 py-16 sm:py-24 lg:grid-cols-[1.1fr_0.9fr] lg:gap-20">
            <section aria-labelledby="how-it-works">
              <h2 id="how-it-works" className={H3}>How to get started</h2>
              <ol className="mt-8 divide-y divide-white/15 border-y border-white/15">
                {STEPS.map(([title, text], i) => (
                  <li key={title} className="grid grid-cols-[2.75rem_1fr] py-5">
                    <span className="font-serif text-3xl font-bold leading-none text-[#f7a531]" aria-hidden="true">{i + 1}</span>
                    <div>
                      <h3 className="text-lg font-semibold leading-snug">{title}</h3>
                      <p className="mt-1 leading-relaxed text-[#d5e4dc]">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-5 text-sm text-[#d5e4dc]">We never ask for your password by email.</p>
            </section>

            <section aria-labelledby="status">
              <h2 id="status" className={H3}>Where things stand</h2>
              <p className="mt-7 text-[17px] leading-relaxed text-[#d5e4dc]">
                New businesses can register. NUMZ checks each application and sends the first administrator a one-time link.
              </p>
              <p className="mt-4 text-[17px] leading-relaxed text-[#d5e4dc]">
                Each business then sets up its own ZRA tax device before it can sell.
                Support for ZRA Smart Invoice is in development.
              </p>
              <div className="mt-8">
                <Link to="/register" className={CTA}>Register your interest</Link>
              </div>
            </section>
          </div>

          <footer className="border-t border-white/15">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-5 text-sm text-[#d5e4dc]">
              <span>NUMZ Technologies, Zambia</span>
              <span className="flex gap-6">
                <Link to="/login" className={`inline-flex min-h-[44px] items-center rounded-md hover:text-white hover:underline ${ON_GREEN}`}>Sign in</Link>
                <Link to="/register" className={`inline-flex min-h-[44px] items-center rounded-md hover:text-white hover:underline ${ON_GREEN}`}>Register your interest</Link>
              </span>
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
};

export default LandingPage;
