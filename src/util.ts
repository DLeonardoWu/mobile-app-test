// 公共工具：which（PATH 查找）与 runCmd（子进程执行，容错）。
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const EXT =
  process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase())
    : [''];

export function which(name: string): string | null {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of EXT) {
      const p = join(dir, name + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

export interface RunCmdResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface RunCmdRawResult {
  ok: boolean;
  buffer: Buffer;
  error?: string;
}

// 二进制输出（截图）用：stdout 以 Buffer 返回，不做 utf8 解码
export function runCmdRaw(cmd: string, args: string[], opts?: { timeoutMs?: number }): RunCmdRawResult {
  try {
    let exe = cmd;
    let argv = args;
    if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(cmd)) {
      exe = process.env.ComSpec || 'cmd.exe';
      argv = ['/c', cmd, ...args];
    }
    const r = spawnSync(exe, argv, {
      timeout: opts?.timeoutMs ?? 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 20 * 1024 * 1024,
    });
    if (r.error) return { ok: false, buffer: Buffer.alloc(0), error: (r.error as Error).message };
    return { ok: r.status === 0, buffer: (r.stdout as Buffer) ?? Buffer.alloc(0) };
  } catch (e) {
    return { ok: false, buffer: Buffer.alloc(0), error: (e as Error).message };
  }
}

export function runCmd(cmd: string, args: string[], opts?: { cwd?: string; timeoutMs?: number }): RunCmdResult {
  try {
    // Windows：spawnSync 无法直接执行 .bat/.cmd（EINVAL），必须经 cmd.exe /c 包装。
    // maestro 在 Windows 上就是 maestro.bat，不处理这条 verify/run 全跑不起来。
    let exe = cmd;
    let argv = args;
    if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(cmd)) {
      exe = process.env.ComSpec || 'cmd.exe';
      argv = ['/c', cmd, ...args];
    }
    const r = spawnSync(exe, argv, {
      encoding: 'utf8',
      timeout: opts?.timeoutMs ?? 30000,
      cwd: opts?.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // spawnSync 对「命令不存在」不抛异常，而是把错误放进 result.error —— 必须显式带出
    if (r.error) return { ok: false, code: null, stdout: '', stderr: '', error: (r.error as Error).message };
    return { ok: r.status === 0, code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  } catch (e) {
    return { ok: false, code: null, stdout: '', stderr: '', error: (e as Error).message };
  }
}
