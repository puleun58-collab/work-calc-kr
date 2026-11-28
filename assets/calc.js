/**
 * work-calc-kr — 계산 로직 (브라우저 + Node 테스트 공용)
 *
 * 빌드 도구 없이 GitHub Pages에서 바로 동작하도록, 이 파일은 순수 함수만 담는다.
 * DOM을 건드리지 않으므로 Node에서 그대로 import 해 단위 테스트할 수 있다.
 */

/* ------------------------------------------------------------------ */
/* 공통 유틸                                                            */
/* ------------------------------------------------------------------ */

/** "1,234,000원" 같은 문자열도 숫자로 받아들인다. */
function toNum(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string") {
    const cleaned = value.replace(/[,\s원₩]/g, "");
    if (cleaned === "") return NaN;
    return Number(cleaned);
  }
  return NaN;
}

function requireAmount(value, label) {
  const n = toNum(value);
  if (!Number.isFinite(n)) throw new Error(`${label}을(를) 숫자로 입력해 주세요.`);
  if (n < 0) throw new Error(`${label}은(는) 0원 이상이어야 합니다.`);
  return n;
}

/** 원 미만 절사 (부동소수 오차를 피하려고 정수 나눗셈으로 계산) */
function floorWon(value) {
  return Math.floor(value + 1e-7);
}

/* ------------------------------------------------------------------ */
/* 1. 연금저축 · IRP 세액공제                                           */
/* ------------------------------------------------------------------ */

export const PENSION_LIMITS = Object.freeze({
  /** 연금저축(연금보험·펀드) 단독 세액공제 한도 */
  savingsCap: 6_000_000,
  /** 연금저축 + IRP(퇴직연금) 합산 세액공제 한도 */
  totalCap: 9_000_000,
  /** 공제율이 갈리는 총급여 기준 */
  salaryThreshold: 55_000_000,
  /** 총급여 5,500만원 이하: 15% + 지방소득세 1.5% = 16.5% */
  bpBasic: 165,
  /** 총급여 5,500만원 초과: 12% + 지방소득세 1.2% = 13.2% */
  bpHigh: 132,
});

/**
 * 총급여에 따른 세액공제율(지방소득세 포함).
 * @param {number|string} totalSalary 총급여 (원)
 * @returns {number} 0.165 또는 0.132
 */
export function pensionRate(totalSalary) {
  const salary = requireAmount(totalSalary, "총급여");
  return salary <= PENSION_LIMITS.salaryThreshold
    ? PENSION_LIMITS.bpBasic / 1000
    : PENSION_LIMITS.bpHigh / 1000;
}

/**
 * 연금저축·IRP 세액공제 계산.
 *
 * 한도 규칙
 *  - 연금저축 납입액 중 600만원까지 인정
 *  - IRP 납입액은 (900만원 − 연금저축 인정액)까지 인정
 *    → 연금저축 600만 + IRP 300만 = 900만, IRP만 넣으면 900만까지 인정
 *
 * @param {{totalSalary: number|string, savings?: number|string, irp?: number|string}} input
 */
export function calcPension({ totalSalary, savings = 0, irp = 0 }) {
  const salary = requireAmount(totalSalary, "총급여");
  const savingsPaid = requireAmount(savings, "연금저축 납입액");
  const irpPaid = requireAmount(irp, "IRP 납입액");

  const isBasicBand = salary <= PENSION_LIMITS.salaryThreshold;
  const bpTotal = isBasicBand ? PENSION_LIMITS.bpBasic : PENSION_LIMITS.bpHigh;
  const bpNational = isBasicBand ? 150 : 120; // 지방소득세 10%는 국세분에 붙는다

  const savingsEligible = Math.min(savingsPaid, PENSION_LIMITS.savingsCap);
  const irpRoom = Math.max(0, PENSION_LIMITS.totalCap - savingsEligible);
  const irpEligible = Math.min(irpPaid, irpRoom);
  const eligibleTotal = savingsEligible + irpEligible;

  const creditTotal = Math.floor((eligibleTotal * bpTotal) / 1000);
  const nationalTax = Math.floor((eligibleTotal * bpNational) / 1000);
  const localTax = creditTotal - nationalTax;

  return {
    totalSalary: salary,
    rate: bpTotal / 1000,
    salaryBand: isBasicBand ? "5,500만원 이하" : "5,500만원 초과",
    savingsPaid,
    irpPaid,
    savingsEligible,
    irpEligible,
    eligibleTotal,
    creditTotal,
    nationalTax,
    localTax,
    /** 합산 900만원 중 아직 쓰지 않은 한도 */
    totalCapLeft: PENSION_LIMITS.totalCap - eligibleTotal,
    /** 연금저축 600만원 중 아직 쓰지 않은 한도 */
    savingsCapLeft: PENSION_LIMITS.savingsCap - savingsEligible,
    irpCapLeft: PENSION_LIMITS.totalCap - eligibleTotal,
    /** 한도를 넘겨 공제받지 못한 금액 */
    savingsExcess: Math.max(0, savingsPaid - savingsEligible),
    irpExcess: Math.max(0, irpPaid - irpEligible),
    isCapped: eligibleTotal >= PENSION_LIMITS.totalCap,
  };
}

