// S10b 单票按票号隔离服务。同票的第二条路径使用独立偏移量。
function server(ticket, offset = 0) {
  const port = 20002 + ticket * 100 + offset
  return { prefix: 's10b' + String(ticket).padStart(2, '0') + '-', port, apiPort: port + 1 }
}

const cancellationServer = { prefix: 's12b28-', port: 41228, apiPort: 51228 }
const batchTickets = {
  '--delete-input': { prefix: 's12b45-', port: 41245, apiPort: 51245 },
  '': 6, '--dynamic': 17, '--selection': 22, '--subset': 23, '--subset-ready': 23, '--usage': 24, '--queue': 26,
  '--lost-runs': 28, '--worker-restart': 29, '--external-unknown': 30, '--cancellation': 32,
  '--publication': 37, '--ownership': 42, '--queue-file': 67, '--target-exit': 68,
  '--cancel-file': cancellationServer, '--confirm-cancel-file': cancellationServer, '--stop-file': cancellationServer,
  '--batch-input': { prefix: 's12b56-', port: 41256, apiPort: 51256 },
  '--queue-race': { prefix: 's12b38-', port: 23842, apiPort: 23843 },
  '--takeover-file': { prefix: 's12b30-', port: 41230, apiPort: 51230 },
  '--archive-file': { prefix: 's12b27-', port: 41227, apiPort: 51227 },
  '--recover-file': { prefix: 's12b26-', port: 41226, apiPort: 51226 },
}

export function batchJourney(args) {
  const mode = args[0] ?? ''
  if (args.length > 1 || !Object.hasOwn(batchTickets, mode)) throw new Error('请选择单个批量制作场景')
  const targetExit = mode === '--target-exit' || mode === '--stop-file'
  const cancelFile = mode === '--cancel-file' ? 'accepted' : mode === '--confirm-cancel-file' ? 'confirmed' : null
  const recoverFile = mode === '--recover-file'
  const takeoverFile = mode === '--takeover-file'
  const archiveFile = takeoverFile || mode === '--archive-file'
  const queueFile = mode === '--delete-input' || ['--queue-race', '--batch-input'].includes(mode) || archiveFile || !!cancelFile || recoverFile || targetExit || mode === '--queue-file'
  const ownership = mode === '--ownership'
  const dynamic = mode === '--dynamic'
  return {
    queueRace: ['--queue-race', '--batch-input'].includes(mode), takeoverFile, archiveFile, cancelFile,
    server: typeof batchTickets[mode] === 'number' ? server(batchTickets[mode], mode === '--subset-ready' ? 10 : 0) : batchTickets[mode],
    recoverFile, selection: !!mode && !dynamic, dynamic,
    usage: mode === '--usage', subset: mode === '--subset' || mode === '--subset-ready', readyBeforeConfirm: mode === '--subset-ready', lostRuns: mode === '--lost-runs',
    restart: mode === '--worker-restart', external: mode === '--external-unknown', cancellation: mode === '--cancellation',
    queue: queueFile || mode === '--queue', queueFile, targetExit, ownership, publication: ownership || mode === '--publication',
  }
}

