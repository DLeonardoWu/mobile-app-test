// mtest CLI 入口。命令面与退出码契约对齐 uisk：
// 0 通过 / 1 用例或断言失败 / 2 输入或 Schema 错误 / 3 环境问题 / 4 资产未验证 / 5 内部异常
import { EXIT } from './exit.ts';
import { runDoctor } from './doctor.ts';
import { caseLint, caseCompile, caseCompileTrace } from './commands/case.ts';
import { scriptList, scriptShow, scriptLint, scriptVerify, scriptPromote, runOne } from './commands/script.ts';
import { deviceCmd } from './commands/device.ts';
import { exploreCmd } from './commands/explore.ts';
import { reportList, reportShow } from './commands/report.ts';
import { webCmd } from './commands/web.ts';
import { healCmd } from './commands/heal.ts';

const USAGE = `mtest — 手机端 AI 测试 CLI（v0.1，P0 骨架）

用法: mtest [--json] <command> [args]

命令:
  doctor                  环境自检（node/adb/java/maestro/设备/模型）
  case lint <file>        用例静态校验（无坐标/无 sleep/断言齐全/变量声明齐全）
  case compile <file>     [--out <dir>]  把确定性步骤编译成 Maestro flow.yaml
  case compile --from <trace.yaml> [--out <dir>]  轨迹 → 确定性用例 → Maestro
  script list             列出所有资产与状态
  script show <id>        查看资产详情（asset.json）
  script lint <id>        资产校验（ratio ≥ 0.8 / flow 存在）
  script verify <id> --repeat N   多轮新会话独立回放（需 Maestro）
  script promote <id> --reviewed-by <name>   达门槛晋级 verified
  run <id>                执行 verified 资产（需 Maestro）
  (待接入) explore / heal / report

退出码: 0 通过 | 1 用例失败 | 2 输入/Schema 错误 | 3 环境问题 | 4 策略阻止 | 5 内部异常

全局: --json 输出机器可读 JSON（读 JSON，不要抓文本）
`;

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const args = argv.filter((a) => a !== '--json');

  const cmd = args[0];
  if (!cmd || cmd === '--help' || cmd === 'help' || cmd === '-h') {
    console.log(USAGE);
    return EXIT.OK;
  }

  try {
    switch (cmd) {
      case 'doctor': {
        const { items, ready } = runDoctor();
        if (json) console.log(JSON.stringify({ ok: ready, ready, items }, null, 2));
        else for (const it of items) console.log(`${statusIcon(it.status)} ${it.name.padEnd(16)} ${it.detail}`);
        return ready ? EXIT.OK : EXIT.ENV;
      }
      case 'case': {
        const sub = args[1];
        if (sub === 'lint') {
          if (!args[2]) { console.error('用法: mtest case lint <file>'); return EXIT.USAGE; }
          return caseLint(args[2], json);
        }
        if (sub === 'compile') {
          const outIdx = args.indexOf('--out');
          const outDir = outIdx >= 0 ? args[outIdx + 1] : undefined;
          const fromIdx = args.indexOf('--from');
          if (fromIdx >= 0) {
            const traceFile = args[fromIdx + 1];
            if (!traceFile) { console.error('用法: mtest case compile --from <trace.yaml> [--out <dir>]'); return EXIT.USAGE; }
            return caseCompileTrace(traceFile, outDir, json);
          }
          if (!args[2]) { console.error('用法: mtest case compile <file> [--out <dir>]'); return EXIT.USAGE; }
          return caseCompile(args[2], outDir, json);
        }
        console.error(`未知 case 子命令: ${sub ?? '(空)'}`);
        return EXIT.USAGE;
      }
      case 'script': {
        const sub = args[1];
        switch (sub) {
          case 'list':
            return scriptList(json);
          case 'show':
            if (!args[2]) { console.error('用法: mtest script show <id>'); return EXIT.USAGE; }
            return scriptShow(args[2], json);
          case 'lint':
            if (!args[2]) { console.error('用法: mtest script lint <id>'); return EXIT.USAGE; }
            return scriptLint(args[2], json);
          case 'verify': {
            if (!args[2]) { console.error('用法: mtest script verify <id> [--repeat N]'); return EXIT.USAGE; }
            const rIdx = args.indexOf('--repeat');
            const repeat = rIdx >= 0 ? Number(args[rIdx + 1]) : 3;
            return scriptVerify(args[2], Number.isFinite(repeat) ? repeat : 3, json);
          }
          case 'promote': {
            if (!args[2]) { console.error('用法: mtest script promote <id> --reviewed-by <name>'); return EXIT.USAGE; }
            const rbIdx = args.indexOf('--reviewed-by');
            const reviewedBy = rbIdx >= 0 ? args[rbIdx + 1] : '';
            return scriptPromote(args[2], reviewedBy, json);
          }
          default:
            console.error(`未知 script 子命令: ${sub ?? '(空)'}`);
            return EXIT.USAGE;
        }
      }
      case 'run':
        if (!args[1]) { console.error('用法: mtest run <id>'); return EXIT.USAGE; }
        return runOne(args[1], json);
      case 'device':
        return deviceCmd(args, json);
      case 'explore':
        return exploreCmd(args, json);
      case 'report': {
        const sub = args[1];
        if (sub === 'list') return reportList(json);
        if (sub === 'show') {
          if (!args[2]) { console.error('用法: mtest report show <runId>'); return EXIT.USAGE; }
          return reportShow(args[2], json);
        }
        console.error('用法: mtest report <list|show> ...');
        return EXIT.USAGE;
      }
      case 'web':
        return webCmd(args);
      case 'heal':
        return healCmd(args, json);
      default:
        console.error(`未知命令: ${cmd}`);
        return EXIT.USAGE;
    }
  } catch (e) {
    if (json) console.log(JSON.stringify({ ok: false, error: (e as Error).message, stack: (e as Error).stack }, null, 2));
    else console.error(`✗ 内部异常: ${(e as Error).message}`);
    return EXIT.INTERNAL;
  }
}

function statusIcon(s: string): string {
  return s === 'ok' ? '✓' : s === 'warn' ? '⚠' : '✗';
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(`✗ 内部异常: ${(e as Error).message}`);
    process.exit(EXIT.INTERNAL);
  });