/* ------------------------------------------------------------------ */
/* 2. 4시간 반차 퇴근시간 (2026.12.10 시행 근로기준법 반영)              */
/* ------------------------------------------------------------------ */

export const HALF_DAY_RULES = Object.freeze({
  /** 반차 = 4시간 근무 */
  workMinutes: 240,
  /** 근로기준법상 4시간 근무 시 휴게 30분 이상 */
  breakMinutes: 30,
  effectiveDate: "2026-12-10",
  minutesPerDay: 1440,
});

/** "09:00" → 540 (자정 기준 분) */
export function parseTime(value) {
  if (typeof value !== "string") {
    throw new Error("출근 시각을 HH:MM 형식으로 입력해 주세요.");
  }
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) throw new Error("출근 시각을 HH:MM 형식으로 입력해 주세요.");
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    throw new Error("출근 시각이 올바르지 않습니다. (00:00 ~ 23:59)");
  }
  return hours * 60 + minutes;
}

/** 540 → { label: "09:00", dayOffset: 0 } */
export function formatClock(totalMinutes) {
  const dayOffset = Math.floor(totalMinutes / HALF_DAY_RULES.minutesPerDay);
  const normalized =
    ((totalMinutes % HALF_DAY_RULES.minutesPerDay) + HALF_DAY_RULES.minutesPerDay) %
    HALF_DAY_RULES.minutesPerDay;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return {
    minutes: normalized,
    totalMinutes,
    label: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    dayOffset,
    text:
      (dayOffset > 0 ? `다음날 ` : "") +
      `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
  };
}

/**
 * 반차(4시간) 퇴근 시각 비교.
 *  - 개정 적용(휴게시간 미사용 선택): 출근 + 4시간
 *  - 기존(30분 휴게 포함): 출근 + 4시간 30분
 *
 * @param {string} startTime "09:00"
 * @param {{workMinutes?: number, breakMinutes?: number}} [options]
 */
export function calcHalfDay(startTime, options = {}) {
  const workMinutes = options.workMinutes ?? HALF_DAY_RULES.workMinutes;
  const breakMinutes = options.breakMinutes ?? HALF_DAY_RULES.breakMinutes;
  if (workMinutes < 0) throw new Error("근무시간은 0분 이상이어야 합니다.");
  if (breakMinutes < 0) throw new Error("휴게시간은 0분 이상이어야 합니다.");

  const startMinutes = parseTime(startTime);

  const amended = formatClock(startMinutes + workMinutes);
  const existing = formatClock(startMinutes + workMinutes + breakMinutes);
  const savedMinutes =
    startMinutes + workMinutes + breakMinutes - (startMinutes + workMinutes);

  return {
    start: formatClock(startMinutes),
    workMinutes,
    breakMinutes,
    amended,
    existing,
    savedMinutes,
    crossesMidnight: amended.dayOffset > 0 || existing.dayOffset > 0,
  };
}

/* ------------------------------------------------------------------ */
/* 3. 퇴직금 간이 계산                                                  */
/* ------------------------------------------------------------------ */

export const SEVERANCE_RULES = Object.freeze({
  /** 계속근로 1년 미만이면 퇴직급여 지급 의무 없음 */
  minServiceDays: 365,
  /** 근속일수를 직접 입력할 때 쓰는 3개월 평균 일수(91일) */
  defaultWindowDays: 91,
  /** 1일 평균임금 × 30 × (재직일수 / 365) */
  payoutDays: 30,
  daysPerYear: 365,
});

const MS_PER_DAY = 86_400_000;

function parseDateParts(value, label) {
  const match = String(value ?? "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) throw new Error(`${label}을(를) YYYY-MM-DD 형식으로 입력해 주세요.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`${label}이(가) 올바른 날짜가 아닙니다.`);
  }
  return { year, month, day, time };
}

