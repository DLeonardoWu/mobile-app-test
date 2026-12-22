// 用例 DSL 的类型定义（schemaVersion 1.0）
// 语义步骤（ai）与确定性步骤（action）可以混写：ai 步骤由 Agent 看屏执行，
// 执行事实沉淀到 assets/（flow 的步骤级断言/锚点/输入），之后按资产重放；不编译成脚本。

import type { NavigationAction } from './navigation.ts';

export type VarType = 'string' | 'integer' | 'boolean';

export interface VariableDef {
  type: VarType;
  required?: boolean;
  default?: string | number | boolean;
}

// 定位器：稳定性优先级 id > desc > text > relative > point（坐标被 lint 拒绝，除非 exemptPoint）
export interface Selector {
  id?: string; // resource-id / accessibilityIdentifier
  text?: string; // 可见文本
  desc?: string; // content-desc / accessibility label
  index?: number; // 同名第 n 个
  point?: { x: number; y: number }; // 坐标（lint 拒绝）
  below?: string; // 位于某文本下方
  above?: string; // 位于某文本上方
  childOf?: string; // 是某元素的子元素
  enabled?: boolean;
  textContains?: string;
  className?: string;
  checked?: boolean;
  selected?: boolean;
}

export interface WaitAfter {
  type: 'visible' | 'notVisible';
  target: Selector;
  timeoutMs?: number;
}

export type Assertion =
  | { type: 'sitCheck'; text: string }
  | { type: 'manualCheck'; text: string }
  | { type: 'transactionPeriod'; text: string }
  | { type: 'documentBody'; text: string }
  | { type: 'rowsStartWith'; className: string; contains: string; prefix: string }
  | { type: 'fieldFormat'; text: string; format: import('./fields.ts').FieldFormat }
  | { type: 'textVisible'; text: string }
  | { type: 'textContains'; text: string }
  | { type: 'textAbsent'; text: string }
  | { type: 'valueEquals'; value: string }
  | { type: 'elementPresent'; id?: string; text?: string; desc?: string; enabled?: boolean }
  | { type: 'activityEquals'; activity: string };

export interface StepBase {
  id: string;
  waitAfter?: WaitAfter;
  expect?: Assertion[];
  exemptPoint?: boolean; // 为 true 时允许坐标定位（promote 前须人工复核）
}

export type Step =
  | (StepBase & { action: 'tap'; target: Selector })
  | (StepBase & { action: 'fill'; target: Selector; value: string })
  | (StepBase & { action: 'swipe'; direction: 'up' | 'down' | 'left' | 'right' })
  | (StepBase & { action: 'back' })
  | (StepBase & { action: 'pressKey'; key: string })
  | (StepBase & { action: 'assert'; assertion: Assertion })
  | (StepBase & { ai: string | string[]; toPage?: string; actions?: NavigationAction[] }); // string[] = 多步语义子步骤

export interface CaseFile {
  schemaVersion: string;
  id: string;
  title: string;
  app: string; // 包名（Android package name）
  tags?: string[];
  variables?: Record<string, VariableDef>;
  preconditions?: {
    requirements?: string[];
    startPage?: string;
    device?: Record<string, string>;
    app?: { state?: 'fresh' | 'keep'; version?: string };
    data?: Record<string, string>;
  };
  steps: Step[];
}
