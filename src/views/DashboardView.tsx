import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Building2, Mic } from 'lucide-react';
import { JarvisOrb } from '../components/JarvisOrb';
import {
  formatINR,
  formatNumberIN,
  formatShortDate,
} from '../shared/finance';
import { SITE_STATUS_LABELS, pick } from '../shared/i18n';
import type { DashboardMetrics, Language, NavModule } from '../shared/types';

interface DashboardViewProps {
  metrics: DashboardMetrics;
  companyName: string;
  city: string;
  lang: Language;
  selectedSiteId: string;
  selectedMonth: string;
  sites: Array<{ id: string; name: string }>;
  onSelectSite: (id: string) => void;
  onSelectMonth: (month: string) => void;
  onNavigate: (mod: NavModule, siteId?: string) => void;
  onQuickJarvisPrompt: (prompt: string) => void;
  isSupervisor: boolean;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  companyName,
  city,
  lang,
  selectedSiteId,
  selectedMonth,
  sites,
  onSelectSite,
  onSelectMonth,
  onNavigate,
  onQuickJarvisPrompt,
  isSupervisor,
}) => {
  const siteChartData = metrics.siteSummaries.map((s) => ({
    name: s.siteName.replace(' – Add site name later', '').slice(0, 16),
    Expenses: Math.round(s.expenses),
    Advances: Math.round(s.advances),
    Payments: Math.round(s.payments),
    ...(isSupervisor ? {} : { Billed: Math.round(s.grossBilled) }),
  }));

  return (
    <div className="space-y-8">
      {/* Hero Focal Row: Executive Header + JARVIS Voice Launch */}
      <section className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs text-[#D4AF57] tracking-wide">
            {companyName} <span aria-hidden="true">·</span> {city}{' '}
            <span aria-hidden="true">·</span> {formatShortDate(metrics.todayDate)} (IST)
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
            {pick(
              lang,
              'Operations & Accounts Overview',
              'ऑपरेशन और खाता सारांश'
            )}
          </h1>
          <p className="text-sm text-[#9BB0C9] leading-relaxed">
            {pick(
              lang,
              `${metrics.todayPresent} present, ${metrics.todayHalfDay} half-day, and ${metrics.todayAbsent} absent today across ${metrics.siteSummaries.length} sites.${metrics.todayUnmarked > 0 ? ` ${metrics.todayUnmarked} active workers are still unmarked.` : ' All active workers accounted for.'}`,
              `आज ${metrics.siteSummaries.length} साइट्स पर ${metrics.todayPresent} प्रेजेंट, ${metrics.todayHalfDay} हाफ-डे और ${metrics.todayAbsent} एब्सेंट हैं।${metrics.todayUnmarked > 0 ? ` ${metrics.todayUnmarked} वर्कर की हाजिरी बाकी है।` : ' सभी वर्कर की हाजिरी पूरी है।'}`
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <select
              value={selectedSiteId}
              onChange={(e) => onSelectSite(e.target.value)}
              aria-label="Filter by site"
              className="px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-xs font-medium text-white focus:outline-none focus:border-[#D4AF57]"
            >
              <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <input
              type="month"
              value={selectedMonth === 'ALL' ? metrics.todayDate.slice(0, 7) : selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              aria-label="Filter by month"
              className="px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-xs font-medium text-white font-mono tabular-nums focus:outline-none focus:border-[#D4AF57]"
            />
            {selectedMonth !== 'ALL' && (
              <button
                type="button"
                onClick={() => onSelectMonth('ALL')}
                className="text-xs text-[#9BB0C9] hover:text-[#D4AF57] px-2 py-1.5 cursor-pointer whitespace-nowrap"
              >
                {pick(lang, 'Show All Time', 'पूरा समय')}
              </button>
            )}
          </div>
        </div>

        {/* JARVIS Voice Launch Anchor */}
        <div className="flex items-center gap-5 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-white/[0.08] lg:pl-7 shrink-0">
          <JarvisOrb
            state="idle"
            size="md"
            onClick={() => onNavigate('jarvis')}
            ariaLabel={pick(lang, 'Open JARVIS Hindi voice assistant', 'जार्विस हिंदी वॉइस असिस्टेंट खोलें')}
          />
          <div className="space-y-2">
            <p className="font-display text-base font-semibold text-white">JARVIS AI</p>
            <p className="text-xs text-[#9BB0C9] max-w-[200px]">
              {pick(
                lang,
                'Speak in Hindi or Hinglish for attendance, advances & reports.',
                'हाजिरी, एडवांस व रिपोर्ट के लिए हिंदी में बोलें।'
              )}
            </p>
            <button
              type="button"
              onClick={() => onQuickJarvisPrompt('Aaj ka business summary batao')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D4AF57] hover:text-[#EDD699] cursor-pointer whitespace-nowrap"
            >
              <Mic className="w-3.5 h-3.5" />
              {pick(lang, 'Ask today’s summary', 'आज का सारांश सुनें')}
            </button>
          </div>
        </div>
      </section>

      {/* Primary KPI Grid — All 12 Real-Time Database Metrics in Clean Hairline Strips (Zero Nested Cards) */}
      <section aria-label="Real-time business metrics" className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-hidden">
        {/* Row 1: Workforce & Attendance */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.07]">
          <button
            type="button"
            onClick={() => onNavigate('workers')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Active Workers', 'सक्रिय वर्कर')}</p>
            <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-white">
              {metrics.totalActiveWorkers}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {metrics.totalWorkers} {pick(lang, 'total registered', 'कुल दर्ज')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Present Today', 'आज प्रेजेंट')}</p>
            <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-emerald-400">
              {metrics.todayPresent}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {metrics.todayHalfDay} {pick(lang, 'half-day', 'हाफ-डे')} <span aria-hidden="true">·</span>{' '}
              {metrics.todayUnmarked} {pick(lang, 'unmarked', 'बाकी')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Absent Today', 'आज एब्सेंट')}</p>
            <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-red-400">
              {metrics.todayAbsent}
            </p>
            <p className="mt-1.5 text-xs text-amber-400/90">
              {metrics.todayHalfDay} {pick(lang, 'half-day (0.5)', 'हाफ-डे (0.5)')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Total Attendance', 'कुल हाजिरी')}</p>
            <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-white">
              {formatNumberIN(metrics.totalAttendanceDays, 1)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Effective man-days', 'कुल कार्य दिवस')} ({metrics.month})
            </p>
          </button>
        </div>

        <div className="border-t border-white/[0.08]" />

        {/* Row 2: Worker Khata & Salary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.07]">
          <button
            type="button"
            onClick={() => onNavigate('khata')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Worker Advances', 'कुल एडवांस')}</p>
            <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-amber-400">
              {formatINR(metrics.totalWorkerAdvances)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Deducted from khata', 'खाते से समायोजित')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('khata')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Total Salary Payable', 'कुल देय सैलरी')}</p>
            <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#D4AF57]">
              {formatINR(metrics.totalSalaryPayable)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Earned', 'कमाई')}: {formatINR(metrics.totalSalaryEarned)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Payments Made', 'किया गया पेमेंट')}</p>
            <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-emerald-400">
              {formatINR(metrics.totalPaymentsMade)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Salary payouts logged', 'सैलरी भुगतान दर्ज')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('khata')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Outstanding Worker Bal.', 'बाकी वर्कर बैलेंस')}</p>
            <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-white">
              {formatINR(metrics.totalOutstandingWorkerBalance)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Net after advances & paid', 'एडवांस व पेमेंट के बाद')}
            </p>
          </button>
        </div>

        <div className="border-t border-white/[0.08]" />

        {/* Row 3: Site Expenses, Painting Work & Client Billing */}
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Business Expenses', 'कुल साइट खर्च')}</p>
            <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-white">
              {formatINR(metrics.totalOperationalExpenses)}
            </p>
            <p className="mt-1.5 text-xs text-[#6C839E]">
              {pick(lang, 'Excludes worker advances (no double count)', 'एडवांस अलग रखे गए (डबल काउंट नहीं)')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('work')}
            className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
          >
            <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Overall Work Progress', 'कुल काम की प्रगति')}</p>
            <div className="mt-2 flex items-baseline gap-3">
              <p className="font-mono tabular-nums text-xl sm:text-2xl font-semibold text-[#D4AF57]">
                {metrics.overallProgressPct}%
              </p>
              <span className="text-xs font-mono tabular-nums text-[#9BB0C9]">
                {formatNumberIN(metrics.totalCompletedSqft)} / {formatNumberIN(metrics.totalEstimatedSqft)} sq.ft
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#081426] overflow-hidden">
              <div
                className="h-full bg-[#D4AF57] rounded-full transition-transform duration-300"
                style={{ width: `${metrics.overallProgressPct}%` }}
              />
            </div>
          </button>

          {!isSupervisor ? (
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Pending Client Bills', 'बाकी क्लाइंट बिल')}</p>
              <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-red-400">
                {formatINR(metrics.pendingClientBillsAmount)}
              </p>
              <p className="mt-1.5 text-xs text-[#6C839E]">
                {metrics.pendingClientBillsCount} {pick(lang, 'open bills', 'खुले बिल')}{' '}
                <span aria-hidden="true">·</span> {pick(lang, 'Hold', 'होल्ड')}{' '}
                {formatINR(metrics.totalHoldRetention)}
              </p>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="p-5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Cash Outflow (Site)', 'कुल नकद निकासी')}</p>
              <p className="mt-2 font-mono tabular-nums text-xl sm:text-2xl font-semibold text-white">
                {formatINR(metrics.totalCashOutflow)}
              </p>
              <p className="mt-1.5 text-xs text-[#6C839E]">
                {pick(lang, 'Expenses + advances + payouts', 'खर्च + एडवांस + पेमेंट')}
              </p>
            </button>
          )}
        </div>
      </section>

      {/* Two Clean Charts */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {pick(lang, '14-Day Attendance Trend', '14-दिन की हाजिरी ट्रेंड')}
              </h2>
              <p className="text-xs text-[#9BB0C9] mt-0.5">
                {pick(lang, 'Present · Half-day · Absent headcount', 'प्रेजेंट · हाफ-डे · एब्सेंट संख्या')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="text-xs text-[#D4AF57] hover:text-[#EDD699] whitespace-nowrap cursor-pointer"
            >
              {pick(lang, 'Mark Today', 'हाजिरी लगाएं')}
            </button>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics.attendanceTrend} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                <defs>
                  <linearGradient id="presentFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22C55E" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#22C55E" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="halfFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D4AF57" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#D4AF57" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#9BB0C9', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#9BB0C9', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#081426',
                    borderColor: 'rgba(212,175,87,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F5F7FA',
                  }}
                />
                <Area type="monotone" dataKey="present" name="Present" stroke="#22C55E" strokeWidth={2} fill="url(#presentFill)" />
                <Area type="monotone" dataKey="halfDay" name="Half Day" stroke="#D4AF57" strokeWidth={1.75} fill="url(#halfFill)" />
                <Area type="monotone" dataKey="absent" name="Absent" stroke="#EF4444" strokeWidth={1.5} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {pick(lang, 'Site Financial Comparison', 'साइट-वार वित्तीय तुलना')}
              </h2>
              <p className="text-xs text-[#9BB0C9] mt-0.5">
                {isSupervisor
                  ? pick(lang, 'Operational expenses vs worker advances & payments', 'साइट खर्च बनाम एडवांस व पेमेंट')
                  : pick(lang, 'Expenses · Advances · Salary Paid (INR)', 'खर्च · एडवांस · सैलरी पेमेंट (₹)')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs text-[#D4AF57] hover:text-[#EDD699] whitespace-nowrap cursor-pointer"
            >
              {pick(lang, 'All Reports', 'सभी रिपोर्ट्स')}
            </button>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={siteChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#9BB0C9', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: '#9BB0C9', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v))}
                  contentStyle={{
                    backgroundColor: '#081426',
                    borderColor: 'rgba(212,175,87,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F5F7FA',
                  }}
                />
                <Bar dataKey="Expenses" fill="#D4AF57" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Advances" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Payments" fill="#22C55E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Site-wise Work Progress Cards */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-semibold text-white">
            {pick(lang, 'Active & Upcoming Sites', 'साइट-वार प्रगति')}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('sites')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D4AF57] hover:text-[#EDD699] cursor-pointer whitespace-nowrap"
          >
            {pick(lang, 'Manage All Sites', 'सभी साइट्स देखें')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {metrics.siteSummaries.map((site) => {
            const statusTone =
              site.status === 'active'
                ? 'text-emerald-400'
                : site.status === 'completed'
                  ? 'text-[#D4AF57]'
                  : 'text-amber-400';

            return (
              <button
                key={site.siteId}
                type="button"
                onClick={() => onNavigate('sites', site.siteId)}
                className="group text-left bg-[#11243B] border border-white/[0.08] hover:border-[#D4AF57]/45 rounded-xl overflow-hidden transition-colors cursor-pointer flex flex-col"
              >
                <div className="relative h-36 w-full bg-[#0C1C33] overflow-hidden">
                  {site.imageUrl ? (
                    <img
                      src={site.imageUrl}
                      alt={`${site.siteName} architectural view`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-[radial-gradient(circle_at_top,#193250,#081426)] text-[#9BB0C9]">
                      <Building2 className="w-8 h-8 text-[#D4AF57]/60 mb-1.5" />
                      <span className="text-xs text-[#6C839E]">
                        {pick(lang, 'Ready for mobilization', 'साइट नाम जोड़ने के लिए तैयार')}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#081426]/90 via-[#081426]/25 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-white truncate">
                      {site.siteName}
                    </h3>
                    <span className={`text-xs font-medium shrink-0 ${statusTone}`}>
                      {SITE_STATUS_LABELS[site.status][lang]}
                    </span>
                  </div>
                </div>

                <div className="p-4 sm:p-5 space-y-4 flex-1 flex flex-col justify-between">
                  <p className="text-xs text-[#9BB0C9] truncate">
                    {site.location} <span aria-hidden="true">·</span> {site.supervisorName || 'Unassigned'}
                  </p>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="text-[#9BB0C9]">{pick(lang, 'Work Progress', 'कार्य प्रगति')}</span>
                      <span className="font-mono tabular-nums text-[#D4AF57] font-medium">
                        {site.progressPct}% ({formatNumberIN(site.completedSqft)} sq.ft)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[#081426] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#D4AF57] rounded-full"
                        style={{ width: `${site.progressPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.07] text-xs">
                    <div>
                      <p className="text-[#6C839E]">{pick(lang, 'Today', 'आज')}</p>
                      <p className="font-mono tabular-nums text-white font-medium mt-0.5">
                        {site.todayPresent}/{site.activeWorkers} P
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6C839E]">{pick(lang, 'Expenses', 'खर्च')}</p>
                      <p className="font-mono tabular-nums text-white font-medium mt-0.5">
                        {formatINR(site.expenses)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[#6C839E]">
                        {isSupervisor ? pick(lang, 'Advances', 'एडवांस') : pick(lang, 'Pending Bill', 'बाकी बिल')}
                      </p>
                      <p className="font-mono tabular-nums text-[#D4AF57] font-medium mt-0.5">
                        {formatINR(isSupervisor ? site.advances : site.pendingBills)}
                      </p>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
