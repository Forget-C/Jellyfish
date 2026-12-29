import assert from 'node:assert/strict'

/** 仅接受本机受控身份 API 和本轮隔离环境的授权文件。 */
export function isolatedFileEnvironment() {
  const { S12A_FRONT: web, S12A_API: baseURL, SYNTH_GRANTS: grants } = process.env
  assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
  assert.match(grants, /^(?:\/private)?\/tmp\/t\d{2}\.\w+\/grants\.json$/)
  return { web, baseURL, grants }
}
