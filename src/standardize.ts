// 标准化：执行前的第一道关卡。把一条用例对着资产库做可执行性预检——
// 缺前置/断言/未知意图就报出来，让执行方「停下问人」，而不是脑补。
// 反哺方向：资产库越丰富，这里能自动补的默认断言/前置越多，漏检越少。
import type { CaseFile } from './types.ts';
import { listFlows, loadFlow } from './assetlib.ts';
import { DataFileError, resolveDataRefs } from './data.ts';
import { kbList } from './kb.ts';

export interface StepCheck {
  id: string;
  intent: string; // ai 步骤原话（v1 直接用原话做意图，后续接模型做意图抽取/规范化）
  matched: boolean; // 意图是否在资产库里已有对应流程/元素
  knownAnchors: number;
  hasAssertion: boolean;
}

export interface StandardizeResult {
  ok: boolean;
  app: string;
  hasAssets: boolean;
  steps: StepCheck[];
  missing: string[]; // 必须补齐才能执行（缺前置/断言/未知意图）
  warnings: string[]; // 建议但非阻塞
}

export function standardizeCase(caseFile: CaseFile): StandardizeResult {
  const missing: string[] = [];
  const warnings: string[] = [];
  const app = caseFile.app;

  const flowIds = listFlows(app);
  const hasAssets = flowIds.length > 0;
  const knownIntents = new Set<string>();
  for (const fid of flowIds) {
    const flow = loadFlow(app, fid);
    if (!flow) continue;
    for (const s of flow.intent_steps) knownIntents.add(s.intent);
  }

  const steps: StepCheck[] = caseFile.steps.map((s) => {
    if ('ai' in s) {
      const intent = typeof s.ai === 'string' ? s.ai : (s.ai as string[]).join(' → ');
      const matched = knownIntents.has(intent);
      const hasAssertion = !!s.expect && s.expect.length > 0;
      return { id: s.id, intent, matched, knownAnchors: 0, hasAssertion };
    }
    return {
      id: s.id,
      intent: s.action,
      matched: true,
      knownAnchors: 0,
      hasAssertion: !!s.expect && s.expect.length > 0,
    };
  });

  if (!caseFile.preconditions || Object.keys(caseFile.preconditions).length === 0) {
    missing.push('用例缺少 preconditions（环境/账号/测试数据），不可复现，需补');
  }

  // 测试数据引用：@<id>.<field> 必须能在 data/testdata.yaml 里落地，否则不许开跑。
  const dataBlock = caseFile.preconditions?.data;
  if (dataBlock) {
    try {
      const { errors, resolved } = resolveDataRefs(dataBlock as Record<string, unknown>);
      for (const e of errors) {
        missing.push(`测试数据引用失效: data.${e.key} = "${e.ref}" —— ${e.message}`);
      }
      // 掩码值（如 0201****7281）只能给人看，不能拿去输入/断言。
      for (const [k, v] of Object.entries(resolved)) {
        if (v.includes('*')) {
          missing.push(`测试数据 data.${k} = "${v}" 是掩码，不能用于输入，需补完整值`);
        }
      }
      // 前置声明的安全键盘表必须真实存在：FLAG_SECURE 页连看图兜底都没有，漏了只能现场卡死。
      for (const [k, v] of Object.entries(resolved)) {
        if (/keyboard/i.test(k) && v) {
          const exists = kbList().some((t) => t.app === app && (v === t.name || v === `${t.name}@${t.screen}`));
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

  for (const st of steps) {
    if (!st.hasAssertion) {
      missing.push(`步骤 "${st.id}"（${st.intent}）缺少断言 expect，无法判定成功，需补`);
    }
    if (!st.matched && !hasAssets) {
      warnings.push(`app "${app}" 尚无资产库，步骤 "${st.id}" 将首次探索（先跑通再沉淀）`);
    } else if (!st.matched) {
      warnings.push(`步骤 "${st.id}"（${st.intent}）在资产库中无匹配，将走 VLM 探索`);
    }
  }

  return { ok: missing.length === 0, app, hasAssets, steps, missing, warnings };
}
