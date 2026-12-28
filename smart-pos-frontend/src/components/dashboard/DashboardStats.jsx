import React from 'react';
import { DollarSign, ShoppingCart, Users, Clock } from 'lucide-react';
import StatCard from '../ui/StatCard';

const DashboardStats = ({ stats, isLoading }) => {
  const formatCurrency = (amount) =>
    new Intl.NumberFormat('en-ZM', { style: 'currency', currency: 'ZMW' }).format(amount ?? 0);

  const shown = (value) => (isLoading ? '…' : value);
  const cards = [
    { title: "Today's sales", value: shown(formatCurrency(stats.todaySales)), icon: DollarSign },
    { title: 'Transactions', value: shown(stats.transactionCount ?? 0), icon: ShoppingCart, mono: true },
    { title: 'Avg. ticket', value: shown(formatCurrency(stats.averageTicket)), icon: Users },
    { title: 'Last sale', value: shown(stats.lastSale || '—'), icon: Clock, mono: true },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {cards.map((card) => (
        <StatCard key={card.title} {...card} />
      ))}
    </div>
  );
};

export default DashboardStats;