/** 같은 날짜 기준 months개월 전 (말일은 그 달 마지막 날로 보정) */
function shiftMonths(time, months) {
  const base = new Date(time);
  const day = base.getUTCDate();
  base.setUTCDate(1);
  base.setUTCMonth(base.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)
  ).getUTCDate();
  base.setUTCDate(Math.min(day, lastDay));
  return base.getTime();
}

/** 재직일수(입사일·퇴사일 모두 포함) */
export function serviceDaysBetween(startDate, endDate) {
  const start = parseDateParts(startDate, "입사일");
  const end = parseDateParts(endDate, "퇴사일");
  if (end.time < start.time) throw new Error("퇴사일은 입사일과 같거나 늦어야 합니다.");
  return Math.round((end.time - start.time) / MS_PER_DAY) + 1;
}

/** 퇴사일을 포함한 직전 3개월의 달력일수 (예: 12/31 퇴사 → 10/1~12/31 = 92일) */
export function threeMonthWindowDays(endDate) {
  const end = parseDateParts(endDate, "퇴사일");
  const windowStart = shiftMonths(end.time, -3) + MS_PER_DAY;
  return Math.round((end.time - windowStart) / MS_PER_DAY) + 1;
}

/**
 * 예상 세전 퇴직금.
 *
 *  3개월 임금총액 = 월급여×3 + (연간 상여금 ÷ 12)×3 + (연간 연차수당 ÷ 12)×3
 *  1일 평균임금   = 3개월 임금총액 ÷ 3개월 달력일수
 *  퇴직금         = 1일 평균임금 × 30 × (재직일수 ÷ 365)
 *
 * @param {{
 *   startDate?: string, endDate?: string, serviceDays?: number|string,
 *   monthlySalary: number|string, annualBonus?: number|string, annualLeavePay?: number|string
 * }} input
 */
export function calcSeverance({
  startDate,
  endDate,
  serviceDays,
  monthlySalary,
  annualBonus = 0,
  annualLeavePay = 0,
}) {
  const salary = requireAmount(monthlySalary, "월 평균 세전 급여");
  const bonus = requireAmount(annualBonus, "연간 상여금");
  const leavePay = requireAmount(annualLeavePay, "연간 연차수당");

  const useDates = Boolean(startDate) && Boolean(endDate);
  let days;
  let windowDays;
  let mode;

  if (useDates) {
    days = serviceDaysBetween(startDate, endDate);
    windowDays = threeMonthWindowDays(endDate);
    mode = "dates";
  } else if (serviceDays !== undefined && serviceDays !== null && serviceDays !== "") {
    const parsed = toNum(serviceDays);
    if (!Number.isFinite(parsed)) {
      throw new Error("근속일수를 숫자로 입력해 주세요.");
    }
    if (parsed < 0) throw new Error("근속일수는 0일 이상이어야 합니다.");
    days = Math.floor(parsed);
    windowDays = SEVERANCE_RULES.defaultWindowDays;
    mode = "days";
  } else {
    throw new Error("입사일·퇴사일 또는 근속일수를 입력해 주세요.");
  }

  const threeMonthWage =
    salary * 3 + (bonus / 12) * 3 + (leavePay / 12) * 3;
  const dailyAverage = windowDays > 0 ? threeMonthWage / windowDays : 0;
  const eligible = days >= SEVERANCE_RULES.minServiceDays;
  const rawSeverance = eligible
    ? dailyAverage * SEVERANCE_RULES.payoutDays * (days / SEVERANCE_RULES.daysPerYear)
    : 0;

  return {
    mode,
    serviceDays: days,
    serviceYears: days / SEVERANCE_RULES.daysPerYear,
    windowDays,
    monthlySalary: salary,
    annualBonus: bonus,
    annualLeavePay: leavePay,
    threeMonthWage: Math.floor(threeMonthWage),
    dailyAverage,
    eligible,
    severance: eligible ? floorWon(rawSeverance) : 0,
    /** 1년 미만일 때 안내용 */
    shortfallDays: eligible ? 0 : SEVERANCE_RULES.minServiceDays - days,
  };
}
