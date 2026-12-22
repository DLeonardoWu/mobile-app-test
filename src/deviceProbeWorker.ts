import {probeDevices} from './deviceProbe.ts';

try { process.send?.(probeDevices()); }
catch { process.send?.({error:'设备检测失败，请核对 ADB 连接和本机测试数据。'}); }
finally { if(process.connected)process.disconnect?.(); }
