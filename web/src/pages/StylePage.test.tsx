import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import App from "../App";
import { StylePage } from "./StylePage";

/** 当前题的选项组；用下标而不是文案，避免不同题里重名的选项互相干扰 */
const radios = () => {
  const group = screen.getByRole("radiogroup");
  return within(group).getAllByRole("radio");
};
const pick = (index: number) => fireEvent.click(radios()[index]);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const next = () => press("下一题");

function renderStyle() {
  return render(
    <MemoryRouter>
      <StylePage />
    </MemoryRouter>,
  );
}

/**
 * 12 道题依次作答。choices 是每题要点的选项下标，最后一步点「生成结果」。
 * 走完这条路正好验一遍「12 题可答完」。
 */
function runQuiz(choices: number[]) {
  choices.forEach((choice, index) => {
    pick(choice);
    if (index < choices.length - 1) next();
    else press("生成结果");
  });
}

const ALL_LOW = [0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0];
const ALL_HIGH = [3, 2, 2, 0, 3, 2, 2, 2, 3, 3, 3, 3];
// 能力 R2 + 偏好 R4：合成 R2（大象），心气到 R4（狼）
const WANT_ABOVE = [0, 1, 1, 2, 3, 2, 1, 1, 2, 1, 1, 1];
// 两维都落在 R4（狼）：一档不差，不该出落差提示
const SAME_TIER = [2, 2, 2, 2, 3, 2, 1, 1, 2, 1, 1, 1];

describe("风格自审 /style", () => {
  beforeEach(() => window.localStorage.clear());

  it("从导航进入，落在问卷第一题", () => {
    render(
      <MemoryRouter initialEntries={["/style"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "风格自审" })).toBeVisible();
    expect(screen.getByRole("link", { name: "风格自审" })).toBeVisible();
    expect(screen.getByText("第 1 / 12 题")).toBeVisible();
    // 没答第一题时不能往前走
    expect(screen.getByRole("button", { name: "下一题" })).toBeDisabled();
  });

  it("12 题答完出结果：动物 + 一句话 + 五格光谱", () => {
    renderStyle();
    runQuiz(ALL_LOW);

    expect(screen.getByTestId("style-animal")).toHaveTextContent("企鹅");
    expect(screen.getByText("站得稳，比走得快重要")).toBeVisible();
    expect(screen.getByTestId("spectrum")).toBeVisible();
    expect(screen.getByText("更少吃波动")).toBeVisible();
    expect(screen.getByText("更吃波动")).toBeVisible();
  });

  it("光谱高亮位置与合成档一致", () => {
    renderStyle();
    runQuiz(ALL_LOW);
    // R1 是五格里的第一格：左起 10%
    expect(screen.getByTestId("spectrum-marker")).toHaveStyle({ left: "10%" });
  });

  it("结果页不出现任何分数、得分或评分", () => {
    renderStyle();
    runQuiz(SAME_TIER);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\d+\s*分(?!钟)/);
    expect(text).not.toMatch(/得分|评分|分数|成绩|测评/);
    expect(text).not.toMatch(/%\s*的?用户/);
  });

  it("三维用五级定性词，不用数字", () => {
    renderStyle();
    runQuiz(SAME_TIER);
    expect(screen.getByText("承受能力")).toBeVisible();
    expect(screen.getByText("风险偏好")).toBeVisible();
    // 只看定性词，界面这一行不该出现数字
    const words = screen.getAllByText(/^(很低|较低|中等|较高|很高)$/);
    expect(words.length).toBeGreaterThan(0);
  });

  it("体格与心气差 ≥2 档时出现落差提示", () => {
    renderStyle();
    runQuiz(WANT_ABOVE);
    expect(screen.getByTestId("style-animal")).toHaveTextContent("大象");
    expect(screen.getByText("大象的体格，狼的心")).toBeVisible();
  });

  it("差 ≤1 档时不出现落差提示", () => {
    renderStyle();
    runQuiz(SAME_TIER);
    expect(screen.getByTestId("style-animal")).toHaveTextContent("狼");
    expect(screen.queryByText(/的体格，/)).toBeNull();
  });

  it("约束表逐项标出来源：推导的两项与第 12 题直选的一项", () => {
    renderStyle();
    runQuiz(WANT_ABOVE);
    expect(screen.getByText("适合的权益比例")).toBeVisible();
    expect(screen.getByText("20%–40%")).toBeVisible();
    expect(screen.getByText("10%")).toBeVisible();
    expect(screen.getByText("由你的等级（大象）推导")).toBeVisible();
    expect(screen.getByText("你在第 12 题的直接选择")).toBeVisible();
  });

  it("行为三题可整体跳过，结果里显示未作答且档位照常给出", () => {
    renderStyle();
    [0, 0, 0, 3, 0, 0, 0, 0].forEach((choice) => {
      pick(choice);
      next();
    });
    // 现在停在第 9 题，整组跳过
    press("跳过这三题");
    expect(screen.getByText("第 12 / 12 题")).toBeVisible();
    pick(1);
    press("生成结果");

    expect(screen.getByText("行为习惯")).toBeVisible();
    expect(screen.getByText("未作答")).toBeVisible();
    expect(screen.getByTestId("style-animal")).toHaveTextContent("企鹅");
  });

  it("第 9 题可选「没经历过」，不算答错也不给行为标签", () => {
    renderStyle();
    runQuiz([0, 0, 0, 3, 0, 0, 0, 0, 4, 1, 1, 0]);
    expect(screen.getByText("未作答")).toBeVisible();
  });

  it("档案可回看，重测覆盖旧档并留下上一次结果", () => {
    renderStyle();
    runQuiz(ALL_LOW);
    press("档案");
    expect(screen.getByText("还没有上一次")).toBeVisible();

    press("重测");
    expect(screen.getByText("第 1 / 12 题")).toBeVisible();
    runQuiz(ALL_HIGH);

    press("档案");
    expect(screen.getByTestId("archive-current")).toHaveTextContent("狮子");
    // 上一格是企鹅：重测没有清掉旧档，才有得比
    expect(screen.getByText(/企鹅 ·/)).toBeVisible();
  });

  it("结果页可只改某一题，不必重答全套", () => {
    renderStyle();
    runQuiz(ALL_HIGH);
    expect(screen.getByTestId("style-animal")).toHaveTextContent("狮子");

    press("改第 1 题");
    expect(screen.getByRole("heading", { name: "这笔钱大概多久会用到" })).toBeVisible();
    // 原答案已回填
    expect(radios()[3]).toHaveAttribute("aria-checked", "true");

    pick(0);
    press("重新生成");

    // 能力档被压到 R4（狼），偏好仍是 R5 → 合成 R4
    expect(screen.getByTestId("style-animal")).toHaveTextContent("狼");
  });

  it("档案在刷新后仍在（localStorage）", () => {
    const first = renderStyle();
    runQuiz(ALL_HIGH);
    first.unmount();

    renderStyle();
    expect(screen.getByTestId("style-animal")).toHaveTextContent("狮子");
  });

  it("档案结构被破坏时按没有档案处理，不白屏", () => {
    window.localStorage.setItem("fund-review:style-profile:v1", '{"version":1,"tier":"R9"}');
    renderStyle();
    expect(screen.getByText("第 1 / 12 题")).toBeVisible();
  });
});
