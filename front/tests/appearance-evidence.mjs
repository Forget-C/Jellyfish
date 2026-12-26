/** 每个受控旅程按行输出任务、文件和提供方实收，方便同版验收逐次对照。 */
export function recordEvidence(data) {
  process.stdout.write(JSON.stringify(data) + '\n')
}
