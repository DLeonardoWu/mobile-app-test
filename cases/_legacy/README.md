# _legacy —— 早期练手用例（不参与统计）

这些用例是项目启动时用**系统 App**（联系人 / 设置）在模拟器上验证框架通路用的，
与数字人民币业务无关；\mtest report cases\ 只扫 \cases/*.case.yaml\（非递归），
所以放在子目录里既不丢历史、也不污染业务用例统计。

| 用例 | 用途 |
|---|---|
| contacts-001 | 新建联系人并校验出现在列表（com.android.contacts） |
| settings-002 | 打开设置进入已连接设备页（com.android.settings，早期 trace 编译用） |
| settings-003 | 自然语言：进入已连接设备页面 |
| settings-004 | 多步：进入已连接设备再返回首页 |
| invalid-001 | 坏样例：schema 校验必失败，用于验证报错路径 |
