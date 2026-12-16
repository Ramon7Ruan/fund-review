/**
 * 逐只基金解读区（v0.10 M4）。
 *
 * 默认展开规则（PRD §4.3 / 计划 §十 #4）：
 *   偏离基金默认展开；若偏离基金超过 3 只，先展开前 3 只，其余折叠；
 *   相符基金默认折叠。提供「全部展开 / 全部收起」。
 *
 * 锚点联动由 `focusFund` 驱动：父组件把用户要定位的基金代码传进来，
 * 这里负责展开、滚动，再通过 `onFocusConsumed` 让父组件清空。
 */

import { useEffect, useState } from "react";

import type { FundDiagnosis } from "./diagnose";
import { FundDiagnosisCard } from "./FundDiagnosisCard";

interface FundDiagnosisSectionProps {
  diagnoses: FundDiagnosis[];
  focusFund?: string | null;
  onFocusConsumed?: () => void;
}

function defaultExpanded(diagnoses: FundDiagnosis[]): Set<string> {
  const deviating = diagnoses.filter((item) => item.isDeviating);
  const initial = deviating.length > 3 ? deviating.slice(0, 3) : deviating;
  return new Set(initial.map((item) => item.fund_code));
}

export function FundDiagnosisSection({
  diagnoses,
  focusFund = null,
  onFocusConsumed,
}: FundDiagnosisSectionProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpanded(diagnoses));

  useEffect(() => {
    setExpanded(defaultExpanded(diagnoses));
  }, [diagnoses]);

  useEffect(() => {
    if (!focusFund) return;
    setExpanded((previous) => {
      if (previous.has(focusFund)) return previous;
      const next = new Set(previous);
      next.add(focusFund);
      return next;
    });
  }, [focusFund]);

  useEffect(() => {
    if (!focusFund || !expanded.has(focusFund)) return;
    const element = document.getElementById(`style-fund-${focusFund}`);
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    onFocusConsumed?.();
  }, [focusFund, expanded, onFocusConsumed]);

  if (diagnoses.length === 0) return null;

  const allExpanded = diagnoses.every((item) => expanded.has(item.fund_code));
  const deviatingCount = diagnoses.filter((item) => item.isDeviating).length;

  function toggle(code: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function toggleAll() {
    if (allExpanded) {
      setExpanded(new Set());
    } else {
      setExpanded(new Set(diagnoses.map((item) => item.fund_code)));
    }
  }

  return (
    <div
      data-testid="style-fund-section"
      className="space-y-2 border-t border-ink-100 pt-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="type-h3 text-ink-900">逐只基金解读</h3>
          <span className="type-caption text-ink-500">
            共 {diagnoses.length} 只 · 偏离 {deviatingCount} 只
          </span>
        </div>
        <button
          type="button"
          data-testid="style-fund-toggle-all"
          onClick={toggleAll}
          className="type-caption text-ink-700 underline underline-offset-2 hover:text-ink-900"
        >
          {allExpanded ? "全部收起" : "全部展开"}
        </button>
      </div>

      <div className="space-y-2">
        {diagnoses.map((diagnosis) => (
          <FundDiagnosisCard
            key={diagnosis.fund_code}
            diagnosis={diagnosis}
            expanded={expanded.has(diagnosis.fund_code)}
            onToggle={() => toggle(diagnosis.fund_code)}
          />
        ))}
      </div>
    </div>
  );
}
