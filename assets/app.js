/**
 * work-calc-kr — 화면 로직
 * 계산은 assets/calc.js 의 순수 함수가 맡고, 여기서는 입력·표시만 다룬다.
 */
import {
  PENSION_LIMITS,
  calcPension,
  calcHalfDay,
  calcSeverance,
  HALF_DAY_RULES,
} from "./calc.js";

const WON = new Intl.NumberFormat("ko-KR");
const fmtWon = (n) => WON.format(Math.round(Number(n) || 0));
const won = (n) => `${fmtWon(n)}원`;

/** 큰 금액을 읽기 쉽게: 50000000 → "5,000만원" */
const manwon = (n) => {
  const v = Math.round(Number(n) || 0);
  if (v >= 100_000_000) {
    const eok = v / 100_000_000;
    return `${eok.toFixed(eok >= 10 ? 0 : 1).replace(/\.0$/, "")}억원`;
  }
  if (v >= 10_000) return `${WON.format(Math.round(v / 10_000))}만원`;
  return `${WON.format(v)}원`;
};

/** "9050000" → "9,050,000" */
const groupDigits = (raw) => {
  const digits = String(raw).replace(/[^\d]/g, "");
  if (!digits) return "";
  return String(Number(digits)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** 숫자만 남긴 값 (콤마 입력을 계산 함수에 넘길 때) */
const digitsOf = (el) => String(el.value).replace(/[^\d]/g, "");

/* ------------------------------------------------------------------ */
/* 탭                                                                  */
/* ------------------------------------------------------------------ */

const PANELS = ["pension", "halfday", "severance"];
const tabs = $$(".tab");

function activatePanel(name, { focus = false, updateHash = true } = {}) {
  if (!PANELS.includes(name)) name = "pension";
  tabs.forEach((tab) => {
    const isActive = tab.dataset.panel === name;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
    tab.tabIndex = isActive ? 0 : -1;
    if (isActive && focus) tab.focus();
  });
  PANELS.forEach((panel) => {
    const el = $(`#panel-${panel}`);
    if (!el) return;
    const isActive = panel === name;
    el.classList.toggle("is-active", isActive);
    el.hidden = !isActive;
  });
  if (updateHash && location.hash !== `#${name}`) {
    history.replaceState(null, "", `#${name}`);
  }
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => activatePanel(tab.dataset.panel));
  tab.addEventListener("keydown", (event) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    activatePanel(tabs[next].dataset.panel, { focus: true });
  });
});

window.addEventListener("hashchange", () => {
  activatePanel(location.hash.replace("#", "") || "pension", { updateHash: false });
});

/* ------------------------------------------------------------------ */
/* 공통 렌더 헬퍼                                                       */
/* ------------------------------------------------------------------ */

function errorHtml(message) {
  return `<div class="note note-warn"><strong>확인해 주세요.</strong> ${message}</div>`;
}

function rowsHtml(rows) {
  return `<dl class="rows">${rows
    .map(
      (r) =>
        `<div class="row${r.sum ? " row-sum" : ""}"><dt>${r.label}</dt><dd>${
          r.value
        }${r.sub ? ` <em>${r.sub}</em>` : ""}</dd></div>`
    )
    .join("")}</dl>`;
}

function escapeAttr(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function shareButtonHtml(text) {
  return `<div class="share-row"><button type="button" class="btn-share" data-share-text="${escapeAttr(
    text
  )}">결과 + 링크 복사하기</button></div>`;
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

document.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-share-text]");
  if (!btn) return;
  const ok = await copyText(btn.dataset.shareText || "");
  if (!ok) return;
  const prev = btn.textContent;
  btn.textContent = "복사됨 ✓ 카톡에 붙여넣기 하세요";
  btn.classList.add("is-copied");
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    btn.textContent = prev;
    btn.classList.remove("is-copied");
  }, 2000);
});

/* ------------------------------------------------------------------ */
/* 1. 연금저축 · IRP 세액공제                                           */
/* ------------------------------------------------------------------ */

const pensionForm = $("#form-pension");
const pensionOut = $("#result-pension");

