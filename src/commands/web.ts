// web 子命令：启动本地面板（阻塞直到 Ctrl+C）
import { once } from 'node:events';
import { startWeb } from '../web.ts';
import { EXIT } from '../exit.ts';

export async function webCmd(args: string[]): Promise<number> {
  const pIdx = args.indexOf('--port');
  const port = pIdx >= 0 ? Number(args[pIdx + 1]) : 8090;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.error('端口无效');
    return EXIT.USAGE;
  }
  const { url, server } = startWeb(port);
  try {
    await once(server, 'listening');
  } catch {
    console.error(`无法启动本地面板，请检查端口 ${port} 是否可用`);
    return EXIT.ENV;
  }
  console.log(`面板已启动: ${url}`);
  console.log('按 Ctrl+C 退出');
  await once(server, 'close');
  return EXIT.OK;
}
