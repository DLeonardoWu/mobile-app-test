import {knowledge,mismatch,type Knowledge} from './knowledge.ts';
import { sitErrors, sitSpec } from './sitPlan.ts';
import { readBatch } from './readBatch.ts';
// 标准化：执行前的第一道关卡。把一条用例对着资产库做可执行性预检——
// 缺前置/断言/引用失效/键盘表缺失就报出来，让执行方「停下问人」，而不是脑补。
// v2：不再用「意图字符串是否出现在某个流程里」自证；改成「这一步在页面资产里有没有可用锚点」。
import type { CaseFile } from './types.ts';
import { listFlows, loadFlow, normalizeIntent, resolveIntent, type FlowAsset } from './assetlib.ts';
import { DataFileError, resolveDataRefs } from './data.ts';
import { checkReplay, looksLikeInput } from './preflight.ts';
import { planReplay } from './replay.ts';
import { kbList } from './kb.ts';

export interface StepCheck {
  id: string;
  intent: string; // ai 步骤原话（v1 直接用原话做意图，后续接模型做意图抽取/规范化）
  matched: boolean; // 在页面资产里能找到至少一个可回放锚点
  actionCount?: number;
  knownAnchors: number; // 候选锚点数量（按稳定性排序后的条数）
  page?: string; // 命中的页面
  visionOnly: boolean; // 只有 vision 锚点：回放无法自动定位
  hasAssertion: boolean;
  needsInput: boolean;
  inputBound: boolean;
}

export interface StandardizeResult {
  knowledge?:Knowledge;
  ok: boolean;
  app: string;
  hasAssets: boolean;
  replayReady: boolean;
  replayErrors: string[];
  flow?: string;
  steps: StepCheck[];
  missing: string[]; // 必须补齐才能执行（缺前置/断言/引用失效/键盘表缺失）
  warnings: string[]; // 建议但非阻塞（无锚点/输入未绑定/vision-only）
}

const TABLE_RE = /^([A-Za-z0-9._-]+)@(\d{3,4}x\d{3,4})$/;

export function standardizeCase(caseFile: CaseFile): StandardizeResult {
  return readBatch(() => {
    const result=buildStandardizeCase(caseFile);
    const text=[caseFile.title,...caseFile.steps.map(s=>'ai' in s?s.ai:s.id)].join(' ');
    const k=knowledge(caseFile.app,{id:caseFile.id,text});
    const gap=!result.flow&&mismatch(k,text);
    const errors=[...k.errors,...(gap?[gap]:[])];
    return {...result,knowledge:k,ok:result.ok&&!errors.length,replayReady:result.replayReady&&!errors.length,
      missing:[...new Set([...result.missing,...errors])],replayErrors:[...new Set([...result.replayErrors,...errors])]};
  });
}

