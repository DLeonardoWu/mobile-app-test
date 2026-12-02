// web 子命令：启动本地面板（阻塞，直到 Ctrl+C）
import { startWeb } from '../web.ts';
import { EXIT } from '../exit.ts';

export async function webCmd(args: string[]): Promise<number> {
  const pIdx = args.indexOf('--port');
  const port = pIdx >= 0 ? Number(args[pIdx + 1]) : 8090;
  if (!Number.isFinite(port) || port <= 0) {
    console.error('端口无效');
    return EXIT.USAGE;
  }
  const { url } = startWeb(port);
  console.log(`面板已启动: ${url}`);
  console.log('按 Ctrl+C 退出');
  // 保持进程存活（http server 已 listen，阻塞等待）
  return await new Promise<never>(() => {});
}
