// 退出码是契约：与 uisk 对齐，便于同一套 CI 集成。
// 0 通过 / 1 用例或断言失败 / 2 输入或 Schema 错误 / 3 环境问题 / 4 资产未验证或被策略阻止 / 5 内部异常
export const EXIT = {
  OK: 0,
  FAIL: 1,
  USAGE: 2,
  ENV: 3,
  POLICY: 4,
  INTERNAL: 5,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
