import { validPeriod, fieldFormat, type FieldFormat } from './fields.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { actionsFor, navigationError, waitAction } from './navigation.ts';
import { validateCase } from './validate.ts';
import type { CaseFile } from './types.ts';
import type { Assertion } from './assetlib.ts';
import type { PlanResult } from './replay.ts';
import { listData, resolveDataRefs, type EnvName } from './data.ts';
import { kbList, loadKb, invalidKeys } from './kb.ts';
import { inside,viewport } from './screenLayout.ts';

export function looksLikeInput(intent: string): boolean {
  return /(输入|填入|录入(?!口)|盲点|设置.{0,6}密码)/.test(intent);
}

export function toAssertion(a: {
  type: string; className?: string; contains?: string; prefix?: string; format?: FieldFormat; text?: string; value?: string; id?: string; desc?: string; activity?: string; enabled?: boolean;
}): Assertion {
  switch (a.type) {
    case 'transactionPeriod': return {fact:'transaction_period', value:a.text};
    case 'sitCheck': return { fact:'sit_check', value:a.text };
    case 'manualCheck': return { fact:'manual_check', value:a.text };
    case 'documentBody': return { fact:'document_body', value:a.text };
    case 'rowsStartWith': return { fact:'rows_start_with', className:a.className, contains:a.contains, value:a.prefix };
    case 'fieldFormat': return { fact: 'field_format', value: a.text, format: a.format };
    case 'textVisible': return { fact: 'text_visible', value: a.text };
    case 'textContains': return { fact: 'text_contains', value: a.text };
    case 'textAbsent': return { fact: 'text_absent', value: a.text };
    case 'valueEquals': return { fact: 'value_equals', value: a.value };
    case 'elementPresent': return { fact: 'element_present', id: a.id, value: a.text, desc: a.desc, enabled: a.enabled };
    case 'activityEquals': return { fact: 'activity_equals', value: a.activity };
    default: return { fact: 'text_visible', value: a.text };
  }
}

function validAssertion(a: Assertion): boolean {
  const present = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  switch (a?.fact) {
    case 'element_present':
      return (present(a.id) || present(a.desc) || present(a.value))
        && (a.enabled === undefined || typeof a.enabled === 'boolean');
    case 'transaction_period': return validPeriod(a.value);
    case 'document_body': return present(a.value);
    case 'rows_start_with': return [a.value,a.contains,a.className].every(present);
    case 'field_format': return present(a.value) && fieldFormat(a.format);
    case 'value_equals':
      return present(a.value) || (present(a.id) && a.value === '');
    case 'text_visible': case 'text_contains': case 'text_absent': case 'activity_equals':
      return present(a.value);
    default: return false;
  }
}

export interface CheckOptions {
  source?: CaseFile;
  serial?: string;
  screen?: string;
  noInput?: boolean;
}

export interface ReplayCheck {
  errors: string[];
  // 只交给执行器，不能序列化到计划、日志或面板。
  data: Record<string, string>;
}

