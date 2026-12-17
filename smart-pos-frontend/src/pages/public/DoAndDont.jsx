import React from 'react';
import { Check, X } from 'lucide-react';

const List = ({ title, items, Icon, tone }) => (
  <div>
    <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">{title}</h3>
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item} className="flex gap-2 text-sm text-gray-700">
          <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${tone}`} aria-hidden="true" /> {item}
        </li>
      ))}
    </ul>
  </div>
);

/** Plain guidance for customers during onboarding. */
const DoAndDont = ({ dos, donts }) => (
  <div className="panel panel-body grid sm:grid-cols-2 gap-4">
    <List title="Do" items={dos} Icon={Check} tone="text-emerald-700" />
    <List title="Don’t" items={donts} Icon={X} tone="text-red-700" />
  </div>
);

export default DoAndDont;
