/**
 * work-calc-kr 계산 로직 단위 테스트
 * 실행: npm test  (= node --test tests/)
 *
 * 기대값은 파이썬 Decimal(정밀 계산)로 독립 검산한 값이다.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  PENSION_LIMITS,
  pensionRate,
  calcPension,
  HALF_DAY_RULES,
  parseTime,
  formatClock,
  calcHalfDay,
  serviceDaysBetween,
  threeMonthWindowDays,
  calcSeverance,
  SEVERANCE_RULES,
} from "../assets/calc.js";

/* ================================================================== */
/* 1. 연금저축 · IRP 세액공제                                          */
/* ================================================================== */

test("연금저축: 총급여 5,500만원 경계값에서 공제율이 갈린다", () => {
  // 5,500만원 이하 → 16.5% (15% + 지방소득세 1.5%)
  assert.equal(pensionRate(55_000_000), 0.165);
  assert.equal(pensionRate(54_999_999), 0.165);
  assert.equal(pensionRate(0), 0.165);
  // 5,500만원 초과 → 13.2% (12% + 지방소득세 1.2%)
  assert.equal(pensionRate(55_000_001), 0.132);
  assert.equal(pensionRate(120_000_000), 0.132);
  assert.ok(Math.abs(pensionRate(55_000_000) - 0.165) < 1e-12);
  assert.ok(Math.abs(pensionRate(55_000_001) - 0.132) < 1e-12);
});

test("연금저축: 5,500만원 이하 · 연금저축 600만 + IRP 300만 = 최대 공제", () => {
  const r = calcPension({ totalSalary: 50_000_000, savings: 6_000_000, irp: 3_000_000 });
  assert.equal(r.savingsEligible, 6_000_000);
  assert.equal(r.irpEligible, 3_000_000);
  assert.equal(r.eligibleTotal, 9_000_000);
  // 900만 × 16.5% = 1,485,000 (국세 1,350,000 + 지방소득세 135,000)
  assert.equal(r.creditTotal, 1_485_000);
  assert.equal(r.nationalTax, 1_350_000);
  assert.equal(r.localTax, 135_000);
  assert.equal(r.totalCapLeft, 0);
  assert.equal(r.savingsCapLeft, 0);
  assert.equal(r.isCapped, true);
  assert.equal(r.salaryBand, "5,500만원 이하");
});

test("연금저축: 5,500만원 초과 · 13.2% 공제율", () => {
  const r = calcPension({ totalSalary: 60_000_000, savings: 6_000_000, irp: 3_000_000 });
  assert.equal(r.rate, 0.132);
  assert.equal(r.creditTotal, 1_188_000);
  assert.equal(r.nationalTax, 1_080_000);
  assert.equal(r.localTax, 108_000);
  assert.equal(r.salaryBand, "5,500만원 초과");
});

test("연금저축: 연금저축 600만원 한도 초과분은 공제되지 않고 이월도 없다", () => {
  const r = calcPension({ totalSalary: 50_000_000, savings: 7_000_000, irp: 0 });
  assert.equal(r.savingsEligible, 6_000_000);
  assert.equal(r.savingsExcess, 1_000_000);
  assert.equal(r.eligibleTotal, 6_000_000);
  assert.equal(r.creditTotal, 990_000); // 600만 × 16.5%
  assert.equal(r.totalCapLeft, 3_000_000);
  assert.equal(r.savingsCapLeft, 0);
});

test("연금저축: 연금저축이 600만 미만이면 IRP로 900만까지 채울 수 있다", () => {
  const r = calcPension({ totalSalary: 50_000_000, savings: 2_000_000, irp: 10_000_000 });
  assert.equal(r.savingsEligible, 2_000_000);
  assert.equal(r.irpEligible, 7_000_000); // 900만 - 200만
  assert.equal(r.eligibleTotal, 9_000_000);
  assert.equal(r.irpExcess, 3_000_000);
  assert.equal(r.creditTotal, 1_485_000);
});

test("연금저축: IRP만 납입해도 합산 900만원 한도까지 인정", () => {
  const r = calcPension({ totalSalary: 60_000_000, savings: 0, irp: 9_000_000 });
  assert.equal(r.savingsEligible, 0);
  assert.equal(r.irpEligible, 9_000_000);
  assert.equal(r.creditTotal, 1_188_000); // 900만 × 13.2%
  assert.equal(r.totalCapLeft, 0);
});

test("연금저축: 합산 900만원 초과 납입은 전액 한도 밖", () => {
  const r = calcPension({ totalSalary: 50_000_000, savings: 6_000_000, irp: 5_000_000 });
  assert.equal(r.eligibleTotal, 9_000_000);
  assert.equal(r.irpExcess, 2_000_000);
  assert.equal(r.creditTotal, 1_485_000);
});

