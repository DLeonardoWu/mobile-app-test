// ADB 调用是同步的。隔离执行进程，让面板能持续读取进度和发出停止请求。
import { BatchError, runBatch, withDevice, type Selection } from './batch.ts';
import { deviceList } from './device.ts';
import { confirmRestore } from './sitRestore.ts';
import { SitStop } from './sitDevice.ts';

process.once('message', async (request: Selection|{restoreRunId:string}) => {
  let started = false;
  try {
    const devices = deviceList().devices.filter(d => d.state === 'device');
    if ('restoreRunId' in request) {
      if(devices.length!==1) throw new BatchError('请只连接一台已登记的 SIT 测试机，再核对原钱包。');
      const serial=devices[0].serial;
      await withDevice(serial,async()=>confirmRestore(request.restoreRunId,serial));
      process.send?.({confirmed:true});
      return;
    }
    if (devices.length !== 1) throw new BatchError('面板执行需要唯一在线设备，多设备请用命令行指定 --serial');
    await runBatch({ ...request, web: true }, devices[0].serial, b => {
      if (!started) {
        process.send?.({ batchId: b.batchId });
        started = true;
      }
    });
  } catch (e) {
    if (!started) process.send?.({ error: e instanceof BatchError || e instanceof SitStop ? e.message :
      'restoreRunId' in request ? '核对或归档异常，请刷新并检查原始记录。' : '批次启动失败' });
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect?.();
  }
});
