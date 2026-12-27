// 只在隔离合成库模拟维护方逐次核准，独占路径必须与本次操作一致。
export function approveRelease(plan, backup) {
  return {
    JELLYFISH_RELEASE_APPROVAL: 'release:admin:' + plan.digest + ':' + backup,
    JELLYFISH_RELEASE_BACKUP: backup,
  }
}