test("연금저축: 납입이 없으면 공제액 0원 · 한도 그대로", () => {
  const r = calcPension({ totalSalary: 40_000_000, savings: 0, irp: 0 });
  assert.equal(r.eligibleTotal, 0);
  assert.equal(r.creditTotal, 0);
  assert.equal(r.totalCapLeft, PENSION_LIMITS.totalCap);
  assert.equal(r.savingsCapLeft, PENSION_LIMITS.savingsCap);
  assert.equal(r.isCapped, false);
});

test("연금저축: 원 미만 절사 · 국세+지방소득세 합이 총 공제액과 일치", () => {
  const r = calcPension({ totalSalary: 50_000_000, savings: 3_333_333, irp: 0 });
  // 3,333,333 × 16.5% = 549,999.945 → 549,999
  assert.equal(r.creditTotal, 549_999);
  assert.equal(r.nationalTax, 499_999); // 3,333,333 × 15% = 499,999.95
  assert.equal(r.localTax, 50_000);
  assert.equal(r.nationalTax + r.localTax, r.creditTotal);
});

test("연금저축: 숫자 문자열·콤마 입력도 처리한다", () => {
  const r = calcPension({ totalSalary: "55,000,000", savings: "6,000,000", irp: "3,000,000" });
  assert.equal(r.totalSalary, 55_000_000);
  assert.equal(r.rate, 0.165);
  assert.equal(r.eligibleTotal, 9_000_000);
});

test("연금저축: 음수·문자 입력은 거부한다", () => {
  assert.throws(() => calcPension({ totalSalary: -1, savings: 0, irp: 0 }), /총급여/);
  assert.throws(() => calcPension({ totalSalary: 50_000_000, savings: -10, irp: 0 }), /연금저축/);
  assert.throws(() => calcPension({ totalSalary: "abc", savings: 0, irp: 0 }), /총급여/);
});

/* ================================================================== */
/* 2. 4시간 반차 퇴근시간                                              */
/* ================================================================== */

test("반차: 09:00 출근 → 개정 13:00 / 기존 13:30", () => {
  const r = calcHalfDay("09:00");
  assert.equal(r.amended.label, "13:00");
  assert.equal(r.amended.dayOffset, 0);
  assert.equal(r.existing.label, "13:30");
  assert.equal(r.savedMinutes, 30);
  assert.equal(r.crossesMidnight, false);
  assert.equal(r.workMinutes, HALF_DAY_RULES.workMinutes);
  assert.equal(r.breakMinutes, HALF_DAY_RULES.breakMinutes);
});

test("반차: 13:00 출근 → 개정 17:00 / 기존 17:30", () => {
  const r = calcHalfDay("13:00");
  assert.equal(r.amended.label, "17:00");
  assert.equal(r.existing.label, "17:30");
});

test("반차: 09:10 출근 → 개정 13:10 / 기존 13:40", () => {
  const r = calcHalfDay("09:10");
  assert.equal(r.amended.label, "13:10");
  assert.equal(r.existing.label, "13:40");
});

test("반차: 22:00 출근은 다음날로 넘어간다", () => {
  const r = calcHalfDay("22:00");
  assert.equal(r.amended.label, "02:00");
  assert.equal(r.amended.dayOffset, 1);
  assert.equal(r.amended.text, "다음날 02:00");
  assert.equal(r.existing.label, "02:30");
  assert.equal(r.existing.dayOffset, 1);
  assert.equal(r.crossesMidnight, true);
});

test("반차: 23:50 출근 → 개정 03:50 / 기존 04:20 (다음날)", () => {
  const r = calcHalfDay("23:50");
  assert.equal(r.amended.label, "03:50");
  assert.equal(r.existing.label, "04:20");
  assert.equal(r.existing.dayOffset, 1);
  assert.equal(r.crossesMidnight, true);
});

test("반차: 한 자리 시각(9:00)도 허용, 잘못된 시각은 거부", () => {
  assert.equal(parseTime("9:00"), 540);
  assert.equal(calcHalfDay("9:00").amended.label, "13:00");
  assert.throws(() => parseTime("25:00"), /올바르지/);
  assert.throws(() => parseTime("09:60"), /올바르지/);
  assert.throws(() => parseTime("9시"), /HH:MM/);
  assert.throws(() => parseTime(""), /HH:MM/);
});

test("반차: 휴게시간을 0분으로 두면 두 시각이 같다 (개정 적용 시 차이 없음 확인용)", () => {
  const r = calcHalfDay("09:00", { breakMinutes: 0 });
  assert.equal(r.amended.label, "13:00");
  assert.equal(r.existing.label, "13:00");
  assert.equal(r.savedMinutes, 0);
});

test("반차: 자정 표기는 00:00으로 정규화된다", () => {
  const f = formatClock(1440);
  assert.equal(f.label, "00:00");
  assert.equal(f.dayOffset, 1);
  assert.equal(f.text, "다음날 00:00");
});

/* ================================================================== */
/* 3. 퇴직금 간이 계산                                                 */
/* ================================================================== */