// 仅登记制作旅程。旧版分镜与交付入口仍由 planShot 按原参数启动。
const shotTickets = {
  'paired-video': server(1),
  'produce-still': server(2),
  'lost-delivery': server(8),
  'produce-stunt': server(9),
  'produce-subjects': server(10),
  'produce-subjects distinct': server(10, 10),
  'rename-references': server(18),
  'effective-settings': server(19),
  'video-omissions': server(20),
  'check-bridge': server(20, 3),
  'paired-video compare-entries': server(21),
  'produce-still compare-entries': server(21, 3),
  'save-first=single': server(25),
  'save-first=control': server(25, 3),
  'paired-video race-card': server(27),
  'paired-video archive-recovery': server(31),
  'produce-still archive-recovery': server(31, 3),
  'manual-seven': server(33),
  'pending-frame': server(34),
  'frame-versions': server(35),
  'frame-versions assistant-handoff': server(35),
  'frame-versions file-versions': { prefix: 's12b24-', port: 41224, apiPort: 51224 },
  'frame-versions file-versions file-race': { prefix: 's12b37-', port: 41237, apiPort: 51237 },
  'replace-frame': server(36),
  'actual-continuity': server(38),
  'redeliver-trial': server(39),
  'produce-still file-candidates': { prefix: 's12b21-', port: 41221, apiPort: 51221 },
  'produce-still file-result-items file-report': { prefix: 's12b41-', port: 41241, apiPort: 51241 },
  'produce-still file-result-items': { prefix: 's12b20-', port: 41220, apiPort: 51220 },
  'produce-still compare-position': server(44),
  'five-versions': server(45),
  'sync-selection': server(46),
  'official-range file-picks': { prefix: 's12b22-', port: 41222, apiPort: 51222 },
  'official-whole file-picks': { prefix: 's12b22-', port: 41222, apiPort: 51222 },
  'official-range': server(47),
  'official-whole': server(47, 10),
  'paired-playback': server(48),
  'paired-video review-media': server(49),
  'original-bytes': server(51),
  'paired-updates': server(54),
  'five-versions history-check': server(55),
  'five-versions history-check file-impacts': { prefix: 's12b42-', port: 41242, apiPort: 51242 },
  'five-versions history-check file-impacts eligibility': { prefix: 's12b43-', port: 41243, apiPort: 51243 },
  'five-versions history-check file-impacts delete-report': { prefix: 's12b47-', port: 41247, apiPort: 51247 },
  'five-versions history-check file-impacts delete-report recheck': { prefix: 's12b48-', port: 41248, apiPort: 51248 },
  'five-versions history-check file-impacts batch-review': { prefix: 's12b53-', port: 41253, apiPort: 51253 },
  'five-versions history-check file-impacts batch-review batch-changes': { prefix: 's12b56-', port: 41256, apiPort: 51256 },
  'five-versions history-check file-impacts batch-review accept-batch': { prefix: 's12b55-', port: 41255, apiPort: 51255 },
  'five-versions history-check file-impacts batch-review layout-matrix': { prefix: 's12b67-', port: 41267, apiPort: 51267 },
  'five-versions history-check file-impacts batch-review replay-batch': { prefix: 's12b57-', port: 41257, apiPort: 51257 },
  'five-versions history-check file-impacts batch-review mixed-recovery': { prefix: 's12b66-', port: 41266, apiPort: 51266 },
  'five-versions history-check file-impacts batch-review estimates': { prefix: 's12b54-', port: 41254, apiPort: 51254 },
  'five-versions history-check delete-output': { prefix: 's12b44-', port: 41244, apiPort: 51244 },
  'five-versions history-check delete-note': { prefix: 's12b46-', port: 41246, apiPort: 51246 },
  'five-versions history-check replace-check': server(56),
  'five-versions derived-media': { prefix: 's12b49-', port: 41249, apiPort: 51249 },
  'five-versions segment-check': server(57),
  'five-versions judgment-check': server(58),
  'five-versions judgment-check optimize-check': server(59),
  'five-versions judgment-check redo-check': server(60),
  'protect-segments': server(61),
  'retry-conflict': server(63),
  'paired-video access-check': server(64),
  'paired-video after-access': server(65),
  'original-race': server(66),
  'reopen-production': server(69),
  'corridor-first desktop-production': server(70),
  'desktop-production': server(70),
  'narrow-production': server(71),
  'corridor-first': server(72),
  'corridor-first assistant-corridor': server(72, 80),
  'resume-resegment': server(75),
  'resume-resegment assistant-handoff': server(75, 81),
}

const names = Object.keys(shotTickets).map(entry => entry.split(' '))
export function shotJourney(args) {
  const flags = args.map(arg => arg.replace(/^--/, ''))
  if (flags.includes('narrow-delivery') && flags.some(flag => flag.startsWith('delivery-layout=')) &&
      flags.every(flag => ['narrow-delivery', 'touch', 'second-lane'].includes(flag) || flag.startsWith('delivery-layout='))) return server(71)
  const match = names.find(set => set.length === flags.length && set.every(flag => flags.includes(flag)))
  if (match) return shotTickets[match.join(' ')]
  if (flags.some(flag => names.some(set => set.includes(flag)) || flag.startsWith('save-first=') || flag === 'narrow-delivery'))
    throw new Error('制作场景或前置条件不匹配 ' + args.join(' '))
  return {}
}

// 验收与连续性使用不同受控提供方。先核定唯一旅程再启动，避免错误参数留下监听端口。
export async function prepareShotJourney(args) {
  const server = shotJourney(args)
  const compactProduction = args.includes('--narrow-production')
  const corridor = compactProduction || args.includes('--desktop-production') || args.includes('--corridor-first')
  const fiveVersions = corridor || args.includes('--five-versions')
  const frameVersions = fiveVersions || args.includes('--sync-selection') || args.includes('--frame-versions')
  const manualSeven = (!corridor && frameVersions) ||
    ['--manual-seven', '--reopen-production', '--original-bytes', '--actual-continuity', '--replace-frame'].some(arg => args.includes(arg))
  const optimize = (corridor || args.includes('--optimize-check')) &&
    await (await import('./optimizeCheck.mjs')).fixture(server.port + 2)
  const continuity = args.includes('--actual-continuity') && await (await import('./actualContinuity.mjs')).fixture()
  const recovery = args.includes('--resume-resegment') && args.includes('--assistant-handoff') &&
    await (await import('./resumeSegments.mjs')).recoveryAssistant()
  const provider = optimize || continuity || recovery
  const env = {
    ...(provider && { CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url }),
    ...(continuity && { CANVAS_ASSISTANT_FRAME: '1' }),
    ...((optimize || args.includes('--judgment-check')) && { CANVAS_JUDGMENT_CHECK: '1' }),
    ...(args.includes('--redo-check') && { CANVAS_REDO_CHECK: '1' }),
  }
  return { server, compactProduction, corridor, fiveVersions, frameVersions, manualSeven, continuity, env,
    close() { if (provider) provider.close() } }
}
