import { useState } from "react";

import {
  ANIMALS,
  SPECTRUM,
  SPECTRUM_LEFT,
  SPECTRUM_RIGHT,
  TENSION_NOTES,
  tensionSentence,
} from "../features/style/animals";
import { loadStyleProfile, saveStyleProfile, type StyleProfile } from "../features/style/profile";
import {
  CONCENTRATION_QUESTION,
  QUESTIONS,
  TOTAL_QUESTIONS,
  type AnyQuestion,
} from "../features/style/questions";
import {
  attributionFor,
  computeStyle,
  qualitative,
  tierIndex,
  type AnswerMap,
  type Tier,
} from "../features/style/scoring";

type View = "quiz" | "result" | "archive";

/**
 * 必答题：能力、偏好两组的全部，加上第 12 题集中度。行为三题可整体跳过。
 * 注意第 12 题不是 scored question（它直取占比上限），不能按 isScoredQuestion 过滤。
 */
const REQUIRED = QUESTIONS.filter((q) => q.dimension !== "behavior");
const BEHAVIOR_START = QUESTIONS.findIndex((q) => q.dimension === "behavior");
const BEHAVIOR_END = BEHAVIOR_START + 2;

const HINT = "不排名，也不贴标签。结果是让你看得见自己站在哪一格。";