test("퇴직금: 2023-01-01 입사 ~ 2026-12-31 퇴사 · 월 300만원", () => {
  const r = calcSeverance({
    startDate: "2023-01-01",
    endDate: "2026-12-31",
    monthlySalary: 3_000_000,
  });
  assert.equal(r.mode, "dates");
  assert.equal(r.serviceDays, 1461); // 윤년 2024 포함 4년
  assert.equal(r.windowDays, 92); // 10/1 ~ 12/31
  assert.equal(r.threeMonthWage, 9_000_000);
  assert.ok(Math.abs(r.dailyAverage - 97_826.08695652174) < 1e-6);
  assert.equal(r.eligible, true);
  // 9,000,000 ÷ 92 × 30 × 1461 ÷ 365 = 11,747,170.93…
  assert.equal(r.severance, 11_747_170);
});

test("퇴직금: 1년 미만 근속이면 0원 · 미지급 안내", () => {
  const r = calcSeverance({
    startDate: "2026-03-01",
    endDate: "2026-11-30",
    monthlySalary: 3_000_000,
  });
  assert.equal(r.serviceDays, 275);
  assert.equal(r.eligible, false);
  assert.equal(r.severance, 0);
  assert.equal(r.shortfallDays, 90);
});

test("퇴직금: 정확히 1년(365일)이면 지급 대상", () => {
  const r = calcSeverance({
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    monthlySalary: 3_000_000,
  });
  assert.equal(r.serviceDays, 365);
  assert.equal(r.eligible, true);
  assert.ok(r.severance > 0);
  assert.equal(r.windowDays, 92);
});

test("퇴직금: 연간 상여금·연차수당을 3개월분으로 환산해 포함", () => {
  const r = calcSeverance({
    startDate: "2020-03-01",
    endDate: "2026-11-30",
    monthlySalary: 4_000_000,
    annualBonus: 6_000_000,
    annualLeavePay: 1_200_000,
  });
  assert.equal(r.serviceDays, 2466);
  assert.equal(r.windowDays, 92);
  // 400만×3 + (600만/12)×3 + (120만/12)×3 = 12,000,000 + 1,500,000 + 300,000
  assert.equal(r.threeMonthWage, 13_800_000);
  assert.equal(r.dailyAverage, 150_000);
  // 150,000 × 30 × 2466 ÷ 365 = 30,402,739.72…
  assert.equal(r.severance, 30_402_739);
});

test("퇴직금: 3개월 창의 달력일수는 말일에 따라 90~92일로 달라진다", () => {
  assert.equal(threeMonthWindowDays("2026-03-31"), 90); // 1/1 ~ 3/31
  assert.equal(threeMonthWindowDays("2026-02-28"), 92); // 2025-11-29 ~ 2026-02-28
  assert.equal(threeMonthWindowDays("2026-12-31"), 92); // 10/1 ~ 12/31
  assert.equal(threeMonthWindowDays("2026-11-30"), 92); // 8/31 ~ 11/30
});

test("퇴직금: 근속일수를 직접 넣으면 3개월을 91일로 본다", () => {
  const r = calcSeverance({ serviceDays: 1095, monthlySalary: 3_000_000 });
  assert.equal(r.mode, "days");
  assert.equal(r.serviceDays, 1095);
  assert.equal(r.windowDays, SEVERANCE_RULES.defaultWindowDays);
  assert.equal(r.threeMonthWage, 9_000_000);
  // 9,000,000 ÷ 91 × 30 × 1095 ÷ 365 = 8,901,098.9…
  assert.equal(r.severance, 8_901_098);
  assert.equal(r.eligible, true);
});

test("퇴직금: 재직일수 계산은 입사일·퇴사일 모두 포함한다", () => {
  assert.equal(serviceDaysBetween("2026-01-01", "2026-01-01"), 1);
  assert.equal(serviceDaysBetween("2026-01-01", "2026-01-31"), 31);
  assert.equal(serviceDaysBetween("2024-01-01", "2024-12-31"), 366); // 윤년
  assert.equal(serviceDaysBetween("2025-01-01", "2025-12-31"), 365);
});

test("퇴직금: 잘못된 날짜·역순 날짜·음수 입력은 거부한다", () => {
  assert.throws(() => serviceDaysBetween("2026-12-31", "2026-01-01"), /퇴사일/);
  assert.throws(() => serviceDaysBetween("2026-02-30", "2026-03-01"), /올바른 날짜/);
  assert.throws(() => calcSeverance({ startDate: "2026/01/01", endDate: "2026-12-31", monthlySalary: 1 }), /YYYY-MM-DD/);
  assert.throws(() => calcSeverance({ serviceDays: -5, monthlySalary: 3_000_000 }), /근속일수/);
  assert.throws(() => calcSeverance({ monthlySalary: 3_000_000 }), /입사일/);
  assert.throws(() => calcSeverance({ serviceDays: 400, monthlySalary: -1 }), /월 평균/);
});

test("퇴직금: 월급여 0원이면 퇴직금도 0원", () => {
  const r = calcSeverance({ serviceDays: 730, monthlySalary: 0 });
  assert.equal(r.eligible, true);
  assert.equal(r.dailyAverage, 0);
  assert.equal(r.severance, 0);
});
