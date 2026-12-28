import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { usePermissions } from '../../hooks/usePermissions';
import DashboardHeader from './DashboardHeader';
import DashboardStats from './DashboardStats';
import HourlyChart from './HourlyChart';
import TopProducts from './TopProducts';
import PaymentMethods from './PaymentMethods';
import QuickActions from './QuickActions';
import PendingReconciliation from './PendingReconciliation';
import { recall, useKeptState } from '../../lib/screenCache';

const Dashboard = () => {
  const { canAccess } = usePermissions();
  // Store-wide sales KPIs are a business-management view, not something
  // Supervisor gets by default — reports:read is what actually distinguishes
  // Manager/Admin/Viewer (who hold it) from Supervisor (who doesn't), so
  // gating on it here is what keeps this dashboard "operational" for
  // Supervisor and "store-wide" for Manager+, per the role's business
  // definition rather than an invented dashboard-specific flag.
  const showBusinessKpis = canAccess.viewReports;
  const navigate = useNavigate();

  const [stats, setStats] = useKeptState('dashboard:stats', {
    todaySales: 0,
    transactionCount: 0,
    averageTicket: 0,
    lastSale: null,
    hourlyStats: [],
    topProducts: [],
    paymentMethods: {},
  });
  const [isLoading, setIsLoading] = useState(() => !recall('dashboard:stats'));
  const [error, setError] = useState(null);
  const [selectedTimeframe, setSelectedTimeframe] = useState('today');
  const [lastUpdated, setLastUpdated] = useKeptState('dashboard:updated', null);

  const fetchStats = async () => {
    if (!showBusinessKpis) return;
    if (!recall('dashboard:stats')) setIsLoading(true);
    setError(null);
    try {
      const salesResponse = await api.get('/sales');
      const sales = salesResponse.data || [];
      const today = new Date().toDateString();
      const todaySales = sales.filter((s) => new Date(s.createdAt).toDateString() === today);
      const todayTotal = todaySales.reduce((sum, s) => sum + s.total, 0);
      setStats({
        todaySales: todayTotal,
        transactionCount: todaySales.length,
        averageTicket: todaySales.length ? todayTotal / todaySales.length : 0,
        lastSale: todaySales[0] ? new Date(todaySales[0].createdAt).toLocaleTimeString() : null,
        hourlyStats: [],
        topProducts: [],
        paymentMethods: {},
      });
      setLastUpdated(new Date().toISOString());
    } catch {
      setError('Failed to load dashboard data');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTimeframe]);

  return (
    <div className="space-y-4">
      <DashboardHeader
        selectedTimeframe={selectedTimeframe}
        onTimeframeChange={setSelectedTimeframe}
        onRefresh={fetchStats}
        lastUpdated={lastUpdated}
      />

      {error && (
        <div className="panel border-amber-300 bg-amber-50 text-amber-900 text-xs p-3">{error}</div>
      )}

      {canAccess.reconcileShift && <PendingReconciliation />}

      {showBusinessKpis && <DashboardStats stats={stats} isLoading={isLoading} />}
      <QuickActions onActionClick={(a) => navigate(a.path)} />

      {showBusinessKpis && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2">
              <HourlyChart data={stats.hourlyStats} isLoading={isLoading} />
            </div>
            <TopProducts data={stats.topProducts} isLoading={isLoading} />
          </div>
          <PaymentMethods data={stats.paymentMethods} isLoading={isLoading} />
        </>
      )}
    </div>
  );
};

export default Dashboard;
