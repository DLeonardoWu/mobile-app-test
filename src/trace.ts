// 执行轨迹（trace）的类型定义。trace 是 explore 阶段的「事实记录」，
// 是 compile 的输入。坐标/时间戳是物理事实，编译时会被丢弃，只保留语义锚点。
import type { Assertion, Selector } from './types.ts';

export interface TraceAction {
  type: string; // tap | input | swipe | back | pressKey
  x?: number;
  y?: number;
  text?: string; // input 的输入值
  direction?: string; // swipe
  key?: string; // pressKey
}

export interface TraceWaitAfter {
  type: 'visible' | 'notVisible';
  text?: string;
  selector?: Selector;
  timeoutMs?: number;
}

export interface TraceSnapshot {
  hierarchy?: string; // uiautomator dump 的 XML 文本
  hierarchyFile?: string; // 或层级文件路径（真实 explore 会把大层级存成文件）
  activity?: string;
  screenshot?: string;
}

export interface TraceStep {
  id: string;
  kind: 'tap' | 'input' | 'swipe' | 'back' | 'pressKey';
  intent?: string;
  action: TraceAction;
  before?: TraceSnapshot;
  after?: TraceSnapshot;
  expect?: Assertion[]; // explore 阶段记录的显式期望
  waitAfter?: TraceWaitAfter;
}

export interface TraceFile {
  schemaVersion?: string;
  caseId: string;
  title?: string;
  app: string;
  device?: Record<string, string>;
  steps: TraceStep[];
}
