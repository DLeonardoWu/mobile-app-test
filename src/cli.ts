// mtest CLI —— 「DSH 原生 + 语义资产」架构。
// 设备交互是 agent 的手（device），语义驱动由 agent 自己的视觉+推理完成，
// 资产库负责沉淀与反哺（standardize / sediment / replay / asset）。
import { EXIT } from './exit.ts';
import { runDoctor } from './doctor.ts';
import { deviceCmd } from './commands/device.ts';
import { standardizeCmd } from './commands/standardize.ts';
import { sedimentCmd } from './commands/sediment.ts';
import { replayCmd } from './commands/replay.ts';
import { assetCmd } from './commands/asset.ts';
import { reportCases, reportList, reportShow } from './commands/report.ts';
import { webCmd } from './commands/web.ts';
import { kbCmd } from './commands/kb.ts';
import { secureInputCmd } from './commands/secure-input.ts';
import { recordCmd } from './commands/record.ts';
import { issueCmd } from './commands/issue.ts';
import { contextCmd } from './commands/context.ts';
import { dataCmd } from './commands/data.ts';

const USAGE = `mtest — 手机端 AI 测试（DSH 原生 + 语义资产）

用法: mtest [--json] <command> [args]

命令:
  doctor                              环境自检（adb / 设备 / 模型）
  device list <serial>                列设备
  device shot <serial> --out <png>    截图（agent 用 read_image 看）
  device tap <serial> --x <n> --y <n> 点击
  device input <serial> --text <s>    输入文本
  device find <serial> --kind <text|id|desc> --value <v>  按锚点找元素 → 输出 x y
  device props <serial>               读系统 props
  device dump <serial> [--out <xml>]  读界面层级
  device reset <serial> --pkg <pkg>   清 app 数据（新会话）
  standardize <case.yaml>             执行前预检：缺前置/断言/匹配不到资产就停下
  sediment observation --app <pkg> --flow <id> --result pass|fail [--note]
  sediment anchor --app <pkg> --page <p> --intent <语义> --kind <k> --value <v> [--miss]
  replay plan --app <pkg> --flow <id> 从资产库生成重放计划
  asset list --app <pkg>              列资产（流程/页面）
  asset import --case <case.yaml>     用例登记为流程资产
  asset show --app <pkg> --flow <id> | --page <p>
  report list | report cases          证据包（cases 按用例归纳）
  report show <runId>                 单次执行的步骤级详情
  kb list|show|set                    安全键盘坐标表（FLAG_SECURE 密码框校准）
  secure-input --app --keyboard --text 安全键盘坐标盲点输入（绕过防注入）
  record start|step|finish             步骤级测试记录（每步截图+状态）
  issue add|list --app <pkg>           已知坑 / bad cases（带作用域，可按需加载）
  context --app <pkg> --flow <id>      组装该流程的最小上下文包（流程+页面+键盘+相关坑）
  data list|get|tags|lint              测试数据（带标签，按需取用 / 整库自检）
  web --port 8090                     本地面板（用例/资产/报告/实时屏幕）

退出码: 0 通过 | 1 用例失败 | 2 输入/Schema 错误 | 3 环境问题 | 4 策略阻止 | 5 内部异常
`;

function usage(): number {
  console.log(USAGE);
  return EXIT.OK;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const args = argv.filter((a) => a !== '--json');
  const cmd = args[0];

  if (!cmd || cmd === '--help' || cmd === 'help' || cmd === '-h') return usage();

  try {
    switch (cmd) {
      case 'doctor': {
        const { items, ready } = runDoctor();
        if (json) console.log(JSON.stringify({ ok: ready, items }, null, 2));
        else for (const it of items) console.log(`${it.status === 'ok' ? '✓' : it.status === 'warn' ? '⚠' : '✗'} ${it.name.padEnd(14)} ${it.detail}`);
        return ready ? EXIT.OK : EXIT.ENV;
      }
      case 'device':
        return deviceCmd(args, json);
      case 'standardize':
        return standardizeCmd(args, json);
      case 'sediment':
        return sedimentCmd(args, json);
      case 'replay':
        return replayCmd(args, json);
      case 'asset':
        return assetCmd(args, json);
      case 'report': {
        const sub = args[1];
        if (sub === 'list') return reportList(json);
        if (sub === 'cases') return reportCases(json);
        if (sub === 'show') {
          if (!args[2]) { console.error('用法: mtest report show <runId>'); return EXIT.USAGE; }
          return reportShow(args[2], json);
        }
        console.error('用法: mtest report <list|cases|show> ...');
        return EXIT.USAGE;
      }
      case 'web':
        return webCmd(args);
      case 'kb':
        return kbCmd(args, json);
      case 'secure-input':
        return secureInputCmd(args, json);
      case 'record':
        return recordCmd(args, json);
      case 'issue':
        return issueCmd(args, json);
      case 'context':
        return contextCmd(args, json);
      case 'data':
        return dataCmd(args, json);
      default:
        console.error(`未知命令: ${cmd}`);
        return EXIT.USAGE;
    }
  } catch (e) {
    if (json) console.log(JSON.stringify({ ok: false, error: (e as Error).message }, null, 2));
    else console.error(`✗ 内部异常: ${(e as Error).message}`);
    return EXIT.INTERNAL;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(`✗ 启动失败: ${(e as Error).message}`);
    process.exit(EXIT.INTERNAL);
  });
