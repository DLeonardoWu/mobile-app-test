// ADB 调用是同步的。隔离执行进程，让面板能持续读取进度和发出停止请求。
import { BatchError, runBatch, type Selection } from './batch.ts';
import { deviceList } from './device.ts';

process.once('message', async (request: Selection) => {
  let started = false;
  try {
    const devices = deviceList().devices.filter(d => d.state === 'device');
    if (devices.length !== 1) throw new BatchError('面板执行需要唯一在线设备，多设备请用命令行指定 --serial');
    await runBatch({ ...request, web: true }, devices[0].serial, b => {
      if (!started) {
        process.send?.({ batchId: b.batchId });
        started = true;
      }
    });
  } catch (e) {
    if (!started) process.send?.({ error: e instanceof BatchError ? e.message : '批次启动失败' });
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect?.();
  }
});