function buildStandardizeCase(caseFile: CaseFile): StandardizeResult {
  const missing: string[] = [];
  const warnings: string[] = [];
  const app = caseFile.app;

  const flowIds = listFlows(app);
  const hasAssets = flowIds.length > 0;

  // 同一 id 的流程资产优先：它的 pages 限定锚点搜索范围，也决定输入绑定是否存在。
  const flow: FlowAsset | null = loadFlow(app, caseFile.id);
  const preset = sitSpec(app,caseFile.id);
  if (preset) {
    const errors = sitErrors(caseFile, flow);
    return {ok:!errors.length,app,hasAssets,flow:flow?.id,missing:errors,warnings:[],replayReady:!errors.length,replayErrors:errors,
      steps:preset.steps.map(([id,intent])=>({id,intent,matched:!errors.length,knownAnchors:0,visionOnly:false,
        hasAssertion:true,needsInput:true,inputBound:true}))};
  }
  const pagesHint = flow?.pages;

  if (!flow) warnings.push(`流程资产 ${caseFile.id} 尚未登记（先 mtest asset import/sync --case），当前按页面资产全量匹配`);

  const anchorUse = new Map<string, string>();
  const dupWarnings: string[] = [];
  const plan = planReplay(app, caseFile.id);
  const steps: StepCheck[] = caseFile.steps.map((s, i) => {
    const intent = 'ai' in s
      ? (typeof s.ai === 'string' ? s.ai : (s.ai as string[]).join(' → '))
      : s.action;
    const hasAssertion = ('action' in s && s.action === 'assert') || !!s.expect?.length;
    // 按意图对齐流程步骤（不能按序号：用例与流程的步数可能不同）
    const norm = normalizeIntent(intent);
    const flowStep = flow?.intent_steps.find((fs) => normalizeIntent(fs.intent) === norm);
    const needsInput = 'ai' in s && looksLikeInput(intent);
    const inputBound = !!flowStep?.input;

    if ('ai' in s && s.toPage) {
      const path = plan.ok ? plan.steps[i]?.path : undefined;
      return { id:s.id, intent, matched:!!path, actionCount: path?.flatMap(link => link.actions).length,
        knownAnchors:0, page:s.toPage, visionOnly:false, hasAssertion, needsInput, inputBound };
    }
    if (flowStep?.actions?.length || !('ai' in s)) {
      if (flowStep?.actions?.length) return {
        id: s.id, intent, matched: true, actionCount: flowStep.actions.length,
        knownAnchors: 0, visionOnly: false, hasAssertion, needsInput, inputBound,
      };
      return { id: s.id, intent, matched: true, knownAnchors: 0, visionOnly: false, hasAssertion, needsInput, inputBound };
    }

    const hit = resolveIntent(app, intent, flowStep?.page ? [flowStep.page] : pagesHint);
    const inputOnly = flowStep?.input?.before === 'none'; // 盲点密码：键盘已开，不需要点锚点
    const all = flowStep?.anchors?.length ? flowStep.anchors : (hit?.anchors ?? []);
    // 只失败过、从没命中过的锚点不算「可执行」——它已经被证伪了。
    const anchors = all.filter((a) => a.hits > 0 || a.misses === 0);
    const visionOnly = anchors.length > 0 && anchors.every((a) => a.kind === 'vision');
    for (const a of anchors) {
      if (a.kind === 'vision') continue;
      const key = `${a.kind}|${a.value}|${a.index ?? 0}`;
      const prev = anchorUse.get(key);
      if (prev) dupWarnings.push(`步骤 "${s.id}" 与 "${prev}" 共用同一锚点 ${a.kind}="${a.value}"（同名元素歧义，回放可能点错）`);
      else anchorUse.set(key, s.id);
    }
    return {
      id: s.id,
      intent,
      matched: anchors.length > 0 || inputOnly,
      knownAnchors: anchors.length,
      page: flowStep?.page ?? hit?.page,
      visionOnly,
      hasAssertion,
      needsInput,
      inputBound,
    };
  });

  if (!caseFile.preconditions || Object.keys(caseFile.preconditions).length === 0) {
    missing.push('用例缺少 preconditions（环境/账号/测试数据），不可复现，需补');
  }

  // 测试数据引用：@<id>.<field> 必须能在 data/testdata.yaml 里落地，否则不许开跑。
  const dataBlock = caseFile.preconditions?.data;
  if (dataBlock) {
    try {
      const { errors, resolved } = resolveDataRefs(dataBlock as Record<string, unknown>, app);
      for (const e of errors) {
        missing.push(`测试数据引用失效: data.${e.key} = "${e.ref}" —— ${e.message}`);
      }
      // 掩码值（如 0201****7281）只能给人看，不能拿去输入/断言。
      for (const [k, v] of Object.entries(resolved)) {
        if (v.includes('*')) {
          missing.push(`测试数据 data.${k} = "${v}" 是掩码，不能用于输入，需补完整值`);
        }
      }
      // 任何形如 name@1080x2376 的值都是安全键盘表引用，必须真实存在。
      const tables = kbList().filter((t) => t.app === app);
      for (const [k, v] of Object.entries(resolved)) {
        const m = TABLE_RE.exec(v);
        if (m) {
          const exists = tables.some((t) => t.name === m[1] && t.screen === m[2]);
          if (!exists) {
            missing.push(`测试数据 data.${k} = "${v}" 指向的安全键盘表不存在（assets/kb/${app}/${v}.yaml）`);
          }
          continue;
        }
        if (/keyboard/i.test(k) && v) {
          const exists = tables.some((t) => v === t.name || v === `${t.name}@${t.screen}`);
          if (!exists) {
            missing.push(`测试数据 data.${k} = "${v}" 指向的安全键盘表不存在（assets/kb/${app}/${v}@*.yaml）`);
          }
        }
      }
      if (!errors.length && Object.keys(dataBlock).length > 0) {
        warnings.push(`测试数据已从库解析 ${Object.keys(resolved).length} 项`);
      }
    } catch (e) {
      const msg = e instanceof DataFileError ? e.message : `测试数据库读取失败：${(e as Error).message}`;
      missing.push(msg);
    }
  }

  // 流程绑定的输入（secure/keypad）先检查是否登记，运行时核对实际设备分辨率。
  if (flow) {
    const tables = kbList().filter((t) => t.app === app);
    for (const st of flow.intent_steps) {
      const inp = st.input;
      if (!inp || (inp.type !== 'secure' && inp.type !== 'keypad')) continue;
      const name = inp.keyboard ?? (inp.type === 'secure' ? 'pwd' : 'amount');
      const exists = tables.some((t) => t.name === name);
      if (!exists) {
        missing.push(`步骤「${st.intent}」的 ${inp.type} 输入需要键盘表 ${name}（不存在，先 mtest kb set 校准）`);
      }
    }
  }

  warnings.push(...dupWarnings);

  for (const st of steps) {
    if (!st.hasAssertion) {
      missing.push(`步骤 "${st.id}"（${st.intent}）缺少断言 expect，无法判定成功，需补`);
    }
    if (!st.matched && !hasAssets) {
      warnings.push(`app "${app}" 尚无资产库，步骤 "${st.id}" 将首次探索（先跑通再沉淀）`);
    } else if (!st.matched) {
      warnings.push(`步骤 "${st.id}"（${st.intent}）没有可用锚点，需先探索`);
    } else if (st.visionOnly) {
      warnings.push(`步骤 "${st.id}"（${st.intent}）只有 vision 锚点，回放无法自动定位（需补 id/text/desc）`);
    }
    if (st.needsInput && !st.inputBound) {
      warnings.push(`步骤 "${st.id}"（${st.intent}）像输入动作但没有 input 绑定，回放会 blocked（不会假绿）`);
    }
  }

  const replayErrors = [...new Set([...missing, ...checkReplay(plan, { source: caseFile }).errors])];
  return { ok: !missing.length, app, hasAssets, flow: flow?.id, steps, missing, warnings,
    replayReady: !replayErrors.length, replayErrors };
}