function renderPension() {
  const salaryRaw = digitsOf($("#p-salary"));
  const savingsRaw = digitsOf($("#p-savings"));
  const irpRaw = digitsOf($("#p-irp"));

  if (!salaryRaw) {
    pensionOut.innerHTML = `
      <div class="result-head"><span class="result-label">예상 세액공제액</span></div>
      <strong class="amount amount-muted">—</strong>
      <p class="caption">총급여를 입력하면 예상 세액공제액이 바로 계산됩니다.</p>
      ${rowsHtml([
        { label: "연금저축 한도", value: won(PENSION_LIMITS.savingsCap) },
        { label: "연금저축 + IRP 합산 한도", value: won(PENSION_LIMITS.totalCap) },
      ])}`;
    return;
  }

  let r;
  try {
    r = calcPension({
      totalSalary: salaryRaw,
      savings: savingsRaw || 0,
      irp: irpRaw || 0,
    });
  } catch (error) {
    pensionOut.innerHTML = errorHtml(error.message);
    return;
  }

  const monthsLeft = 12 - new Date().getMonth(); // 12월이면 1
  const notes = [];

  if (r.savingsExcess > 0) {
    notes.push(
      `<div class="note note-warn"><strong>한도 초과 납입 ${won(
        r.savingsExcess
      )}</strong>은 세액공제 대상이 아닙니다. 연금저축은 연 600만원까지만 공제되며 초과분은 다음 해로 이월되지 않습니다.</div>`
    );
  }
  if (r.irpExcess > 0) {
    notes.push(
      `<div class="note note-warn"><strong>합산 한도 초과 납입 ${won(
        r.irpExcess
      )}</strong>은 세액공제 대상이 아닙니다. 연금저축·IRP 합산 연 900만원까지만 공제됩니다.</div>`
    );
  }
  if (r.totalCapLeft > 0) {
    notes.push(
      `<div class="note"><strong>남은 한도 ${won(
        r.totalCapLeft
      )}.</strong> ${
        monthsLeft > 0
          ? `올해 ${monthsLeft}개월 남았습니다. 12월 31일까지 납입하면 올해 세액공제에 반영됩니다.`
          : "이번 달(12월) 안에 납입해야 올해분으로 인정됩니다."
      }</div>`
    );
  } else {
    notes.push(
      `<div class="note note-ok"><strong>올해 한도를 모두 채웠습니다.</strong> 합산 900만원까지 세액공제 대상입니다.</div>`
    );
  }
  notes.push(
    `<p class="caption">공제액은 결정세액 한도 안에서만 돌려받습니다. 총급여는 연말정산 기준이며, 지방소득세(공제액의 10%)를 포함한 금액입니다.</p>`
  );

  pensionOut.innerHTML = `
    <div class="result-head">
      <span class="result-label">예상 세액공제액</span>
      <span class="badge">공제율 ${(r.rate * 100).toFixed(1)}% · 지방소득세 포함</span>
    </div>
    <div>
      <strong class="amount">${fmtWon(r.creditTotal)}<span class="unit">원</span></strong>
      <p class="caption">총급여 ${manwon(r.totalSalary)} · ${r.salaryBand} 구간 · 인정 납입액 ${manwon(
    r.eligibleTotal
  )}</p>
    </div>
    ${rowsHtml([
      {
        label: "연금저축 인정 납입",
        value: won(r.savingsEligible),
        sub: r.savingsEligible !== r.savingsPaid ? `/ 납입 ${won(r.savingsPaid)}` : "",
      },
      {
        label: "IRP 인정 납입",
        value: won(r.irpEligible),
        sub: r.irpEligible !== r.irpPaid ? `/ 납입 ${won(r.irpPaid)}` : "",
      },
      { label: `국세분 (${(r.rate * 100 / 1.1).toFixed(1)}%)`, value: won(r.nationalTax) },
      { label: "지방소득세분 (10%)", value: won(r.localTax) },
      { label: "합산 한도 잔액", value: won(r.totalCapLeft), sub: "/ 900만원", sum: true },
    ])}
    ${shareButtonHtml(
      `[연금저축·IRP 세액공제 계산]\n총급여 ${manwon(r.totalSalary)} · 인정 납입 ${manwon(
        r.eligibleTotal
      )} → 예상 세액공제 ${fmtWon(r.creditTotal)}원 (${(r.rate * 100).toFixed(
        1
      )}%)\n직접 계산하기 → https://puleun58-collab.github.io/work-calc-kr/#pension`
    )}
    ${notes.join("")}
  `;
}

pensionForm.addEventListener("input", renderPension);
pensionForm.addEventListener("change", renderPension);

$$('[data-preset="pension-max"]').forEach((btn) =>
  btn.addEventListener("click", () => {
    $("#p-savings").value = groupDigits(String(PENSION_LIMITS.savingsCap));
    $("#p-irp").value = groupDigits(
      String(PENSION_LIMITS.totalCap - PENSION_LIMITS.savingsCap)
    );
    renderPension();
  })
);

$$('[data-preset="pension-clear"]').forEach((btn) =>
  btn.addEventListener("click", () => {
    $("#p-savings").value = "";
    $("#p-irp").value = "";
    renderPension();
  })
);

/* ------------------------------------------------------------------ */
/* 2. 4시간 반차 퇴근시간                                               */
/* ------------------------------------------------------------------ */

const halfForm = $("#form-halfday");
const halfOut = $("#result-halfday");

function renderHalfDay() {
  const start = $("#h-start").value || "09:00";
  const breakRaw = digitsOf($("#h-break"));
  const breakMinutes =
    breakRaw === "" ? HALF_DAY_RULES.breakMinutes : Number(breakRaw);

  let r;
  try {
    r = calcHalfDay(start, { breakMinutes });
  } catch (error) {
    halfOut.innerHTML = errorHtml(error.message);
    return;
  }

  const savedText =
    r.savedMinutes > 0
      ? `${r.savedMinutes}분 일찍 퇴근할 수 있습니다`
      : "휴게시간을 0분으로 두면 두 방식의 퇴근 시각이 같습니다";

  halfOut.innerHTML = `
    <div class="result-head">
      <span class="result-label">반차 퇴근 시각</span>
      <span class="badge">${HALF_DAY_RULES.effectiveDate.replace(
        /-/g,
        "."
      )} 시행</span>
    </div>
    <div class="cmp">
      <div class="cmp-item cmp-new">
        <span class="cmp-tag">개정 적용 · 휴게 미사용</span>
        <strong>${r.amended.text}</strong>
        <span class="cmp-sub">4시간 근무 후 바로 퇴근</span>
      </div>
      <div class="cmp-item cmp-old">
        <span class="cmp-tag">기존 · 휴게 ${r.breakMinutes}분 포함</span>
        <strong>${r.existing.text}</strong>
        <span class="cmp-sub">4시간 + 휴게 ${r.breakMinutes}분</span>
      </div>
    </div>
    <p class="cmp-saved">${savedText}</p>
    ${rowsHtml([
      { label: "출근 시각", value: r.start.label },
      { label: "근무 시간", value: `${r.workMinutes / 60}시간` },
      { label: "기존 휴게시간", value: `${r.breakMinutes}분` },
      {
        label: "퇴근 시각 차이",
        value: r.savedMinutes > 0 ? `${r.savedMinutes}분 단축` : "차이 없음",
        sum: true,
      },
    ])}
    ${shareButtonHtml(
      `[12월 4시간 반차 계산]\n${r.start.label} 출근 → 개정 적용 ${r.amended.text} 퇴근 (기존 ${
        r.existing.text
      }${
        r.savedMinutes > 0 ? `, ${r.savedMinutes}분 단축` : ""
      })\n직접 계산하기 → https://puleun58-collab.github.io/work-calc-kr/#halfday`
    )}
    <div class="note note-warn">
      <strong>쓰기 전에 확인하세요</strong>
      <ul>
        <li>4시간을 <strong>1분이라도 넘겨</strong> 근무하면 이 조항이 적용되지 않습니다. 휴게시간을 포함해 계산하세요.</li>
        <li>근로자가 <strong>명시적으로 요청</strong>해야 합니다. 회사가 휴게시간을 일방적으로 없앨 수는 없습니다.</li>
        <li>요청은 구두보다 <strong>서면·전자문서</strong>(메일, 그룹웨어 신청)로 남기는 편이 안전합니다.</li>
        <li>사내 취업규칙·단체협약에 반차 규정이 있으면 그 규정이 우선할 수 있습니다.</li>
        <li>5인 미만 사업장은 근로기준법 휴게 규정 적용이 다를 수 있습니다.</li>
      </ul>
    </div>
    <p class="caption">실제 퇴근 시각은 점심시간·회의·사내 승인 절차에 따라 달라질 수 있습니다.</p>
  `;
}

halfForm.addEventListener("input", renderHalfDay);
halfForm.addEventListener("change", renderHalfDay);

$$('[data-preset="halfday-9"]').forEach((btn) =>
  btn.addEventListener("click", () => {
    $("#h-start").value = "09:00";
    renderHalfDay();
  })
);
$$('[data-preset="halfday-13"]').forEach((btn) =>
  btn.addEventListener("click", () => {
    $("#h-start").value = "13:00";
    renderHalfDay();
  })
);

/* ------------------------------------------------------------------ */
/* 3. 퇴직금                                                            */
/* ------------------------------------------------------------------ */

const sevForm = $("#form-severance");
const sevOut = $("#result-severance");

function syncDateMode() {
  const manual = $("#s-manual").checked;
  $("#s-date-fields").hidden = manual;
  $("#s-days-field").hidden = !manual;
  renderSeverance();
}

function renderSeverance() {
  const manual = $("#s-manual").checked;
  const salaryRaw = digitsOf($("#s-salary"));

  if (!salaryRaw) {
    sevOut.innerHTML = `
      <div class="result-head"><span class="result-label">예상 퇴직금 (세전)</span></div>
      <strong class="amount amount-muted">—</strong>
      <p class="caption">월 급여와 근속 기간을 입력하면 예상 퇴직금이 계산됩니다.</p>
      ${rowsHtml([
        { label: "계산식", value: "1일 평균임금 × 30 × 재직일수 ÷ 365" },
        { label: "지급 요건", value: "계속근로 1년 이상" },
      ])}`;
    return;
  }

  const input = {
    monthlySalary: salaryRaw,
    annualBonus: digitsOf($("#s-bonus")) || 0,
    annualLeavePay: digitsOf($("#s-leave")) || 0,
  };
  if (manual) {
    input.serviceDays = digitsOf($("#s-days"));
  } else {
    input.startDate = $("#s-start").value;
    input.endDate = $("#s-end").value;
  }

  let r;
  try {
    r = calcSeverance(input);
  } catch (error) {
    if (!manual && (!input.startDate || !input.endDate)) {
      sevOut.innerHTML = `
        <div class="result-head"><span class="result-label">예상 퇴직금 (세전)</span></div>
        <strong class="amount amount-muted">—</strong>
        <p class="caption">입사일과 퇴사일을 입력하면 퇴직금이 계산됩니다.</p>
        ${rowsHtml([
          { label: "계산식", value: "1일 평균임금 × 30 × 재직일수 ÷ 365" },
          { label: "지급 요건", value: "계속근로 1년 이상" },
        ])}`;
      return;
    }
    sevOut.innerHTML = errorHtml(error.message);
    return;
  }

  const years = (r.serviceDays / 365).toFixed(1);
  const rows = [
    { label: "재직일수", value: `${WON.format(r.serviceDays)}일`, sub: `약 ${years}년` },
    { label: "3개월 임금총액", value: won(r.threeMonthWage), sub: `÷ ${r.windowDays}일` },
    { label: "1일 평균임금", value: won(r.dailyAverage) },
    {
      label: "퇴직금 산식",
      value: `${fmtWon(r.dailyAverage)} × 30 × ${WON.format(r.serviceDays)}/365`,
      sum: true,
    },
  ];

  if (!r.eligible) {
    sevOut.innerHTML = `
      <div class="result-head">
        <span class="result-label">예상 퇴직금 (세전)</span>
        <span class="badge badge-warn">1년 미만</span>
      </div>
      <div>
        <strong class="amount amount-muted">0<span class="unit">원</span></strong>
        <p class="caption">재직 ${WON.format(r.serviceDays)}일 — 계속근로 1년 미만은 퇴직급여 지급 의무가 없습니다.</p>
      </div>
      ${rowsHtml(rows)}
      <div class="note note-warn">
        <strong>1년까지 ${WON.format(r.shortfallDays)}일 남았습니다.</strong>
        계속근로기간이 1년 미만이면 근로자퇴직급여 보장법상 퇴직금 지급 의무가 없습니다.
        다만 회사가 취업규칙·근로계약으로 더 유리하게 정했거나, 사용자와 합의해 지급하는 경우는 있습니다.
        <ul>
          <li>주 15시간 미만 근로자는 퇴직급여 적용 대상이 아닙니다.</li>
          <li>수습기간이라도 계속근로기간에는 포함됩니다(단순 시용기간은 별도).</li>
        </ul>
      </div>
      <p class="caption">세전 금액이며, 실제 지급액은 회사 규정과 퇴직소득세에 따라 달라질 수 있습니다.</p>
    `;
    return;
  }

  sevOut.innerHTML = `
    <div class="result-head">
      <span class="result-label">예상 퇴직금 (세전)</span>
      <span class="badge">1년 이상 · 지급 대상</span>
    </div>
    <div>
      <strong class="amount">${fmtWon(r.severance)}<span class="unit">원</span></strong>
      <p class="caption">재직 ${WON.format(r.serviceDays)}일 · 1일 평균임금 ${won(
    r.dailyAverage
  )} 기준</p>
    </div>
    ${rowsHtml(rows)}
    ${shareButtonHtml(
      `[퇴직금 계산]\n재직 ${WON.format(r.serviceDays)}일 · 1일 평균임금 ${won(
        r.dailyAverage
      )} → 예상 퇴직금(세전) ${fmtWon(
        r.severance
      )}원\n직접 계산하기 → https://puleun58-collab.github.io/work-calc-kr/#severance`
    )}
    ${
      r.annualBonus > 0 || r.annualLeavePay > 0
        ? `<div class="note">연간 상여금 ${won(r.annualBonus)} · 연간 연차수당 ${won(
            r.annualLeavePay
          )}을 3개월분(1/4)으로 환산해 평균임금에 포함했습니다.</div>`
        : ""
    }
    <div class="note note-warn">
      <strong>세전 금액입니다.</strong> 실제 수령액은 퇴직소득세·지방소득세를 뺀 금액이며, 퇴직금은 IRP·연금저축으로 받으면 과세가 이연됩니다.
      <ul>
        <li>퇴직으로 발생한 연차수당은 평균임금에서 제외됩니다.</li>
        <li>DC형 퇴직연금 가입자는 회사가 납입한 부담금과 운용수익이 퇴직금이 됩니다.</li>
        <li>3개월 임금총액은 상여·수당 지급 시점에 따라 달라질 수 있습니다.</li>
      </ul>
    </div>
    <p class="caption">3개월 임금총액은 퇴사일을 포함한 직전 3개월(${r.windowDays}일)로 나눠 1일 평균임금을 구했습니다.</p>
  `;
}

sevForm.addEventListener("input", renderSeverance);
sevForm.addEventListener("change", renderSeverance);
$("#s-manual").addEventListener("change", syncDateMode);

/* ------------------------------------------------------------------ */
/* 숫자 입력 콤마 포맷                                                  */
/* ------------------------------------------------------------------ */

const moneyFields = ["p-salary", "p-savings", "p-irp", "s-salary", "s-bonus", "s-leave"];

moneyFields.forEach((id) => {
  const el = $(`#${id}`);
  if (!el) return;
  el.addEventListener("input", () => {
    const caretAtEnd = el.selectionStart === el.value.length;
    const next = groupDigits(el.value);
    if (next !== el.value) {
      el.value = next;
      if (caretAtEnd) {
        el.setSelectionRange(next.length, next.length);
      }
    }
  });
});

// 짧은 숫자 필드(휴게시간·재직일수)도 콤마만 정리
["h-break", "s-days"].forEach((id) => {
  const el = $(`#${id}`);
  if (!el) return;
  el.addEventListener("input", () => {
    const next = groupDigits(el.value);
    if (next !== el.value) el.value = next;
  });
});

/* ------------------------------------------------------------------ */
/* 초기화                                                               */
/* ------------------------------------------------------------------ */

function initWithExampleDates() {
  const end = $("#s-end");
  const start = $("#s-start");
  if (!end || !start) return;
  if (end.value || start.value) return;
  const today = new Date();
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  end.value = iso(today);
  const from = new Date(today);
  from.setFullYear(from.getFullYear() - 4);
  start.value = iso(from);
}

activatePanel(location.hash.replace("#", "") || "pension", { updateHash: false });
initWithExampleDates();

// 폼은 계산용이라 Enter 제출로 페이지가 새로고침되지 않게 한다.
$$("form").forEach((form) =>
  form.addEventListener("submit", (event) => event.preventDefault())
);

renderPension();
renderHalfDay();
renderSeverance();