function answered(answers: AnswerMap, question: AnyQuestion): boolean {
  return answers[question.id] !== null && answers[question.id] !== undefined;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function Choice({
  label,
  hint,
  checked,
  onSelect,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={`w-full rounded-lg border px-4 py-3 text-left transition ${
        checked
          ? "border-ink-900 bg-ink-900 text-white"
          : "border-ink-200 bg-white text-ink-900 hover:border-ink-300 hover:bg-ink-100/40"
      }`}
    >
      <span className="text-sm">{label}</span>
      {hint && (
        <span className={`mt-0.5 block type-caption ${checked ? "text-ink-100" : "text-ink-600"}`}>
          {hint}
        </span>
      )}
    </button>
  );
}

/** 五格光谱：只标方向，不标序号；高亮位置与合成档一致 */
function Spectrum({ tier }: { tier: Tier }) {
  const active = tierIndex(tier);
  return (
    <div className="mt-6" data-testid="spectrum">
      <div className="grid grid-cols-5 text-center type-caption">
        {SPECTRUM.map((animal, index) => (
          <span
            key={animal.tier}
            className={index === active ? "font-medium text-ink-900" : "text-ink-600"}
          >
            {animal.name}
          </span>
        ))}
      </div>
      <div className="relative mt-2 h-9">
        <div className="absolute inset-x-0 top-2 h-px bg-ink-300" />
        <span
          className="absolute top-3 -translate-x-1/2 whitespace-nowrap type-caption text-ink-900"
          style={{ left: `${(active + 0.5) * 20}%` }}
          data-testid="spectrum-marker"
        >
          ▲ 你在这
        </span>
      </div>
      <div className="flex justify-between type-caption text-ink-600">
        <span>{SPECTRUM_LEFT}</span>
        <span>{SPECTRUM_RIGHT}</span>
      </div>
    </div>
  );
}

function ConstraintTable({ profile }: { profile: StyleProfile }) {
  const animal = ANIMALS[profile.tier];
  const { equityRange, maxDrawdown, singleFundCap } = profile.constraints;
  const rows = [
    {
      name: "适合的权益比例",
      value: `${equityRange[0]}%–${equityRange[1]}%`,
      from: `由你的等级（${animal.name}）推导`,
    },
    { name: "可接受的最大回撤", value: `${maxDrawdown}%`, from: "由你的等级推导" },
    {
      name: "单只基金上限",
      value: singleFundCap === null ? "不设上限" : `${singleFundCap}%`,
      from: "你在第 12 题的直接选择",
    },
  ];
  return (
    <table className="table-base">
      <thead className="table-head">
        <tr>
          <th scope="col">约束</th>
          <th scope="col">值</th>
          <th scope="col">来自</th>
        </tr>
      </thead>
      <tbody className="table-body">
        {rows.map((row) => (
          <tr key={row.name}>
            <td className="text-ink-700">{row.name}</td>
            <td className="num text-ink-900">{row.value}</td>
            <td className="type-caption text-ink-600">{row.from}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Dimensions({ profile }: { profile: StyleProfile }) {
  const rows = [
    { name: "承受能力", value: qualitative(profile.scores.capacity) },
    { name: "风险偏好", value: qualitative(profile.scores.willingness) },
    { name: "行为习惯", value: profile.behaviorLabel ?? "未作答" },
  ];
  return (
    <dl className="mt-3 grid gap-2 sm:grid-cols-3">
      {rows.map((row) => (
        <div key={row.name} className="tile">
          <dt className="label">{row.name}</dt>
          <dd className="mt-0.5 text-sm text-ink-900">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StylePage() {
  const [boot] = useState(() => loadStyleProfile());
  const [profile, setProfile] = useState<StyleProfile | null>(boot);
  const [answers, setAnswers] = useState<AnswerMap>(boot?.answers ?? {});
  const [view, setView] = useState<View>(boot ? "result" : "quiz");
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const question = QUESTIONS[index];
  const ready = REQUIRED.every((q) => answered(answers, q));
  const inBehavior = index >= BEHAVIOR_START && index <= BEHAVIOR_END;

  function select(choice: number) {
    setAnswers((prev) => ({ ...prev, [question.id]: choice }));
  }

  function startQuiz() {
    setAnswers({});
    setIndex(0);
    setEditing(false);
    setError(null);
    setView("quiz");
  }

  function editAt(target: number) {
    setIndex(target);
    setEditing(true);
    setError(null);
    setView("quiz");
  }

  function skipBehavior() {
    const next = { ...answers };
    for (let id = 9; id <= 11; id += 1) next[id] = null;
    setAnswers(next);
    setIndex(QUESTIONS.findIndex((q) => q.id === CONCENTRATION_QUESTION.id));
  }

  function submit() {
    try {
      const result = computeStyle(answers);
      const saved = saveStyleProfile({
        answers,
        scores: {
          capacity: result.capacity,
          willingness: result.willingness,
          behavior: result.behavior,
        },
        capacityTier: result.capacityTier,
        willingnessTier: result.willingnessTier,
        tier: result.tier,
        tension: result.tension,
        constraints: result.constraints,
        behaviorLabel: result.behaviorLabel,
        answeredAt: new Date().toISOString(),
      });
      setProfile(saved);
      setEditing(false);
      setError(null);
      setView("result");
    } catch (cause) {
      // 不白屏：把原因留在页面上，用户还能回去补那一道题
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function retest() {
    // 不清 localStorage：旧档要留着当「上一次结果」，清掉就再也比不出变化了
    startQuiz();
  }

  const tabs: Array<{ key: View; label: string; disabled: boolean }> = [
    { key: "quiz", label: "问卷", disabled: false },
    { key: "result", label: "结果", disabled: !profile },
    { key: "archive", label: "档案", disabled: !profile },
  ];

  return (
    <div className="space-y-4">
      <header>
        <h1 className="type-title text-ink-900">风格自审</h1>
        <p className="mt-1 text-sm text-ink-600">{HINT}</p>
      </header>

      <nav className="flex flex-wrap gap-1.5" aria-label="风格自审的三段">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            disabled={tab.disabled}
            aria-current={view === tab.key ? "page" : undefined}
            onClick={() => setView(tab.key)}
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              view === tab.key
                ? "bg-ink-900 text-white"
                : "text-ink-700 hover:bg-ink-100 hover:text-ink-900"
            } disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-transparent`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {error && (
        <p role="alert" className="card border-amber-200 text-sm text-amber-900">
          {error}
        </p>
      )}

      {view === "quiz" && (
        <section className="card space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="type-caption text-ink-600">
              第 {index + 1} / {TOTAL_QUESTIONS} 题
            </p>
            {editing && <p className="type-caption text-ink-600">正在修改档案</p>}
          </div>

          {/* 进度用十二个点，不用连续进度条——条形太容易被读成评分 */}
          <ol className="flex flex-wrap gap-1.5" aria-label="跳到某一题">
            {QUESTIONS.map((q, i) => {
              const done = answered(answers, q);
              return (
                <li key={q.id}>
                  <button
                    type="button"
                    aria-label={`第 ${q.id} 题`}
                    onClick={() => setIndex(i)}
                    className={`h-2.5 w-6 rounded-full transition-colors ${
                      i === index ? "bg-ink-900" : done ? "bg-ink-300" : "bg-ink-200"
                    }`}
                  />
                </li>
              );
            })}
          </ol>

          <div>
            <h2 className="type-h2 text-ink-900">{question.prompt}</h2>
            {question.hint && <p className="mt-1 type-caption text-ink-600">{question.hint}</p>}
          </div>

          <div role="radiogroup" aria-label={question.prompt} className="grid gap-2">
            {question.options.map((option, i) => (
              <Choice
                key={option.label}
                label={option.label}
                checked={answers[question.id] === i}
                onSelect={() => select(i)}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              className="btn bg-white text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              上一题
            </button>

            {inBehavior && (
              <button
                type="button"
                className="text-sm text-ink-700 underline underline-offset-4 hover:text-ink-900"
                onClick={skipBehavior}
              >
                跳过这三题
              </button>
            )}

            <span className="flex-1" />

            {index < TOTAL_QUESTIONS - 1 ? (
              <button
                type="button"
                className="btn"
                disabled={!answered(answers, question)}
                onClick={() => setIndex((i) => Math.min(TOTAL_QUESTIONS - 1, i + 1))}
              >
                下一题
              </button>
            ) : null}

            {editing && ready && (
              <button type="button" className="btn" onClick={submit}>
                重新生成
              </button>
            )}

            {index === TOTAL_QUESTIONS - 1 && (
              <button type="button" className="btn" disabled={!ready} onClick={submit}>
                生成结果
              </button>
            )}
          </div>

          {editing && (
            <p className="type-caption text-ink-600">
              只覆盖你改的那几题，不必重答全套；点「重新生成」后才写入档案。
            </p>
          )}
        </section>
      )}

      {view === "result" && profile && (
        <>
          <section className="card" data-testid="result-first">
            <p className="type-title text-ink-900" data-testid="style-animal">
              {ANIMALS[profile.tier].name}
            </p>
            <p className="mt-1 text-sm text-ink-700">{ANIMALS[profile.tier].line}</p>
            {profile.tension && (
              <p className="mt-3 text-sm text-accent-600">
                {tensionSentence(profile.capacityTier, profile.willingnessTier, profile.tension)}
                <span className="ml-2 type-caption text-ink-600">
                  {TENSION_NOTES[profile.tension]}
                </span>
              </p>
            )}
            <Spectrum tier={profile.tier} />
          </section>

          <section className="card">
            <h2 className="type-h2 text-ink-900">为什么是它</h2>
            <Dimensions profile={profile} />
            {attributionFor(profile.answers) && (
              <p className="mt-3 text-sm text-ink-700">{attributionFor(profile.answers)}</p>
            )}
          </section>

          <section className="card">
            <h2 className="type-h2 text-ink-900">由此得出的约束</h2>
            <p className="mb-2 mt-1 type-caption text-ink-600">
              这些是你答案的推论，不是打分。后面判断「合不合适」要用它去比。
            </p>
            <ConstraintTable profile={profile} />
          </section>

          <section className="card space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn" onClick={() => editAt(0)}>
                修改某一题
              </button>
              <button
                type="button"
                className="btn bg-white text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
                onClick={() => setView("archive")}
              >
                查看档案
              </button>
              <button type="button" className="text-sm text-ink-700 underline underline-offset-4" onClick={retest}>
                重测
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUESTIONS.map((q, i) => (
                <button
                  key={q.id}
                  type="button"
                  aria-label={`改第 ${q.id} 题`}
                  onClick={() => editAt(i)}
                  className="rounded-md px-2 py-1 type-caption text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
                >
                  {q.id}
                </button>
              ))}
            </div>
          </section>
        </>
      )}

      {view === "archive" && profile && (
        <section className="card space-y-4">
          <div>
            <h2 className="type-h2 text-ink-900">档案</h2>
            <p className="mt-1 type-caption text-ink-600">
              生成于 {formatTime(profile.answeredAt)} · 只存在这台设备上
            </p>
          </div>

          <div className="tile">
            <p className="label">当前</p>
            <p className="mt-0.5 text-sm text-ink-900" data-testid="archive-current">
              {ANIMALS[profile.tier].name} · {ANIMALS[profile.tier].line}
            </p>
            {profile.tension && (
              <p className="mt-1 type-caption text-accent-600">
                {tensionSentence(profile.capacityTier, profile.willingnessTier, profile.tension)}
              </p>
            )}
          </div>

          <div className="tile">
            <p className="label">上一次</p>
            <p className="mt-0.5 text-sm text-ink-900">
              {profile.previous
                ? `${ANIMALS[profile.previous.tier].name} · ${formatTime(profile.previous.answeredAt)}`
                : "还没有上一次"}
            </p>
            <p className="mt-1 type-caption text-ink-600">
              只留一格，重测会覆盖；不存时间线。
            </p>
          </div>

          <ConstraintTable profile={profile} />

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn" onClick={retest}>
              重测
            </button>
            <button
              type="button"
              className="btn bg-white text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
              onClick={() => setView("result")}
            >
              看结果
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
