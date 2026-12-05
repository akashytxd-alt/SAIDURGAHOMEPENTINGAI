import type {
  ExpenseCategory,
  Language,
  NavModule,
  PaymentMode,
  SiteStatus,
  UserRole,
  WorkCategory,
  WorkerTransactionType,
} from './types.js';

export const NAV_LABELS: Record<NavModule, { en: string; hi: string }> = {
  dashboard: { en: 'Dashboard', hi: 'डैशबोर्ड' },
  jarvis: { en: 'JARVIS AI', hi: 'जार्विस AI' },
  sites: { en: 'Sites', hi: 'साइट्स' },
  workers: { en: 'Workers', hi: 'वर्कर' },
  attendance: { en: 'Attendance', hi: 'हाजिरी' },
  khata: { en: 'Khata & Salary', hi: 'खाता व सैलरी' },
  payments: { en: 'Payments', hi: 'पेमेंट' },
  expenses: { en: 'Expenses', hi: 'खर्च' },
  work: { en: 'Painting Work', hi: 'पेंटिंग काम' },
  billing: { en: 'Client Billing', hi: 'क्लाइंट बिल' },
  reports: { en: 'Reports', hi: 'रिपोर्ट्स' },
  settings: { en: 'Settings', hi: 'सेटिंग्स' },
};

export const PAYMENT_MODE_LABELS: Record<PaymentMode, { en: string; hi: string }> = {
  cash: { en: 'Cash', hi: 'नकद (Cash)' },
  gpay: { en: 'Google Pay', hi: 'गूगल पे' },
  phonepe: { en: 'PhonePe', hi: 'फोनपे' },
  bank_transfer: { en: 'Bank Transfer', hi: 'बैंक ट्रांसफर' },
  other: { en: 'Other', hi: 'अन्य' },
};

export const TX_TYPE_LABELS: Record<WorkerTransactionType, { en: string; hi: string }> = {
  advance: { en: 'Advance Paid', hi: 'एडवांस दिया' },
  salary_payment: { en: 'Salary Payment', hi: 'सैलरी पेमेंट' },
  extra_earning: { en: 'Extra Earning', hi: 'एक्स्ट्रा कमाई' },
  deduction: { en: 'Deduction', hi: 'कटौती' },
  adjustment: { en: 'Adjustment', hi: 'एडजस्टमेंट' },
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, { en: string; hi: string }> = {
  worker_kharchi: { en: 'Worker Kharchi', hi: 'वर्कर खर्ची' },
  food: { en: 'Food', hi: 'खाना / चाय' },
  transport: { en: 'Transport', hi: 'ट्रांसपोर्ट' },
  petrol: { en: 'Petrol', hi: 'पेट्रोल' },
  tools: { en: 'Tools', hi: 'औज़ार / ब्रश' },
  material: { en: 'Material', hi: 'मटेरियल' },
  advance: { en: 'Advance', hi: 'एडवांस' },
  accommodation: { en: 'Accommodation', hi: 'रूम / किराया' },
  other: { en: 'Other Expenses', hi: 'अन्य खर्च' },
};

export const WORK_CATEGORY_LABELS: Record<WorkCategory, { en: string; hi: string }> = {
  first_coat_putty: { en: 'First Coat Putty', hi: 'पहला कोट पुट्टी' },
  second_coat_putty: { en: 'Second Coat Putty', hi: 'दूसरा कोट पुट्टी' },
  sanding: { en: 'Sanding', hi: 'सैंडिंग / घिसाई' },
  primer: { en: 'Primer', hi: 'प्राइमर' },
  first_coat_paint: { en: 'First Coat Paint', hi: 'पहला कोट पेंट' },
  second_coat_paint: { en: 'Second Coat Paint', hi: 'दूसरा कोट पेंट' },
  touch_up: { en: 'Touch-up', hi: 'टच-अप' },
  other: { en: 'Other Work', hi: 'अन्य कार्य' },
};

export const SITE_STATUS_LABELS: Record<SiteStatus, { en: string; hi: string }> = {
  active: { en: 'Active', hi: 'सक्रिय' },
  completed: { en: 'Completed', hi: 'पूर्ण' },
  on_hold: { en: 'On Hold', hi: 'होल्ड पर' },
};

export const ROLE_LABELS: Record<UserRole, { en: string; hi: string }> = {
  owner: { en: 'Owner', hi: 'मालिक (Owner)' },
  admin: { en: 'Admin', hi: 'एडमिन' },
  supervisor: { en: 'Supervisor', hi: 'सुपरवाइजर' },
  accountant: { en: 'Accountant', hi: 'अकाउंटेंट' },
  readonly: { en: 'Read-only', hi: 'केवल देखें' },
};

export function pick(lang: Language, en: string, hi: string): string {
  return lang === 'hi' ? hi : en;
}

export const UI_COPY = {
  tagline: {
    en: 'Your Business. Your Workers. Your Accounts. One Intelligent Assistant.',
    hi: 'आपका बिज़नेस। आपके वर्कर। आपका खाता। एक बुद्धिमान सहायक।',
  },
  askJarvis: { en: 'Ask JARVIS', hi: 'जार्विस से पूछें' },
  allSites: { en: 'All Sites', hi: 'सभी साइट्स' },
  allMonths: { en: 'All Time', hi: 'पूरा समय' },
  save: { en: 'Save', hi: 'सेव करें' },
  cancel: { en: 'Cancel', hi: 'रद्द करें' },
  confirm: { en: 'Confirm', hi: 'पुष्टि करें' },
  edit: { en: 'Edit', hi: 'बदलें' },
  delete: { en: 'Delete', hi: 'हटाएं' },
  search: { en: 'Search', hi: 'खोजें' },
  exportExcel: { en: 'Export Excel', hi: 'एक्सेल डाउनलोड' },
  exportPdf: { en: 'Export PDF', hi: 'पीडीएफ डाउनलोड' },
  printA4: { en: 'Print A4', hi: 'प्रिंट A4' },
  shareWhatsapp: { en: 'WhatsApp', hi: 'व्हाट्सएप' },
  offlineMode: { en: 'Offline · Viewing Cached Data', hi: 'ऑफलाइन · कैश्ड डेटा' },
  syncNow: { en: 'Sync Queue', hi: 'सिंक करें' },
  signIn: { en: 'Sign In', hi: 'लॉगिन' },
  claimOwner: { en: 'Set Owner Password', hi: 'ओनर पासवर्ड सेट करें' },
  signOut: { en: 'Sign Out', hi: 'लॉगआउट' },
};
