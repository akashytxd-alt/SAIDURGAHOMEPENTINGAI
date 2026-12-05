import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  computeClientBillTotals,
  getAttendanceDayValue,
  getTodayIST,
  makeAttendanceKey,
  mulMoney,
  shiftDateISO,
} from '../src/shared/finance.js';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  ERPDatabase,
  PendingConfirmation,
  PublicUser,
  UserAccount,
  UserRole,
} from '../src/shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'erp-db.json');

export const COMPANY_ID = 'comp_sai_durga_hyd';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function nowISO(): string {
  return new Date().toISOString();
}

export function sanitizeUser(user: UserAccount): PublicUser {
  const { passwordHash: _h, passwordSalt: _s, ...pub } = user;
  return pub;
}

export function createInitialSeedDatabase(
  todayOverride?: string,
  seedDemoData = false
): ERPDatabase {
  const today = todayOverride ?? getTodayIST();
  const createdAt = nowISO();
  const ownerId = 'usr_owner_1';
  const sup1Id = 'usr_sup_pmr';
  const sup2Id = 'usr_sup_sia';
  const accId = 'usr_acc_1';

  const sitePmr = 'site_pmr_agratha';
  const siteSia = 'site_india_sia';
  const siteThird = 'site_third_tbd';

  const sites: ERPDatabase['sites'] = [
    {
      id: sitePmr,
      companyId: COMPANY_ID,
      name: 'PMR AGRATHA',
      clientName: seedDemoData ? 'PMR Infra Developers Pvt. Ltd.' : '',
      location: 'Kokapet, Hyderabad, Telangana',
      startDate: seedDemoData ? shiftDateISO(today, -95) : today,
      contractRate: seedDemoData ? 18.5 : 0,
      estimatedSqft: seedDemoData ? 85000 : 0,
      workDescription: seedDemoData
        ? 'Interior 2-coat putty, sanding, primer & royal emulsion painting across Towers A, B & C (18 floors).'
        : '',
      supervisorName: 'Venkat Rao',
      supervisorPhone: '9848210455',
      status: 'active',
      imageUrl: '/src/assets/images/site_pmr_agratha_1796403105937.jpg',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: siteSia,
      companyId: COMPANY_ID,
      name: 'INDIA SIA PROSPERA',
      clientName: seedDemoData ? 'India Sia Builders LLP' : '',
      location: 'Tellapur, Hyderabad, Telangana',
      startDate: seedDemoData ? shiftDateISO(today, -62) : today,
      contractRate: seedDemoData ? 17.0 : 0,
      estimatedSqft: seedDemoData ? 64000 : 0,
      workDescription: seedDemoData
        ? 'Full apartment interior putty, primer, 2-coat acrylic emulsion and corridor touch-up work.'
        : '',
      supervisorName: 'Srinivas Reddy',
      supervisorPhone: '9701458220',
      status: 'active',
      imageUrl: '/src/assets/images/site_india_sia_1796403106701.jpg',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: siteThird,
      companyId: COMPANY_ID,
      name: 'THIRD SITE – Add site name later',
      clientName: seedDemoData ? 'Client Pending Confirmation' : '',
      location: 'Gachibowli, Hyderabad, Telangana',
      startDate: today,
      contractRate: seedDemoData ? 18.0 : 0,
      estimatedSqft: seedDemoData ? 40000 : 0,
      workDescription: seedDemoData
        ? 'Upcoming residential block contract. Rename site and assign supervisor once mobilized.'
        : '',
      supervisorName: 'Unassigned',
      supervisorPhone: '',
      status: 'on_hold',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  const workers: ERPDatabase['workers'] = [
    {
      id: 'wrk_raju',
      companyId: COMPANY_ID,
      workerCode: 'SDW-001',
      fullName: 'Raju Yadav',
      fatherName: 'Ramu Yadav',
      mobile: '9849123401',
      altMobile: '9000123401',
      address: 'H.No 4-2-18, Miyapur, Hyderabad',
      dailyWage: 800,
      joiningDate: shiftDateISO(today, -120),
      assignedSiteId: sitePmr,
      status: 'active',
      hasBankAccount: false,
      upiId: 'raju.painter@okaxis',
      notes: 'Senior putty & texture painter. Prefers Cash or PhonePe.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_deepak',
      companyId: COMPANY_ID,
      workerCode: 'SDW-002',
      fullName: 'Deepak Verma',
      fatherName: 'Mohan Verma',
      mobile: '9849123402',
      address: 'Kukatpally Phase 3, Hyderabad',
      dailyWage: 750,
      joiningDate: shiftDateISO(today, -105),
      assignedSiteId: sitePmr,
      status: 'active',
      hasBankAccount: true,
      bankDetails: 'SBI Kukatpally · A/C xxxx4821 · IFSC SBIN0020112',
      upiId: 'deepakverma@ybl',
      notes: 'Specialist in primer & emulsion roller finishing.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_suresh',
      companyId: COMPANY_ID,
      workerCode: 'SDW-003',
      fullName: 'Suresh Kumar',
      fatherName: 'Shankar Lal',
      mobile: '9849123403',
      address: 'Chandanagar, Hyderabad',
      dailyWage: 850,
      joiningDate: shiftDateISO(today, -150),
      assignedSiteId: sitePmr,
      status: 'active',
      hasBankAccount: true,
      bankDetails: 'HDFC Miyapur · A/C xxxx9104 · IFSC HDFC0001642',
      upiId: 'sureshk@okhdfcbank',
      notes: 'Team lead for Tower A finishing.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_mahesh',
      companyId: COMPANY_ID,
      workerCode: 'SDW-004',
      fullName: 'Mahesh Reddy',
      fatherName: 'Narayana Reddy',
      mobile: '9849123404',
      address: 'Nallagandla, Hyderabad',
      dailyWage: 750,
      joiningDate: shiftDateISO(today, -90),
      assignedSiteId: siteSia,
      status: 'active',
      hasBankAccount: false,
      notes: 'Transferred from PMR AGRATHA to INDIA SIA PROSPERA mid-cycle. Cash only.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_ravi',
      companyId: COMPANY_ID,
      workerCode: 'SDW-005',
      fullName: 'Ravi Goud',
      fatherName: 'Balaiah Goud',
      mobile: '9849123405',
      address: 'Serilingampally, Hyderabad',
      dailyWage: 700,
      joiningDate: shiftDateISO(today, -80),
      assignedSiteId: sitePmr,
      status: 'active',
      hasBankAccount: false,
      notes: 'Sanding and first-coat putty specialist. No bank account.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_kiran',
      companyId: COMPANY_ID,
      workerCode: 'SDW-006',
      fullName: 'Kiran Naik',
      fatherName: 'Babu Naik',
      mobile: '9849123406',
      address: 'Lingampally, Hyderabad',
      dailyWage: 800,
      joiningDate: shiftDateISO(today, -70),
      assignedSiteId: siteSia,
      status: 'active',
      hasBankAccount: true,
      bankDetails: 'Union Bank Tellapur · A/C xxxx3319',
      upiId: 'kirannaik@ybl',
      notes: 'Lead painter at India Sia Prospera Block B.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_ramesh',
      companyId: COMPANY_ID,
      workerCode: 'SDW-007',
      fullName: 'Ramesh Patel',
      fatherName: 'Dinesh Patel',
      mobile: '9849123407',
      address: 'Patancheru, Hyderabad',
      dailyWage: 720,
      joiningDate: shiftDateISO(today, -60),
      assignedSiteId: siteSia,
      status: 'active',
      hasBankAccount: false,
      upiId: 'rameshpatel@paytm',
      notes: 'Putty & primer crew.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_vikram',
      companyId: COMPANY_ID,
      workerCode: 'SDW-008',
      fullName: 'Vikram Singh',
      fatherName: 'Harish Singh',
      mobile: '9849123408',
      address: 'Madhapur, Hyderabad',
      dailyWage: 780,
      joiningDate: shiftDateISO(today, -55),
      assignedSiteId: siteSia,
      status: 'active',
      hasBankAccount: true,
      bankDetails: 'ICICI Kondapur · A/C xxxx7723',
      notes: 'Second coat enamel & luxury emulsion.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_ajay',
      companyId: COMPANY_ID,
      workerCode: 'SDW-009',
      fullName: 'Ajay Kumar',
      fatherName: 'Prakash Kumar',
      mobile: '9849123409',
      address: 'Kondapur, Hyderabad',
      dailyWage: 650,
      joiningDate: shiftDateISO(today, -45),
      assignedSiteId: sitePmr,
      status: 'active',
      hasBankAccount: false,
      notes: 'Helper & sanding crew. Cash payment.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'wrk_santosh',
      companyId: COMPANY_ID,
      workerCode: 'SDW-010',
      fullName: 'Santosh Sharma',
      fatherName: 'Gopal Sharma',
      mobile: '9849123410',
      address: 'Manikonda, Hyderabad',
      dailyWage: 700,
      joiningDate: shiftDateISO(today, -140),
      assignedSiteId: siteSia,
      status: 'inactive',
      hasBankAccount: false,
      notes: 'Returned to hometown on leave.',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  const workerAssignments: ERPDatabase['workerAssignments'] = [
    ...workers.map((w) => ({
      id: `asg_init_${w.id}`,
      companyId: COMPANY_ID,
      workerId: w.id,
      siteId: w.id === 'wrk_mahesh' ? sitePmr : w.assignedSiteId,
      startDate: w.joiningDate,
      endDate: w.id === 'wrk_mahesh' ? shiftDateISO(today, -6) : undefined,
      dailyWageAtAssignment: w.id === 'wrk_mahesh' ? 700 : w.dailyWage,
      reason: 'Initial site assignment',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    })),
    {
      id: 'asg_transfer_mahesh',
      companyId: COMPANY_ID,
      workerId: 'wrk_mahesh',
      fromSiteId: sitePmr,
      siteId: siteSia,
      startDate: shiftDateISO(today, -5),
      dailyWageAtAssignment: 750,
      reason: 'Mobilized for Block B primer acceleration with ₹50 wage upgrade',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  // Generate deterministic 14 days of realistic attendance within the current month (and trailing days)
  const attendance: AttendanceRecord[] = [];
  const patterns: Record<string, AttendanceStatus[]> = {
    wrk_raju: ['P', 'P', 'P', 'H', 'P', 'P', 'P', 'P', 'P', 'P', 'A', 'P', 'P', 'P'],
    wrk_deepak: ['P', 'P', 'A', 'P', 'P', 'P', 'H', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    wrk_suresh: ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'H', 'P', 'P', 'P', 'P', 'P'],
    wrk_mahesh: ['P', 'P', 'P', 'P', 'A', 'P', 'P', 'P', 'P', 'P', 'P', 'H', 'P', 'P'],
    wrk_ravi: ['P', 'H', 'P', 'P', 'P', 'A', 'P', 'P', 'P', 'P', 'P', 'P', 'H', 'A'],
    wrk_kiran: ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'A', 'P', 'P', 'P', 'P', 'P', 'P'],
    wrk_ramesh: ['P', 'P', 'H', 'P', 'P', 'P', 'P', 'P', 'P', 'H', 'P', 'P', 'P', 'H'],
    wrk_vikram: ['P', 'P', 'P', 'A', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    wrk_ajay: ['P', 'A', 'P', 'P', 'H', 'P', 'P', 'P', 'P', 'A', 'P', 'P', 'P', 'P'],
  };

  for (const w of workers.filter((x) => x.status === 'active')) {
    const seq = patterns[w.id] ?? [];
    for (let idx = 0; idx < 14; idx++) {
      const offset = idx - 13; // -13 .. 0
      // Leave Ajay & Vikram unmarked for TODAY (offset === 0) so supervisor alerts & voice marking feel live
      if (offset === 0 && (w.id === 'wrk_ajay' || w.id === 'wrk_vikram')) continue;
      const date = shiftDateISO(today, offset);
      const status = seq[idx] ?? 'P';
      // Mahesh was at PMR AGRATHA at ₹700/day until -6, then INDIA SIA PROSPERA at ₹750/day
      const isMaheshOld = w.id === 'wrk_mahesh' && offset <= -6;
      const siteId = isMaheshOld ? sitePmr : w.assignedSiteId;
      const wageSnap = isMaheshOld ? 700 : w.dailyWage;
      const uniqueKey = makeAttendanceKey(w.id, siteId, date);
      attendance.push({
        id: `att_${w.id}_${date}`,
        companyId: COMPANY_ID,
        uniqueKey,
        workerId: w.id,
        siteId,
        date,
        status,
        dayValue: getAttendanceDayValue(status),
        dailyWageSnapshot: wageSnap,
        markedByName: siteId === sitePmr ? 'Venkat Rao' : 'Srinivas Reddy',
        createdAt,
        updatedAt: createdAt,
        createdBy: siteId === sitePmr ? sup1Id : sup2Id,
      });
    }
  }

  // Ensure current month also has transactions
  const workerTransactions: ERPDatabase['workerTransactions'] = [
    {
      id: 'tx_1',
      companyId: COMPANY_ID,
      workerId: 'wrk_raju',
      siteId: sitePmr,
      type: 'advance',
      amount: 2500,
      date: shiftDateISO(today, -3),
      paymentMode: 'phonepe',
      reference: 'UPI409821331',
      remarks: 'Family medical advance',
      receiptNo: 'RCP-2026-001',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_2',
      companyId: COMPANY_ID,
      workerId: 'wrk_deepak',
      siteId: sitePmr,
      type: 'advance',
      amount: 4500,
      date: shiftDateISO(today, -2),
      paymentMode: 'gpay',
      reference: 'GP882319044',
      remarks: 'House rent advance',
      receiptNo: 'RCP-2026-002',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_3',
      companyId: COMPANY_ID,
      workerId: 'wrk_suresh',
      siteId: sitePmr,
      type: 'salary_payment',
      amount: 4000,
      date: shiftDateISO(today, -1),
      paymentMode: 'bank_transfer',
      reference: 'IMPS99124401',
      remarks: 'Weekly partial settlement',
      receiptNo: 'RCP-2026-003',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_4',
      companyId: COMPANY_ID,
      workerId: 'wrk_suresh',
      siteId: sitePmr,
      type: 'extra_earning',
      amount: 600,
      date: shiftDateISO(today, -2),
      paymentMode: 'cash',
      remarks: 'Night overtime — lobby ceiling texture finish',
      receiptNo: 'RCP-2026-004',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_5',
      companyId: COMPANY_ID,
      workerId: 'wrk_kiran',
      siteId: siteSia,
      type: 'advance',
      amount: 2000,
      date: shiftDateISO(today, -2),
      paymentMode: 'cash',
      remarks: 'Site kharchi advance',
      receiptNo: 'RCP-2026-005',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
    {
      id: 'tx_6',
      companyId: COMPANY_ID,
      workerId: 'wrk_ramesh',
      siteId: siteSia,
      type: 'salary_payment',
      amount: 2500,
      date: shiftDateISO(today, -1),
      paymentMode: 'phonepe',
      reference: 'PP55129032',
      remarks: 'Interim wage payout',
      receiptNo: 'RCP-2026-006',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_7',
      companyId: COMPANY_ID,
      workerId: 'wrk_mahesh',
      siteId: sitePmr,
      type: 'advance',
      amount: 1500,
      date: shiftDateISO(today, -8),
      paymentMode: 'cash',
      remarks: 'Advance prior to India Sia transfer',
      receiptNo: 'RCP-2026-007',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'tx_8',
      companyId: COMPANY_ID,
      workerId: 'wrk_ravi',
      siteId: sitePmr,
      type: 'deduction',
      amount: 300,
      date: shiftDateISO(today, -1),
      paymentMode: 'cash',
      remarks: 'Lost LED inspection lamp recovery',
      receiptNo: 'RCP-2026-008',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'tx_9',
      companyId: COMPANY_ID,
      workerId: 'wrk_vikram',
      siteId: siteSia,
      type: 'advance',
      amount: 1800,
      date: shiftDateISO(today, -1),
      paymentMode: 'gpay',
      reference: 'GP11920042',
      remarks: 'Personal advance',
      receiptNo: 'RCP-2026-009',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  const expenses: ERPDatabase['expenses'] = [
    {
      id: 'exp_1',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      category: 'tools',
      amount: 4850,
      date: shiftDateISO(today, -3),
      paymentMode: 'gpay',
      vendorOrPayee: 'Sri Lakshmi Hardware, Kokapet',
      description: '12 Asian Paints rollers, putty blades, masking tapes & sandpaper rolls',
      reference: 'INV-882',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'exp_2',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      category: 'food',
      amount: 1650,
      date: shiftDateISO(today, -1),
      paymentMode: 'cash',
      vendorOrPayee: 'Site Canteen',
      description: 'Evening tea, snacks & overtime dinner for Tower A team',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'exp_3',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      category: 'accommodation',
      amount: 9500,
      date: shiftDateISO(today, -2),
      paymentMode: 'bank_transfer',
      vendorOrPayee: 'Raghavendra Labour Rooms',
      description: 'Monthly room rent for 5 Kokapet painters',
      reference: 'NEFT220911',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'exp_4',
      companyId: COMPANY_ID,
      siteId: siteSia,
      category: 'transport',
      amount: 2400,
      date: shiftDateISO(today, -2),
      paymentMode: 'phonepe',
      vendorOrPayee: 'Auto Tempo Rental',
      description: 'Scaffolding & ladder shifting from Miyapur yard to Tellapur',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
    {
      id: 'exp_5',
      companyId: COMPANY_ID,
      siteId: siteSia,
      category: 'material',
      amount: 6300,
      date: shiftDateISO(today, -1),
      paymentMode: 'bank_transfer',
      vendorOrPayee: 'Balaji Paints & Putty',
      description: 'Birla white wall putty touch-up bags & thinner drums',
      reference: 'BP-4410',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'exp_6',
      companyId: COMPANY_ID,
      siteId: siteSia,
      category: 'petrol',
      amount: 1200,
      date: today,
      paymentMode: 'cash',
      vendorOrPayee: 'HP Fuel Station Tellapur',
      description: 'Supervisor bike fuel allowance for site rounds',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
    {
      id: 'exp_7',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      category: 'worker_kharchi',
      amount: 1400,
      date: today,
      paymentMode: 'cash',
      vendorOrPayee: 'Site Crew',
      description: 'Weekly drinking water cans & miscellaneous consumables',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
  ];

  const workEntries: ERPDatabase['workEntries'] = [
    {
      id: 'wk_1',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      tower: 'Tower A',
      floor: '4th Floor',
      flatNumber: 'A-401',
      category: 'first_coat_putty',
      workerIds: ['wrk_raju', 'wrk_ravi'],
      sqft: 6200,
      ratePerSqft: 4.5,
      totalAmount: mulMoney(6200, 4.5),
      status: 'completed',
      completionDate: shiftDateISO(today, -9),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'wk_2',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      tower: 'Tower A',
      floor: '4th Floor',
      flatNumber: 'A-401',
      category: 'second_coat_putty',
      workerIds: ['wrk_raju', 'wrk_suresh'],
      sqft: 6200,
      ratePerSqft: 4.5,
      totalAmount: mulMoney(6200, 4.5),
      status: 'completed',
      completionDate: shiftDateISO(today, -6),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'wk_3',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      tower: 'Tower A',
      floor: '4th Floor',
      flatNumber: 'A-402',
      category: 'primer',
      workerIds: ['wrk_deepak', 'wrk_ajay'],
      sqft: 14500,
      ratePerSqft: 3.0,
      totalAmount: mulMoney(14500, 3.0),
      status: 'completed',
      completionDate: shiftDateISO(today, -4),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'wk_4',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      tower: 'Tower A',
      floor: '5th Floor',
      flatNumber: 'A-501',
      category: 'first_coat_paint',
      workerIds: ['wrk_suresh', 'wrk_deepak'],
      sqft: 18400,
      ratePerSqft: 4.0,
      totalAmount: mulMoney(18400, 4.0),
      status: 'completed',
      completionDate: shiftDateISO(today, -2),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'wk_5',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      tower: 'Tower B',
      floor: '3rd Floor',
      flatNumber: 'B-304',
      category: 'second_coat_paint',
      workerIds: ['wrk_raju', 'wrk_suresh', 'wrk_deepak'],
      sqft: 9800,
      ratePerSqft: 5.0,
      totalAmount: mulMoney(9800, 5.0),
      status: 'in_progress',
      remarks: 'Living room & master bedrooms complete; balconies tomorrow.',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup1Id,
    },
    {
      id: 'wk_6',
      companyId: COMPANY_ID,
      siteId: siteSia,
      tower: 'Block B',
      floor: '2nd Floor',
      flatNumber: 'B-201',
      category: 'sanding',
      workerIds: ['wrk_ramesh', 'wrk_mahesh'],
      sqft: 12200,
      ratePerSqft: 2.5,
      totalAmount: mulMoney(12200, 2.5),
      status: 'completed',
      completionDate: shiftDateISO(today, -3),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
    {
      id: 'wk_7',
      companyId: COMPANY_ID,
      siteId: siteSia,
      tower: 'Block B',
      floor: '2nd Floor',
      flatNumber: 'B-202',
      category: 'first_coat_paint',
      workerIds: ['wrk_kiran', 'wrk_vikram'],
      sqft: 16800,
      ratePerSqft: 4.25,
      totalAmount: mulMoney(16800, 4.25),
      status: 'completed',
      completionDate: shiftDateISO(today, -1),
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
    {
      id: 'wk_8',
      companyId: COMPANY_ID,
      siteId: siteSia,
      tower: 'Block C',
      floor: '1st Floor',
      flatNumber: 'C-103',
      category: 'touch_up',
      workerIds: ['wrk_kiran'],
      sqft: 4500,
      ratePerSqft: 2.0,
      totalAmount: mulMoney(4500, 2.0),
      status: 'pending',
      remarks: 'Scheduled after carpenter handover.',
      createdAt,
      updatedAt: createdAt,
      createdBy: sup2Id,
    },
  ];

  const b1Calc = computeClientBillTotals({
    sqft: 24000,
    rate: 18.5,
    holdPercentage: 5,
    advanceReceived: 50000,
    paymentReceived: 371800,
    previousOutstanding: 0,
    dueDate: shiftDateISO(today, -20),
    todayIST: today,
  });

  const b2Calc = computeClientBillTotals({
    sqft: 18500,
    rate: 18.5,
    holdPercentage: 5,
    advanceReceived: 40000,
    paymentReceived: 120000,
    previousOutstanding: 0,
    dueDate: shiftDateISO(today, 10),
    todayIST: today,
  });

  const b3Calc = computeClientBillTotals({
    sqft: 16800,
    rate: 17.0,
    holdPercentage: 5,
    advanceReceived: 30000,
    paymentReceived: 95000,
    previousOutstanding: 18500,
    dueDate: shiftDateISO(today, -3),
    todayIST: today,
  });

  const bills: ERPDatabase['bills'] = [
    {
      id: 'bill_1',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      clientName: 'PMR Infra Developers Pvt. Ltd.',
      billNumber: 'SDHP/2026-27/RA-01',
      billDate: shiftDateISO(today, -35),
      dueDate: shiftDateISO(today, -20),
      workDescription: 'Tower A Floors 1–3 complete putty, primer & 2-coat painting (RA Bill 01)',
      sqft: 24000,
      rate: 18.5,
      ...b1Calc,
      holdPercentage: 5,
      advanceReceived: 50000,
      paymentReceived: 371800,
      previousOutstanding: 0,
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'bill_2',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      clientName: 'PMR Infra Developers Pvt. Ltd.',
      billNumber: 'SDHP/2026-27/RA-02',
      billDate: shiftDateISO(today, -5),
      dueDate: shiftDateISO(today, 10),
      workDescription: 'Tower A Floors 4–5 putty, primer & first-coat royal emulsion (RA Bill 02)',
      sqft: 18500,
      rate: 18.5,
      ...b2Calc,
      holdPercentage: 5,
      advanceReceived: 40000,
      paymentReceived: 120000,
      previousOutstanding: 0,
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'bill_3',
      companyId: COMPANY_ID,
      siteId: siteSia,
      clientName: 'India Sia Builders LLP',
      billNumber: 'SDHP/2026-27/SIA-01',
      billDate: shiftDateISO(today, -18),
      dueDate: shiftDateISO(today, -3),
      workDescription: 'Block B Floors 1–2 sanding, primer & first-coat interior painting',
      sqft: 16800,
      rate: 17.0,
      ...b3Calc,
      holdPercentage: 5,
      advanceReceived: 30000,
      paymentReceived: 95000,
      previousOutstanding: 18500,
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  const clientPayments: ERPDatabase['clientPayments'] = [
    {
      id: 'cp_1',
      companyId: COMPANY_ID,
      billId: 'bill_1',
      siteId: sitePmr,
      amount: 371800,
      date: shiftDateISO(today, -22),
      paymentMode: 'bank_transfer',
      reference: 'RTGS-PMR-9012',
      remarks: 'RA-01 final settlement after 5% retention hold',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'cp_2',
      companyId: COMPANY_ID,
      billId: 'bill_2',
      siteId: sitePmr,
      amount: 120000,
      date: shiftDateISO(today, -2),
      paymentMode: 'bank_transfer',
      reference: 'NEFT-PMR-4451',
      remarks: 'Part payment against RA-02',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
    {
      id: 'cp_3',
      companyId: COMPANY_ID,
      billId: 'bill_3',
      siteId: siteSia,
      amount: 95000,
      date: shiftDateISO(today, -7),
      paymentMode: 'bank_transfer',
      reference: 'NEFT-SIA-2201',
      remarks: 'First tranche payment',
      createdAt,
      updatedAt: createdAt,
      createdBy: ownerId,
    },
  ];

  const users: UserAccount[] = [
    {
      id: ownerId,
      companyId: COMPANY_ID,
      name: 'Sai Durga Owner',
      email: 'owner@saidurgapainting.in',
      phone: '9848011223',
      role: 'owner',
      assignedSiteIds: [],
      active: true,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: sup1Id,
      companyId: COMPANY_ID,
      name: 'Venkat Rao',
      email: 'venkat.pmr@saidurgapainting.in',
      phone: '9848210455',
      role: 'supervisor',
      assignedSiteIds: [sitePmr],
      active: true,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: sup2Id,
      companyId: COMPANY_ID,
      name: 'Srinivas Reddy',
      email: 'srinivas.sia@saidurgapainting.in',
      phone: '9701458220',
      role: 'supervisor',
      assignedSiteIds: [siteSia],
      active: true,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: accId,
      companyId: COMPANY_ID,
      name: 'Lakshmi Devi',
      email: 'accounts@saidurgapainting.in',
      phone: '9849055612',
      role: 'accountant',
      assignedSiteIds: [],
      active: true,
      createdAt,
      updatedAt: createdAt,
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'aud_init_1',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      actorId: ownerId,
      actorName: 'Sai Durga Owner',
      actorRole: 'owner',
      action: 'BILL_PAYMENT_RECORDED',
      entityType: 'client_payment',
      entityId: 'cp_2',
      summary: 'Recorded ₹1,20,000 NEFT payment from PMR Infra against SDHP/2026-27/RA-02',
      newValue: { amount: 120000, reference: 'NEFT-PMR-4451' },
      source: 'ui',
      createdAt: shiftDateISO(today, -2) + 'T11:30:00.000Z',
    },
    {
      id: 'aud_init_2',
      companyId: COMPANY_ID,
      siteId: siteSia,
      actorId: ownerId,
      actorName: 'Sai Durga Owner',
      actorRole: 'owner',
      action: 'WORKER_TRANSFERRED',
      entityType: 'worker',
      entityId: 'wrk_mahesh',
      summary: 'Transferred Mahesh Reddy from PMR AGRATHA to INDIA SIA PROSPERA (wage ₹700 → ₹750)',
      oldValue: { siteId: sitePmr, dailyWage: 700 },
      newValue: { siteId: siteSia, dailyWage: 750 },
      source: 'ui',
      createdAt: shiftDateISO(today, -5) + 'T09:15:00.000Z',
    },
    {
      id: 'aud_init_3',
      companyId: COMPANY_ID,
      siteId: sitePmr,
      actorId: ownerId,
      actorName: 'Sai Durga Owner',
      actorRole: 'owner',
      action: 'ADVANCE_RECORDED',
      entityType: 'worker_transaction',
      entityId: 'tx_1',
      summary: 'Recorded ₹2,500 PhonePe advance for Raju Yadav (RCP-2026-001)',
      newValue: { workerId: 'wrk_raju', amount: 2500, mode: 'phonepe' },
      source: 'jarvis_ai',
      createdAt: shiftDateISO(today, -3) + 'T14:20:00.000Z',
    },
  ];

  const aiCommandLogs: ERPDatabase['aiCommandLogs'] = [
    {
      id: 'ai_init_1',
      companyId: COMPANY_ID,
      actorId: ownerId,
      actorName: 'Sai Durga Owner',
      transcript: 'Raju ko 2500 rupaye PhonePe advance diya',
      intent: 'propose_record_advance',
      responseHindi: '₹2,500 advance Raju Yadav ke khate mein successfully save ho gaya (Receipt RCP-2026-001).',
      responseEnglish: 'Saved ₹2,500 PhonePe advance for Raju Yadav (Receipt RCP-2026-001).',
      requiresConfirmation: true,
      status: 'confirmed',
      createdAt: shiftDateISO(today, -3) + 'T14:19:40.000Z',
      resolvedAt: shiftDateISO(today, -3) + 'T14:20:00.000Z',
    },
  ];

  return {
    schemaVersion: 1,
    security: {
      ownerClaimed: false,
    },
    company: {
      id: COMPANY_ID,
      name: 'Sai Durga Home Painting',
      tagline: 'Your Business. Your Workers. Your Accounts. One Intelligent Assistant.',
      ownerName: 'Sai Durga Management',
      phone: '+91 98480 11223',
      email: 'office@saidurgapainting.in',
      address: 'Plot 42, Madhapur Main Road, HITEC City',
      city: 'Hyderabad',
      state: 'Telangana',
      gstin: '36AABCS4821K1Z5',
      currency: 'INR',
      currencySymbol: '₹',
      timezone: 'Asia/Kolkata',
      defaultLanguage: 'en',
      logoUrl: '/src/assets/images/company_emblem_1796403104747.jpg',
      reminderConfig: {
        missingAttendanceHour: 11,
        salaryClosingDay: 1,
        billDueAlertDays: 5,
        highAdvanceThreshold: 4000,
        enableVoiceReplies: true,
      },
      updatedAt: createdAt,
    },
    users,
    sites,
    workers: seedDemoData ? workers : [],
    workerAssignments: seedDemoData ? workerAssignments : [],
    attendance: seedDemoData ? attendance : [],
    workerTransactions: seedDemoData ? workerTransactions : [],
    expenses: seedDemoData ? expenses : [],
    workEntries: seedDemoData ? workEntries : [],
    bills: seedDemoData ? bills : [],
    clientPayments: seedDemoData ? clientPayments : [],
    monthlyClosings: [],
    auditLogs: seedDemoData ? auditLogs : [],
    aiCommandLogs: seedDemoData ? aiCommandLogs : [],
  };
}

class ERPStore {
  private db: ERPDatabase;
  private pendingConfirmations = new Map<string, PendingConfirmation>();
  private persistToDisk: boolean;
  private dbFile: string;

  constructor(options?: {
    persistToDisk?: boolean;
    dbFile?: string;
    todayOverride?: string;
    seedDemoData?: boolean;
  }) {
    this.persistToDisk = options?.persistToDisk ?? true;
    this.dbFile = options?.dbFile ?? DB_PATH;
    this.db = this.load(options?.todayOverride, options?.seedDemoData ?? false);
  }

  private load(todayOverride?: string, seedDemoData = false): ERPDatabase {
    if (this.persistToDisk) {
      try {
        if (fs.existsSync(this.dbFile)) {
          const raw = fs.readFileSync(this.dbFile, 'utf8');
          const parsed = JSON.parse(raw) as ERPDatabase;
          if (parsed && parsed.company && Array.isArray(parsed.sites)) {
            return parsed;
          }
        }
      } catch (err) {
        console.error('[ERPStore] Failed reading persisted store, recreating seed:', err);
      }
    }
    const seed = createInitialSeedDatabase(todayOverride, seedDemoData);
    if (this.persistToDisk) {
      this.save(seed);
    }
    return seed;
  }

  private save(data: ERPDatabase): void {
    if (!this.persistToDisk) return;
    const dir = path.dirname(this.dbFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.dbFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.dbFile);
  }

  public get(): ERPDatabase {
    return this.db;
  }

  public mutate<T>(fn: (db: ERPDatabase) => T): T {
    // Transactional rollback safety: clone before mutating so thrown errors leave store untouched
    const snapshot = structuredClone(this.db);
    try {
      const result = fn(this.db);
      this.save(this.db);
      return result;
    } catch (err) {
      this.db = snapshot;
      throw err;
    }
  }

  public replaceAll(nextDb: ERPDatabase): void {
    this.db = nextDb;
    this.save(this.db);
  }

  public appendAudit(
    db: ERPDatabase,
    entry: {
      siteId?: string;
      actorId: string;
      actorName: string;
      actorRole: UserRole;
      action: string;
      entityType: string;
      entityId: string;
      summary: string;
      oldValue?: unknown;
      newValue?: unknown;
      source?: AuditLog['source'];
    }
  ): AuditLog {
    const log: AuditLog = {
      id: newId('aud'),
      companyId: COMPANY_ID,
      siteId: entry.siteId,
      actorId: entry.actorId,
      actorName: entry.actorName,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      oldValue: entry.oldValue,
      newValue: entry.newValue,
      source: entry.source ?? 'ui',
      createdAt: nowISO(),
    };
    db.auditLogs.unshift(log);
    if (db.auditLogs.length > 2000) {
      db.auditLogs.length = 2000;
    }
    return log;
  }

  public savePendingConfirmation(conf: PendingConfirmation): void {
    // Prune expired
    const now = Date.now();
    for (const [k, v] of this.pendingConfirmations.entries()) {
      if (new Date(v.expiresAt).getTime() < now && v.status === 'pending') {
        this.pendingConfirmations.delete(k);
      }
    }
    this.pendingConfirmations.set(conf.id, conf);
  }

  public getPendingConfirmation(id: string): PendingConfirmation | undefined {
    return this.pendingConfirmations.get(id);
  }

  public nextWorkerCode(db: ERPDatabase): string {
    let maxNum = 0;
    for (const w of db.workers) {
      const m = /^SDW-(\d+)$/.exec(w.workerCode);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return `SDW-${String(maxNum + 1).padStart(3, '0')}`;
  }

  public nextReceiptNo(db: ERPDatabase): string {
    const year = getTodayIST().slice(0, 4);
    let maxNum = 0;
    for (const t of db.workerTransactions) {
      const m = /^RCP-\d{4}-(\d+)$/.exec(t.receiptNo);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return `RCP-${year}-${String(maxNum + 1).padStart(3, '0')}`;
  }
}

export function createERPStore(options?: {
  persistToDisk?: boolean;
  dbFile?: string;
  todayOverride?: string;
  seedDemoData?: boolean;
}): ERPStore {
  return new ERPStore(options);
}

export const erpStore = createERPStore();