export function checkReplay(plan: PlanResult, opts: CheckOptions = {}): ReplayCheck {
  if (!plan.ok) return { errors: [plan.message], data: {} };
  const { flow, steps, finalAssertions } = plan;
  const errors: string[] = [];
  if (!steps.length) errors.push('空流程不可回放');
  // 先拦整条流程，不能执行到验密或提交时才发现需要人工核对。
  if (flow.app === 'cn.gov.pbc.dcep' && ['CASE-101','CASE-110','CASE-124','CASE-125','CASE-126','CASE-127'].includes(flow.id)) {
    errors.push('目标要求跨行。项目仅选浙商银行及其银行卡，保留原目标并暂停执行');
  }
  if (steps.some(s => s.assertions?.some(a=>a.fact === 'sit_check'))) {
    errors.push('SIT 专用流程须通过管理台单条执行或 batch run，禁止通用导航回放');
  }
  const manual = steps.find(s => Array.isArray(s.assertions) && s.assertions.some(a => a?.fact === 'manual_check'));
  if (manual || (Array.isArray(finalAssertions) && finalAssertions.some(a => a?.fact === 'manual_check'))) {
    errors.push('需人工核对，禁止自动回放' + (manual ? '（第 ' + (manual.index + 1) + ' 步）' : ''));
  }
  if (!flow.preconditions || !Object.keys(flow.preconditions).length) errors.push('缺少前置条件');
  if (!Array.isArray(finalAssertions) || !finalAssertions.every(validAssertion)) errors.push('末态断言无效');

  // 外部资产可以没有本地用例。存在同名源文件时，旧流程不得代表已变更的用例通过。
  try {
    const path = join(process.cwd(), 'cases', flow.id.toLowerCase() + '.case.yaml');
    const source: CaseFile | undefined = opts.source ?? (existsSync(path) ? parse(readFileSync(path, 'utf8')) : undefined);
    if (source) {
      if (!validateCase(source).ok || source.app !== flow.app || source.id !== flow.id || source.steps.length !== steps.length) {
        errors.push('用例与流程不一致，请核对后同步');
      } else {
        source.steps.forEach((step, i) => {
          const saved = flow.intent_steps[i];
          const sourceActions = actionsFor(step);
          const expected = 'action' in step && step.action === 'assert' ? [step.assertion] : step.expect ?? [];
          const intent = 'ai' in step && (Array.isArray(step.ai) ? step.ai.join(' → ') : step.ai);
          if ((saved.stepId && saved.stepId !== step.id) || (intent && intent !== saved.intent)
              || ('action' in step && (step.action === 'assert' ? !saved.assertOnly : !sourceActions))
              || (('ai' in step ? step.toPage : undefined) !== saved.toPage)
              || (sourceActions && !isDeepStrictEqual(sourceActions, saved.actions))
              || !isDeepStrictEqual(step.waitAfter, saved.waitAfter) || !expected.length || expected.some(a =>
                !steps[i].assertions.some(actual => Object.entries(toAssertion(a)).every(([k,v]) =>
                  v === undefined || actual[k as keyof Assertion] === v)))) {
            errors.push(`第 ${i + 1} 步：源动作或断言与回放计划不一致，请核对后同步`);
          }
        });
        const pre = source.preconditions;
        const actualData = flow.preconditions?.data as Record<string, unknown> | undefined;
        const actualApp = flow.preconditions?.app as { state?: string } | undefined;
        if (!pre || !isDeepStrictEqual(pre.requirements, flow.preconditions?.requirements) || pre.startPage !== flow.preconditions?.startPage || (pre.app?.state && pre.app.state !== actualApp?.state)
          || Object.entries(pre.data ?? {}).some(([k,v]) => actualData?.[k] !== v)) errors.push('用例与流程前置条件不一致');
      }
    }
  } catch {
    errors.push('无法核对用例文件与流程');
  }
  if (manual) return { errors, data: {} };
  let data: Record<string, string> = {};
  const raw = flow.preconditions?.data ?? {};
  try {
    let env: EnvName | undefined;
    if (opts.serial) {
      const device = listData({ kind: 'device' }).find(d => d.fields.serial === opts.serial);
      if (device?.skip) errors.push('设备已禁用');
      env = device?.env;
      if (!env && Object.values(raw).some(v => String(v).trim().startsWith('@'))) {
        errors.push('设备未登记环境，不能核对测试数据');
      }
    }
    const refs = resolveDataRefs(raw as Record<string, unknown>, flow.app, env);
    data = refs.resolved;
    for (const e of refs.errors) errors.push(`data.${e.key}：${e.message}`);
    for (const [k, v] of Object.entries(data)) {
      if (v.includes('*')) errors.push(`data.${k} 是掩码`);
    }
  } catch {
    errors.push('无法读取测试数据，请检查 data lint');
  }

  for (const s of steps) {
    const problem = (msg: string) => errors.push(`第 ${s.index + 1} 步：${msg}`);
    if (s.unsupported) problem(s.unsupported);
    if (s.assertOnly && (s.input || s.action)) problem('独立断言不能带操作');
    if (s.waitAfter !== undefined && (!s.waitAfter || !['visible','notVisible'].includes(s.waitAfter.type)
      || navigationError([waitAction(s.waitAfter)]))) problem('等待条件无效');
    if (s.actions !== undefined) {
      const error = navigationError(s.actions);
      if (error) problem(error);
      if (s.action || s.input || s.assertOnly || flow.intent_steps[s.index].anchors?.length) problem('动作序列不能混用旧操作或定位');
      if (looksLikeInput(s.intent)) problem('导航动作不能代替输入，请拆分输入步骤');
    } else if (s.action) {
      const a = s.action;
      const coords = a.type === 'swipe' ? [a.x, a.y, a.x2, a.y2] : [a.x, a.y];
      if (!['tap', 'tapAt', 'swipe'].includes(a.type) || !coords.every(v => Number.isInteger(v) && v! >= 0)
          || (a.ms !== undefined && (!Number.isInteger(a.ms) || a.ms <= 0)) || s.input) problem('手势定义无效');
      if(opts.screen){
        const view=viewport(opts.screen);
        if(!view||!inside(view,a.x!,a.y!)||(a.type==='swipe'&&!inside(view,a.x2!,a.y2!)))problem('手势超出当前屏幕或分辨率不可用');
      }
    } else if (!s.assertOnly) {
      if (!s.input && looksLikeInput(s.intent)) problem('缺少 input 绑定');
      if (s.input?.before !== 'none') {
        if (s.visionOnly) problem('只有 vision 锚点，需探索');
        else if (!s.anchors.length) problem('无锚点，需探索');
        else if (s.anchors.some(a => !['text', 'desc', 'resource-id', 'vision'].includes(a.kind)
          || typeof a.value !== 'string' || !a.value.trim()
          || (a.index !== undefined && (!Number.isInteger(a.index) || a.index < 0)))) problem('锚点无效');
        if (s.fuzzy) problem('仅模糊匹配，需确认定位并显式绑定');
      }
    }
    if (!Array.isArray(s.assertions) || !s.assertions.every(validAssertion)) problem('断言无效');
    else if (!s.assertions.length && (s.assertOnly || !finalAssertions.length || flow.schemaVersion === 2)) problem('缺少步骤断言');
    if (s.timeoutMs !== undefined && (!Number.isFinite(s.timeoutMs) || s.timeoutMs <= 0)) problem('超时设置无效');
    const input = s.input;
    if (!input) continue;
    if (opts.noInput) problem('--no-input 禁止输入');
    if (/错误|无效/.test(s.intent) && /密码|验证码/.test(s.intent) && /^(payPwd|loginPwd|bankPwd|smsCode|captcha)$/i.test(input.ref ?? '')) {
      problem('负向用例不能引用正常凭据，请绑定专用测试数据');
    }
    if (input.before !== undefined && !['tap', 'none'].includes(input.before)) problem('输入前置动作无效');
    if (input.delayMs !== undefined && (!Number.isFinite(input.delayMs) || input.delayMs < 0)) problem('输入间隔无效');
    const value = input.value ?? (input.ref ? data[input.ref] : undefined);
    if (typeof value !== 'string' || !value || value.includes('*')) { problem('输入值未绑定或不可用'); continue; }
    if (input.type === 'text') continue;
    if (input.type !== 'secure' && input.type !== 'keypad') { problem('输入方式未支持'); continue; }
    const name = input.keyboard ?? (input.type === 'secure' ? 'pwd' : 'amount');
    const screens = opts.screen ? [opts.screen] : kbList().filter(t => t.app === flow.app && t.name === name).map(t => t.screen);
    if (!screens.some(screen => {
      const map = loadKb(flow.app, name, screen);
      return map && !invalidKeys(map,flow.app,name,screen,[...value]).length;
    })) problem('键盘表缺失或键位不完整');
  }
  return { errors, data };
}
