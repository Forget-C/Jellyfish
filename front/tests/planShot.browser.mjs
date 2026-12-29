import { moveCanvasCard, openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { deliveryLayout } from './deliveryLayout.mjs'
import { replay, verifyReplay } from './planReplay.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rm, rename } from 'node:fs/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const basisCheck = process.argv.includes('--shot-basis')
const sources = process.argv.includes('--deliver-sources')
const matrixCases = process.argv.find(arg => arg.startsWith('--delivery-layout='))?.split('=')[1].split(';')
const compactProduction = process.argv.includes('--narrow-production')
const touch = !!matrixCases && process.argv.includes('--touch')
const lane = (process.argv.includes('--second-lane') ? 100 : 0) + Number(touch)
const navigation = !!matrixCases || process.argv.includes('--navigation')
const placement = navigation || process.argv.includes('--placement')
const supplement = placement || process.argv.includes('--supplement')
const renameReferences = process.argv.includes('--rename-references')
const videoOmissions = process.argv.includes('--video-omissions')
const produceSubjects = videoOmissions || renameReferences || process.argv.includes('--produce-subjects')
const distinct = videoOmissions || renameReferences || produceSubjects && process.argv.includes('--distinct')
const subjects = produceSubjects || process.argv.includes('--deliver-subjects')
const swap = process.argv.includes('--swap-stunt')
const multi = swap || subjects || process.argv.includes('--deliver-multi')
const resumeSegments = process.argv.includes('--resume-resegment')
const protectSegments = resumeSegments || process.argv.includes('--protect-segments')
const detachSegments = protectSegments || process.argv.includes('--detach-segments')
const resegment = detachSegments || process.argv.includes('--resegment')
const undoDelivery = process.argv.includes('--undo-delivery')
const jointConfig = process.argv.includes('--joint-config')
const redeliverTrial = process.argv.includes('--redeliver-trial')
const resolveConfig = redeliverTrial || undoDelivery || jointConfig || resegment || process.argv.includes('--resolve-config')
const updateConfig = resolveConfig || process.argv.includes('--update-config')
const jointReview = process.argv.includes('--joint-review')
const retryConflict = process.argv.includes('--retry-conflict')
const stalePreview = retryConflict || process.argv.includes('--stale-preview')
const replacePrompt = stalePreview || jointReview || process.argv.includes('--replace-prompt')
const fillPrompt = replacePrompt || process.argv.includes('--fill-prompt')
const impact = process.argv.includes('--input-impact')
const raceCard = process.argv.includes('--race-card')
const compareEntries = raceCard || process.argv.includes('--compare-entries')
const effectiveSettings = process.argv.includes('--effective-settings')
const desktop = process.argv.includes('--desktop-production')
const corridor = compactProduction || desktop || process.argv.includes('--corridor-first')
const joint = corridor ? '第三声已落，尚未转身，保持姿态，不多敲或提前转身' : '第三声已落，尚未转身'
const produceStunt = corridor || effectiveSettings || process.argv.includes('--produce-stunt')
const saveFirst = ['single', 'control'].find(mode => process.argv.includes('--save-first=' + mode))
const archiveRecovery = process.argv.includes('--archive-recovery')
const comparePosition = process.argv.includes('--compare-position')
const originalRace = process.argv.includes('--original-race')
const produceStill = originalRace || comparePosition || !!saveFirst || produceStunt || process.argv.includes('--produce-still')
const deliverText = produceStill || impact || fillPrompt || updateConfig || process.argv.includes('--deliver-text')
const stunt = deliverText || supplement || multi || process.argv.includes('--deliver-stunt')
const checkBridge = process.argv.includes('--check-bridge')
const fiveVersions = corridor || process.argv.includes('--five-versions')
const historyCheck = process.argv.includes('--history-check')
const replaceCheck = process.argv.includes('--replace-check')
if (replaceCheck && !historyCheck) throw new Error('--replace-check 需配合 --history-check 使用')
if (historyCheck && !fiveVersions) throw new Error('--history-check 需配合 --five-versions 使用')
const optimize = (corridor || process.argv.includes('--optimize-check')) && await (await import('./optimizeCheck.mjs')).fixture(compactProduction ? 27104 : desktop ? 27004 : corridor ? 27204 : undefined)
const redoCheck = process.argv.includes('--redo-check')
if (redoCheck && !process.argv.includes('--judgment-check')) throw new Error('--redo-check 需配合 --judgment-check 使用')
const judgmentCheck = !!optimize || process.argv.includes('--judgment-check')
if (judgmentCheck && !fiveVersions) throw new Error('--judgment-check 需配合 --five-versions 使用')
const segmentCheck = process.argv.includes('--segment-check')
if (segmentCheck && !fiveVersions) throw new Error('--segment-check 需配合 --five-versions 使用')
const syncSelection = process.argv.includes('--sync-selection')
const frameVersions = syncSelection || fiveVersions || process.argv.includes('--frame-versions')
const continuity = process.argv.includes('--actual-continuity') && await (await import('./actualContinuity.mjs')).fixture()
const replaceFrame = process.argv.includes('--replace-frame')
const originalBytes = process.argv.includes('--original-bytes')
const reopen = process.argv.includes('--reopen-production')
const manualSeven = reopen || originalBytes || !!continuity || replaceFrame || (!corridor && frameVersions) || process.argv.includes('--manual-seven')
const pendingFrame = process.argv.includes('--pending-frame')
const transition = pendingFrame ? 'last_frame' : manualSeven ? 'manual' : checkBridge ? 'alternative' : ['last_frame', 'manual', 'alternative'].find(mode => process.argv.includes('--deliver-' + mode))
const lostDelivery = process.argv.includes('--lost-delivery')
const updates = process.argv.includes('--paired-updates')
const playback = updates || process.argv.includes('--paired-playback')
const pairedVideo = playback || manualSeven || raceCard || lostDelivery || process.argv.includes('--paired-video')
const deliverVideo = pairedVideo || transition || stunt || process.argv.includes('--deliver-video')
const deliverImages = process.argv.includes('--deliver-images')
const pairedEntry = process.argv.includes('--paired-entry')
const hiddenFace = process.argv.includes('--deliver-hidden')
const sharedImage = hiddenFace || process.argv.includes('--deliver-shared')
const splitImage = process.argv.includes('--deliver-split')
const overrideImage = process.argv.includes('--deliver-override')
const portraits = sharedImage || splitImage || overrideImage
const twins = portraits || process.argv.includes('--deliver-twins')
const deliver = sources || twins || deliverImages || pairedEntry || basisCheck || process.argv.includes('--first-delivery')
const narrow = process.argv.includes('--narrow-layouts')
const layouts = narrow || process.argv.includes('--layouts')
const sync = process.argv.includes('--script-sync')
const migration = sync || process.argv.includes('--migration')
const stale = process.argv.includes('--stale-writing')
const compare = process.argv.includes('--compare-writing')
const batch = compare || migration || stale || process.argv.includes('--batch-writing')
const dynamic = process.argv.includes('--dynamic')
const night = process.argv.includes('--night-journey')
const correction = night || process.argv.includes('--prompt-correction')
const review = layouts || correction || process.argv.includes('--prompt-review')
const writing = batch || review || process.argv.includes('--writing')
const resume = process.argv.includes('--continue')
const editPrompt = resume || process.argv.includes('--edit-prompt')
const references = writing || editPrompt || process.argv.includes('--references')
const still = process.argv.includes('--still')
const local = process.argv.includes('--local-handoff')
const handoff = local || process.argv.includes('--handoff')
const exiting = process.argv.includes('--exit-plan')
const follow = exiting || process.argv.includes('--follow')
const bridge = follow || process.argv.includes('--bridge')
const videoPrompt = dynamic || references || process.argv.includes('--video-prompt')
const margin = deliverVideo || bridge || videoPrompt || handoff || process.argv.includes('--margin')
const copying = process.argv.includes('--copy-shot')
const partAlternative = process.argv.includes('--partial-alternative')
const pairRange = process.argv.includes('--official-range')
const official = pairRange || process.argv.includes('--official-whole')
const deliverAlternative = official || partAlternative || process.argv.includes('--alternatives')
const alternative = deliverAlternative || copying || process.argv.includes('--alternative')
const mixed = process.argv.includes('--mixed')
const segments = mixed || alternative || process.argv.includes('--segments')
const uses = process.argv.includes('--uses')
const video = uses || margin || segments || process.argv.includes('--video')
const spans = references || process.argv.includes('--spans')
const images = uses || spans || process.argv.includes('--images')
const staging = stunt || twins || images || process.argv.includes('--staging')
const design = process.argv.includes('--design')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const fixture = official || redeliverTrial || pendingFrame || produceSubjects || produceStunt || pairedVideo || impact || resegment || undoDelivery ? await mkdtemp(tmpdir() + (undoDelivery ? '/s09b50-video-' : impact ? '/s09b40-video-' : '/s09b46-video-')) : undefined
if (fixture) {
  console.log(fixture)
  if (pendingFrame) await (await import('./pendingFrame.mjs')).preparePendingFrame(fixture)
  else execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=128x128:r=10:d=8', '-c:v', 'libx264', fixture + '/sample.mp4'])
}
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: swap ? 's09b43-' : impact ? 's09b40-' : 's09a-shot-', port: compare ? 37161 : sync ? 37163 : stale ? 37158 : correction ? 37160 : migration ? 37162 : batch ? 37154 : review ? 37159 : dynamic ? 37252 : writing ? 37153 : editPrompt ? 37155 : follow ? 37145 : references ? 37150 : uses ? 37143 : bridge ? 37144 : videoPrompt ? 37149 : mixed ? 37138 : local ? 37136 : spans ? 37140 : alternative ? 37137 : handoff ? 37135 : still ? 37152 : images ? 37139 : margin ? 37134 : segments ? 37133 : video ? 37131 : staging ? 37106 : design ? 37105 : 37104, apiPort: compare ? 38161 : sync ? 38163 : stale ? 38158 : correction ? 38160 : migration ? 38162 : batch ? 38154 : review ? 38159 : dynamic ? 38252 : writing ? 38153 : editPrompt ? 38155 : follow ? 38145 : references ? 38150 : uses ? 38143 : bridge ? 38144 : videoPrompt ? 38149 : mixed ? 38138 : local ? 38136 : spans ? 38140 : alternative ? 38137 : handoff ? 38135 : still ? 38152 : images ? 38139 : margin ? 38134 : segments ? 38133 : video ? 38131 : staging ? 38106 : design ? 38105 : 38104,
  ...(deliver ? { port: 37502, apiPort: 38502 } : {}),
  ...(partAlternative ? { port: 37630, apiPort: 38630 } : deliverAlternative ? { port: 37530, apiPort: 38530 } : {}),
  ...(jointReview || jointConfig ? { prefix: 's09b42-', port: 37542, apiPort: 38542 } : replacePrompt ? { port: 37539, apiPort: 38539 } : resegment ? { port: 37546, apiPort: 38546 } : fillPrompt ? { port: 37538, apiPort: 38538 } : resolveConfig ? { port: 37537, apiPort: 38537 } : updateConfig ? { port: 37536, apiPort: 38536 } : deliverText ? { port: 37527, apiPort: 38527 } : supplement ? { port: 37529, apiPort: 38529 } : multi ? { port: 37526, apiPort: 38526 } : stunt ? { port: 37525, apiPort: 38525 } : deliverVideo ? { port: 37522, apiPort: 38522 } : {}),
  ...(transition ? { prefix: 's09b24-', port: 37524, apiPort: 38524 } : {}),
  ...(portraits ? { port: 37519, apiPort: 38519 } : twins ? { port: 37518, apiPort: 38518 } : {}),
  ...(deliverImages ? { port: 37521, apiPort: 38521 } : {}),
  ...(hiddenFace ? { port: 37120, apiPort: 38120 } : {}),
  ...(sources ? { port: 39723, apiPort: 39823 } : {}),
  ...(pairedEntry ? { port: 37504, apiPort: 38504 } : {}),
  ...(navigation ? { prefix: 's09b65-', port: 37565, apiPort: 38565 } : placement ? { port: 37531, apiPort: 38531 } : {}),
  ...(matrixCases ? { prefix: 's09b67-', port: 37567 + lane, apiPort: 38567 + lane } : {}),
  ...(swap ? { port: 37543, apiPort: 38543 } : {}),
  ...(impact ? { port: 37540, apiPort: 38540 } : {}),
  ...(basisCheck ? { port: 37511, apiPort: 38511 } : {}),
  ...(layouts ? { port: narrow ? 37778 : 37777, apiPort: narrow ? 38778 : 38777 } : {}),
  ...(copying ? { port: 37164, apiPort: 38164 } : {}),
  ...(exiting ? { port: 37169, apiPort: 38169 } : {}),
  ...(resume ? { port: 37165, apiPort: 38165 } : {}),
  ...(undoDelivery ? { prefix: 's09b50-', port: 37550, apiPort: 38550 } : {}),
  ...(stalePreview ? { prefix: 's09b57-', port: 37557, apiPort: 38557 } : {}),
  ...(retryConflict && { prefix: 's10b63-', port: 26302, apiPort: 26303 }),
  ...(pairedVideo ? { prefix: 's10b01-', port: 20102, apiPort: 20103 } : {}),
  ...(playback && { prefix: 's10b48-', port: 24802, apiPort: 24803 }),
  ...(updates && { prefix: 's10b54-', port: 25402, apiPort: 25403 }),
  ...(manualSeven && { prefix: 's10b33-', port: 23302, apiPort: 23303 }),
  ...(originalBytes && { prefix: 's10b51-', port: 25102, apiPort: 25103 }),
  ...(lostDelivery ? { prefix: 's10b08-', port: 20802, apiPort: 20803 } : {}),
  ...(replay ? { port: 37372, apiPort: 38372 } : {}),
  ...(produceStill && { prefix: 's10b02-', port: 20202, apiPort: 20203 }),
  ...(renameReferences && { prefix: 's10b18-', port: 21802, apiPort: 21803 }),
  ...(produceSubjects && !renameReferences && { prefix: 's10b10-', port: distinct ? 21012 : 21002, apiPort: distinct ? 21013 : 21003 }),
  ...(produceStunt && { prefix: 's10b09-', port: 20902, apiPort: 20903 }),
  ...(originalRace && { prefix: 's10b66-', port: 26602, apiPort: 26603 }),
  ...(saveFirst && { prefix: 's10b25-', port: saveFirst === 'single' ? 22502 : 22505, apiPort: saveFirst === 'single' ? 22503 : 22506 }),
  ...(compareEntries && { prefix: 's10b21-', port: pairedVideo ? 22102 : 22105, apiPort: pairedVideo ? 22103 : 22106 }),
  ...(raceCard && { prefix: 's10b27-', port: 22702, apiPort: 22703 }),
  ...(process.argv.includes('--after-access') && { prefix: 's10b65-', port: 26502, apiPort: 26503 }),
  ...(process.argv.includes('--access-check') && { prefix: 's10b64-', port: 26402, apiPort: 26403 }),
  ...(checkBridge && { prefix: 's10b20-bridge-', port: 22005, apiPort: 22006 }),
  ...(videoOmissions && { prefix: 's10b20-', port: 22002, apiPort: 22003 }),
  ...(effectiveSettings && { prefix: 's10b19-', port: 21902, apiPort: 21903 }),
  ...(archiveRecovery && { prefix: 's10b31-', port: pairedVideo ? 23102 : 23105, apiPort: pairedVideo ? 23103 : 23106 }),
  ...(replaceFrame && { prefix: 's10b36-', port: 23602, apiPort: 23603 }),
  ...(frameVersions && { prefix: 's10b35-', port: 23502, apiPort: 23503 }),
  ...(official && { prefix: 's10b47-', port: pairRange ? 24702 : 24712, apiPort: pairRange ? 24703 : 24713 }),
  ...(syncSelection && { prefix: 's10b46-', port: 24602, apiPort: 24603 }),
  ...(fiveVersions && { prefix: 's10b45-', port: 24502, apiPort: 24503 }),
  ...(comparePosition && { prefix: 's10b44-', port: 24402, apiPort: 24403 }),
  ...(redeliverTrial && { prefix: 's10b39-', port: 23902, apiPort: 23903 }),
  ...(pendingFrame && { prefix: 's10b34-', port: 23402, apiPort: 23403 }),
  ...(reopen && { prefix: 's10b69-', port: 26902, apiPort: 26903 }),
  ...(continuity && { prefix: 's10b38-', port: 23802, apiPort: 23803 }),
  ...(process.argv.includes('--review-media') && { prefix: 's10b49-', port: 24902, apiPort: 24903 }),
  ...(historyCheck && { prefix: 's10b55-', port: 25502, apiPort: 25503 }),
  ...(replaceCheck && { prefix: 's10b56-', port: 25602, apiPort: 25603 }),
  ...(judgmentCheck && { prefix: 's10b58-', port: 25802, apiPort: 25803 }),
  ...(segmentCheck && { prefix: 's10b57-', port: 25702, apiPort: 25703 }),
  ...(protectSegments && { prefix: 's10b61-', port: 26102, apiPort: 26103 }),
  ...(resumeSegments && { prefix: 's10b75-', port: 27502, apiPort: 27503 }),
  ...(optimize && { prefix: 's10b59-', port: 25902, apiPort: 25903 }),
  ...(redoCheck && { prefix: 's10b60-', port: 26002, apiPort: 26003 }),
  ...(corridor && { prefix: 's10b72-', port: 27202, apiPort: 27203 }),
  ...(desktop && { prefix: 's10b70-', port: 27002, apiPort: 27003 }),
  ...((compactProduction || process.argv.includes('--narrow-delivery')) && { prefix: 's10b71-', port: 27102, apiPort: 27103 }),
  env: { ...(redoCheck && { CANVAS_REDO_CHECK: '1' }), ...(optimize && { CANVAS_BROWSER_ASSISTANT_PROVIDER: optimize.url }), ...(judgmentCheck && { CANVAS_JUDGMENT_CHECK: '1' }), ...(continuity && { CANVAS_ASSISTANT_FRAME: '1', CANVAS_BROWSER_ASSISTANT_PROVIDER: continuity.url }), ...(pendingFrame && { PATH: fixture + ':' + process.env.PATH }), ...((comparePosition || effectiveSettings || archiveRecovery) && { CANVAS_IMAGE_PAIR: '1' }), ...(produceStill && { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_LIMITS: '1', RECORD_IMAGE_DIGEST: '1' }), ...((impact || fiveVersions || protectSegments) && { CANVAS_DIRECT_CHECK: '1' }), ...(video ? { CANVAS_TEST_CONTEXT: '0' } : {}), ...(fixture ? {
    CANVAS_BROWSER_SCENE_STORYBOARD: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture + '/sample.mp4',
  } : { PORTRAIT_BROWSER_FIXTURE: '1' }), CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  for (const [index, entry] of (matrixCases ?? [undefined]).entries()) await run(entry, index)
} finally {
  await cleanup()
  if (optimize) optimize.close()
  if (continuity) continuity.close()
  if (impact && !process.env.JELLYFISH_BROWSER_OUTPUT) await rm(output + '/vite-cache', { recursive: true, force: true })
  if (fixture) await rm(fixture, { recursive: true })
}

async function run(layout, index) {
  const title = layout ? '清晨' + index : '清晨'
  const page = await device({ hasTouch: touch || compactProduction })
  const matrix = deliveryLayout(page, layout, output, touch)
  const { t } = matrix
  const operations = new Map()
  if (produceSubjects || resegment || undoDelivery || jointReview || jointConfig || bridge || videoPrompt || handoff || spans || mixed || still) page.setDefaultNavigationTimeout(60000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => matrix.activate(page.getByRole('button', { name: t(name), exact: true }))
  const { id } = await enterUnderstanding({ page, url, index: 2, title, raw })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [{ id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] }]
  const script = { scenes }
  if (margin) scenes[0].items[0].text = '连续跟拍十二秒，第七秒第三声敲门落下，然后转身。'
  if (staging) {
    script.objects = [{ id: 'lin', name: '林渡', origin: 'manual' }]
    scenes[0].participants = ['桌左', '桌右'].map((position, i) =>
      ({ id: 'player' + i, object_id: 'lin', name: '林渡', position }))
    scenes[0].items[0] = { id: 'dawn', kind: 'action', text: '林渡递表，另一位林渡接住。', participant_ids: ['player0', 'player1'] }
  }
  if (images || hiddenFace) {
    script.objects.push({ id: 'jiang', name: '江涛', origin: 'manual' })
    scenes[0].participants.push({ id: 'mentioned', name: '江涛', object_id: 'jiang' })
    scenes[0].items[0] = {
      id: 'dawn', kind: 'dialogue', text: '把表交给江涛。',
      participant_ids: ['player0', 'player1', 'mentioned'],
      participation: { player0: { roles: ['speaker'] }, player1: { roles: ['listener'] }, mentioned: { modes: ['mentioned'] } },
    }
  }
  if (stunt) scenes[0].items[0].text = '林渡递表，另一位林渡接住。三声敲门后，递表者转身翻窗。'
  if (layout) scenes[0].items[0].text += '“你还记得那年，最后一班车离开时的汽笛吗？”'.repeat(16) + '对白末尾'
  if (layouts) scenes[0].items[0].text += '远处汽笛第三声落下，再看向走廊。'.repeat(22) + '对白末尾'
  if (night) scenes[0].items[0].text = '夜入工厂，林渡递表后敲门三声，第三声在第七秒结束，随后转身问“谁在那儿”，门框遮挡走廊尽头的人。'
  await send(path, { structured_script: script }, 'PATCH')
  const list = url + '&canvases=' + id
  if (video && !index) {
    const settings = api + '/api/v1/llm/model-settings'
    const { default_text_model_id } = await send(settings)
    if (mixed || deliverVideo) await send(api + '/api/v1/llm/models', {
      id: 'other-video', name: stunt || transition ? 'viduq3-turbo' : '第二模型', category: 'video', provider_id: 'story-video-provider',
      capability_profile: { ...((jointReview || jointConfig) && { max_prompt_chars: 20 }), video_modes: {
        text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5] } },
        ...(videoOmissions && { subject_reference: { supported: true, ratios: ['16:9'], reference_kinds: ['image'],
          max_references: 2, duration_by_resolution: { '720p': [8] } } }),
        ...(transition || corridor || effectiveSettings ? { first_frame: { supported: true, ratios: ['auto'], reference_kinds: ['image'],
          max_references: 1, duration_by_resolution: { '720p': [5] } } } : {}),
        ...(stunt ? { reference_images: { supported: true, ratios: redeliverTrial ? ['16:9', '9:16'] : ['16:9'], reference_kinds: ['image'],
          max_references: 2, duration_by_resolution: { '720p': updateConfig ? [5, 6, 8] : [5] } } } : {}),
      } },
    })
    if (uses || margin || mixed) {
      const input = (ratio, max_references) => ({
        supported: true, ratios: [ratio], reference_kinds: ['image'], max_references, duration_by_resolution: { '720p': [5] },
      })
      const video_modes = { text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5, 8] } } }
      if (uses) Object.assign(video_modes, {
        first_last_frames: input('auto', 2), reference_images: input('16:9', 7), subject_reference: input('16:9', 21),
      })
      await send(api + '/api/v1/llm/models/story-video-model', {
        ...(uses ? { name: 'viduq3-turbo' } : {}), capability_profile: { video_modes },
      }, 'PATCH')
    }
    await send(settings, { default_text_model_id, default_video_model_id: 'story-video-model' }, 'PUT')
  }
  await page.goto(list)
  await click('新建拍摄方案')
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('mill')
  const direction = margin ? '摄影机全程跟拍' : '固定全景'
  await page.getByLabel('本场摄影方向').fill(direction)
  const camera = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
  await click('采用摄影方向')
  assert.equal((await (await camera).json()).data.direction.camera.mill.text, direction)
  await page.getByText(direction, { exact: false }).first().waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const initial = await send(detail)
  assert.equal(plan.storyboard_scene_count, 0)
  const before = await send(controls)
  if (pairedEntry) {
    assert.ok(before.analysis_calls.length > 0)
    const pending = page.getByRole('region', { name: '尚未交付' })
    for (const cover of [true, false]) {
      await click('返回画布列表')
      const entry = pending.getByRole('button', { name: plan.name, exact: true })
      await entry.click(cover ? { position: { x: 28, y: 30 } } : {})
      assert.equal(await page.getByLabel('方案名称', { exact: true }).inputValue(), plan.name)
    }
    assert.equal((await send(path)).undelivered_count, 1)
  }
  // S08 试拍入口只用于准备独立对照。方案操作开始前固定归属和整个文档。
  const query = '?project_id=canvas-project'
  const trial = exiting && await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const trialUrl = trial && studio + '/generation-canvases/' + trial.id + query
  const originalTrial = trialUrl && await send(trialUrl)
  const canvases = await send(studio + '/generation-canvases')
  const tasks = await send(api + '/api/v1/film/tasks')
  await click('手写一镜')
  await page.getByLabel('镜头剧本位置').selectOption('dawn')
  const fields = { 创作意图: '以远声衬出寂静', 画面: '清晨空厂', 声音: '远处一声汽笛', 拍法: '固定机位留白', 预计秒数: '4.5' }
  if (margin) Object.assign(fields, { 创作意图: '完整呈现敲门与转身', 画面: '门前背影', 声音: '第七秒第三声落下', 拍法: '连续跟拍', 预计秒数: '12' })
  if (staging) Object.assign(fields, { 画面: '递接特写', 创作意图: '交代流向', 动作阶段: '接表', 承接要求: '保持桌边站位' })
  if (images) Object.assign(fields, { 画面: '递接特写，青年不露脸', 声音: '把表交给江涛。' })
  if (hiddenFace) Object.assign(fields, { 画面: '桌左门框遮脸，只露递表的手', 声音: '把表交给江涛。' })
  if (night) Object.assign(fields, { 画面: '夜入工厂，门框遮挡走廊尽头的人', 声音: '三声敲击，第七秒第三声落下', 创作意图: '第三声结束再转身，暂不揭示身份' })
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value)
  if (staging) {
    await click('安排林渡 · 桌左')
    await click('安排林渡 · 桌右')
    for (const [label, values] of Object.entries({ 局部称呼: twins ? ['渡哥', '渡哥'] : ['青年', '老年'], 持物: ['右手松开', '左手持表'], 动作: ['松手', '接住'] })) {
      for (const [i, value] of values.entries()) await page.getByLabel(label, { exact: true }).nth(i).fill(value)
    }
    if (twins) {
      for (const [label, values] of Object.entries({ 出入时段: ['第1至2秒', '第2至4秒'], 位置: ['桌左', '桌右'],
        视线: ['看向对方', '低头看表'], 动作: ['递表松手', '接住随后看表'] })) {
        for (const [i, value] of values.entries()) await page.getByLabel(label, { exact: true }).nth(i).fill(value)
      }
    }
    if (hiddenFace) {
      await click('安排对白')
      await page.getByLabel('持续秒数', { exact: true }).fill('3')
      await page.getByLabel('观众所知').fill('暂不揭示递表者身份')
      await page.getByLabel('人物认知').last().fill('以为递表者是江涛')
    }
    await click('记录交接')
    await page.getByLabel('交接物品').fill('怀表')
    await page.getByLabel('交接时点').fill('第二秒')
    await page.getByLabel('递出者').selectOption('player0')
    await page.getByLabel('接收者').selectOption('player1')
    await page.getByLabel('递出用手').fill('右手')
    await page.getByLabel('接收用手').fill('左手')
  }
  let image
  let cast
  let stuntFile
  let sameContent
  if (images || portraits || stunt) {
    sameContent = await page.screenshot()
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: layout ? index + '-lin.png' : 'lin.png', mimeType: 'image/png', buffer: sameContent }, project_id: 'canvas-project',
    } })
    const uploaded = (await response.json()).data
    image = uploaded.id
    if (hiddenFace) {
      const create = (kind, name, extra) => send(studio + '/entities/' + kind, {
        project_id: 'canvas-project', id: crypto.randomUUID(), name, ...extra,
      })
      const actor = await create('actor', '演员甲')
      const next = await create('actor', '演员乙')
      const role = await create('character', '林渡', { default_actor_id: actor.id })
      const gallery = studio + '/entities/actor/' + actor.id + '/images'
      const add = file_id => send(gallery, { file_id, request_id: crypto.randomUUID(), view_angle: 'FRONT' })
      const first = await add(image)
      const second = await add(await uploadStill())
      cast = { actor, next, role: studio + '/entities/character/' + role.id, gallery, first, second }
    }
    await page.getByRole('button', { name: '指定本镜图片' }).first().click({ timeout: 5000 })
    await page.getByRole('button', { name: '选用 ' + uploaded.name, exact: true }).click({ timeout: 6000 })
    await page.getByLabel('图片用途').fill('正面体态参考')
    await page.getByLabel('图片输入顺序').fill('2', { timeout: 4000 })
    if (uses || portraits || stunt) {
      const second = splitImage ? (await (await page.request.post(studio + '/files/upload', { multipart: {
        file: { name: 'another.png', mimeType: 'image/png', buffer: await page.screenshot() }, project_id: 'canvas-project',
      } })).json()).data : uploaded
      await page.getByRole('button', { name: '指定本镜图片' }).last().click()
      await page.getByRole('button', { name: '选用 ' + second.name, exact: true }).click()
      await page.getByLabel('图片用途').last().fill('正面体态参考')
    }
    if (spans || splitImage || stunt) {
      await page.getByRole('button', { name: '新增动作片段' }).first().click({ timeout: 5000 })
      await page.getByLabel('片段动作').fill('翻窗')
      await page.getByLabel('起始秒').fill(stunt ? '7' : '2')
      await page.getByLabel('结束秒').fill(stunt ? '12' : '4')
      await page.getByText('沿用本镜图片', { exact: false }).waitFor()
      await page.getByLabel('片段替身').fill('替身甲')
      assert.equal(await page.getByText('沿用本镜图片', { exact: false }).count(), 0)
      if (stunt) {
        await page.getByText('尚未选图', { exact: true }).waitFor({ timeout: 3000 })
        stuntFile = (await (await page.request.post(studio + '/files/upload', { multipart: {
          file: { name: layout ? index + '-window.png' : 'window.png', mimeType: 'image/png', buffer: multi && !distinct ? sameContent : await page.screenshot() }, project_id: 'canvas-project',
        } })).json()).data
      }
      await click('指定片段图片')
      await page.getByRole('button', { name: '选用 ' + (stuntFile ?? uploaded).name, exact: true }).click({ timeout: 6000 })
      await page.getByLabel('图片用途').nth(1).fill('翻窗背影')
      await page.getByLabel('图片输入顺序').nth(1).fill('1')
    }
    assert.deepEqual((await send(studio + '/files/' + image)).plan_locations, [])
  }
  assert.deepEqual(await send(detail), initial)
  const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  receipt.catch(() => {})
  const continueEditing = async (button, field, next, beforeReceipt) => {
    const received = Promise.withResolvers()
    const release = Promise.withResolvers()
    await page.route('**/' + plan.id, async route => {
      const response = await route.fetch()
      received.resolve()
      await release.promise
      await route.fulfill({ response })
    }, { times: 1 })
    await button.click()
    await received.promise
    try {
      assert.ok(await field.isEditable(), next)
      await field.fill(next, { timeout: 1500 })
      await beforeReceipt?.()
    } finally {
      release.resolve()
    }
  }
  const intent = page.getByLabel('创作意图', { exact: true })
  if (resume) await continueEditing(page.getByRole('button', { name: '保存镜头', exact: true }), intent, '续编镜头')
  else await click('保存镜头')
  let imageText = '晨光落在厂房'
  const videoText = '转身翻窗'
  let ruleText
  let fillLater
  let result = (await (await receipt).json()).data
  assert.deepEqual(result, await send(detail))
  if (design || basisCheck) {
    await click('核对共同设计')
    assert.equal(await page.getByLabel('摄影场次').inputValue(), 'mill')
    assert.equal(await page.getByLabel('本场摄影方向').inputValue(), '固定全景')
    await click('调整本镜落实')
    await page.getByLabel('落实方式').selectOption('exception')
    await page.getByLabel('本镜说明').fill('门框遮挡')
    await page.getByLabel('本镜实际拍法').fill('平视跟拍')
    const change = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('保存本镜决定')
    const updated = (await (await change).json()).data
    assert.deepEqual(updated, await send(detail))
    assert.deepEqual(updated.direction, result.direction)
    assert.equal(updated.shots[0].technique, '平视跟拍')
    Object.assign(result, updated)
    fields.拍法 = '平视跟拍'
    await click('返回画布列表')
    await click(plan.name)
  }
  async function uploadStill() {
    const buffer = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', file: { name: layout ? index + '-mill.png' : 'mill.png', mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64') },
    } })
    assert.ok(upload.ok(), await upload.text())
    return (await upload.json()).data.id
  }
  async function planStills(purposes, file, pending = false) {
    for (const purpose of purposes) {
      await page.getByRole('button', { name: '图片与外部制作', exact: true }).click({ timeout: 5000 })
      await page.getByLabel('制作用途').selectOption(purpose)
      await page.getByLabel('制作要求').fill(layout?.startsWith('375,') ? '清晨空厂' + '窗前同名人物交接怀表'.repeat(6) + '标题末尾' : '清晨空厂 · ' + purpose)
      await page.getByLabel('范围起点').fill('汽笛前')
      await page.getByLabel('范围终点').fill('汽笛后转身')
      if (purpose === 'external' && !pending) await page.getByLabel('制作来源').fill('外拍组')
      if (purpose === 'image' && file) {
        await click('复用项目图片')
        await page.getByTitle(layout ? index + '-mill' : 'mill', { exact: true }).click()
      }
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存制作位置')
      const response = await saved
      assert.ok(response.ok(), await response.text())
      result = (await response.json()).data
      assert.deepEqual(await send(detail), result)
      await page.getByRole('button', { name: '保存制作位置' }).waitFor({ state: 'hidden' })
    }
  }
  if (sources) {
    await planStills(['image', 'external', 'black', 'audio', 'post'], await uploadStill())
    await planStills(['external'], null, true)
    console.log('准备', before.analysis_calls.length, before.media_calls.length, tasks.items?.length ?? tasks.length)
    assert.ok(before.analysis_calls.length > 0)
  }
  if (supplement) await planStills(['image', 'external'], await uploadStill())
  if (deliverImages) await planStills(['start_frame', 'end_frame', 'key_frame', 'image'])
  if (deliver) {
    const other = await device()
    const { send: read } = storyboardRequests(other, controls)
    await page.getByLabel('拟交付第 1 场', { exact: true }).check()
    const button = page.getByRole('button', { name: '交付并打开新画布', exact: true })
    await button.waitFor({ timeout: 5000 })
    if (sources) {
      const preview = await page.getByRole('region', { name: '交付准备预览' }).innerText()
      for (const text of ['复用原件', result.still_positions[0].file_id, '外拍组', '来源待补', '仅说明', '黑场', '纯声音', '后期']) assert.ok(preview.includes(text), text)
      assert.doesNotMatch(preview, /新增一张生成卡/)
    }
    if (deliverImages) {
      const position = page.getByLabel('纳入图片位置 1', { exact: true })
      await position.uncheck()
      assert.equal(await button.count(), 1)
      await position.check()
      console.log('图片位置', result.still_positions.map(row => row.position.position_id),
        '准备后任务', tasks.items?.length ?? tasks.length, '受控请求', before.direction_calls?.length ?? 0, before.analysis_calls.length, before.media_calls.length)
    }
    const include = page.getByLabel('纳入第 1 镜', { exact: true })
    await include.uncheck()
    assert.equal(await button.count(), 0)
    assert.deepEqual(await read(detail), result)
    await include.check()
    let replacement
    if (overrideImage) {
      const area = page.getByRole('group', { name: /本次用图.*桌左/ })
      const none = area.getByRole('button', { name: '明确不用图片' })
      await none.click({ timeout: 5000 })
      await area.getByRole('button', { name: '撤回本次指定' }).click()
      assert.ok((await area.innerText()).includes(image))
      await none.click()
      const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
        file: { name: 'trial.png', mimeType: 'image/png', buffer: await page.screenshot() }, project_id: 'canvas-project',
      } })
      replacement = (await uploaded.json()).data
      const right = page.getByRole('group', { name: /本次用图.*桌右/ })
      await right.getByRole('button', { name: '指定本镜图片' }).click()
      await page.getByRole('button', { name: '选用 ' + replacement.name, exact: true }).click()
      await right.getByLabel('图片用途').fill('本次右侧参考')
      assert.deepEqual((await read(studio + '/files/' + replacement.id)).canvas_locations, [])
      assert.deepEqual(await read(detail), result)
      assert.deepEqual((await read(studio + '/files/' + image)).canvas_locations, [])
    }
    const endpoint = detail + '/first-delivery' + query
    const edit = (await receipt).request().postDataJSON().edit_token
    const body = { revision: result.revision, edit_token: edit, basis_version: result.basis_version,
      scene_id: 'mill', shot_id: result.shots[0].id }
    if (overrideImage) {
      const choice = { participant_id: 'player0', reference: 'none' }
      for (const image_choices of [[choice, choice], [{ ...choice, participant_id: 'missing' }],
        [{ ...choice, span_id: crypto.randomUUID() }]]) {
        assert.equal((await page.request.post(endpoint, { data: { ...body, image_choices } })).status(), 409)
      }
    }
    for (const change of [{ revision: 1 }, { shot_id: crypto.randomUUID() }, { scene_id: 'other' }]) {
      assert.equal((await page.request.post(endpoint, { data: { ...body, ...change } })).status(), 409)
    }
    assert.equal((await read(path + '/canvases' + query)).pagination.total, 0)
    if (sources) {
      const invalid = await page.request.put(detail, { data: {
        name: plan.name, revision: result.revision, edit_token: edit, basis_version: result.basis_version,
        plan_still: { ...result.still_positions[2], file_id: result.still_positions[0].file_id },
      } })
      assert.equal(invalid.status(), 422)
      assert.match(await invalid.text(), /纯说明位置不能绑定项目图片/)
      assert.deepEqual(await read(detail), result)
    }
    if (hiddenFace) {
      const { actor, next, role, gallery, first, second } = cast
      await send(role + '/default-actor', { actor_id: next.id, expected_actor_id: actor.id }, 'PUT')
      await send(gallery + '/' + second.id, {
        is_primary: true, expected_choice: { file_id: second.file_id, view_angle: 'FRONT', primary: first.id },
      }, 'PATCH')
      assert.equal((await read(role)).default_actor_id, next.id)
      const sorted = async desc => (await read(gallery + '?order=id&is_desc=' + desc)).items.filter(row => row.file_id)
      assert.deepEqual((await sorted(false)).map(row => row.file_id), [image, second.file_id])
      const reversed = await sorted(true)
      assert.deepEqual(reversed.map(row => row.file_id), [second.file_id, image])
      assert.equal(reversed.find(row => row.is_primary).file_id, second.file_id)
      const preview = page.getByRole('region', { name: '交付准备预览' })
      assert.equal(await preview.getByRole('group', { name: /本次用图/ }).count(), 2)
      assert.equal(await preview.getByRole('alert').count(), 0)
      const text = await preview.innerText()
      for (const value of [fields.画面, '暂不揭示递表者身份', '正面体态参考', image]) assert.ok(text.includes(value), value)
      cast.snapshot = await read(gallery)
      cast.chapter = await read(path)
    }
    if (sharedImage || sources) {
      const fileId = sources ? result.still_positions[0].file_id : image
      const file = studio + '/files/' + fileId
      const original = output + '/media/' + fileId + '.png'
      const beforeUsage = await read(file)
      assert.deepEqual(beforeUsage.canvas_locations, [])
      await rename(original, original + '.offline')
      try {
        const failed = page.waitForResponse(r => r.url().includes('/first-delivery?'))
        await button.click()
        assert.equal((await failed).status(), 409)
        if (hiddenFace) {
          await page.getByText('无法核实本项目参考图', { exact: false }).first().waitFor({ timeout: 4000 })
          const left = page.getByRole('group', { name: /本次用图.*桌左/ })
          for (const close of ['button', 'escape']) {
            await left.getByRole('button', { name: '指定本镜图片' }).click()
            const picker = page.getByRole('dialog', { name: '指定本镜图片' })
            await picker.waitFor({ timeout: 5000 })
            if (close === 'button') await picker.getByRole('button', { name: /close|关闭/i }).first().click({ timeout: 4000 })
            else await page.keyboard.press('Escape')
            await picker.waitFor({ state: 'hidden', timeout: 5000 })
            assert.ok((await left.innerText()).includes(image))
            assert.ok(await page.getByLabel('拟交付第 1 场', { exact: true }).isChecked())
            assert.ok(await button.isDisabled())
          }
        }
        assert.equal((await read(path + '/canvases' + query)).pagination.total, 0)
        assert.deepEqual(await read(detail), result)
        assert.deepEqual((await read(file)).canvas_locations, [])
        assert.deepEqual((await read(file)).plan_locations, beforeUsage.plan_locations)
      } finally {
        await rename(original + '.offline', original)
      }
    }
    if (sources) await page.getByText('无法核实本项目参考图', { exact: false }).first().waitFor()
    if (sharedImage || sources) {
      await click('重新核对交付范围')
      await page.getByText('交付未生效', { exact: true }).waitFor({ state: 'hidden', timeout: 5000 })
      assert.ok(await button.isEnabled())
    }
    const delivered = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    if (sources) await button.press('Enter')
    else await button.click()
    const response = await delivered
    assert.ok(response.ok(), await response.text())
    const deliveryReceipt = (await response.json()).data
    assert.deepEqual(await read(detail), { ...result, first_delivery: deliveryReceipt })
    assert.equal(deliveryReceipt.shot_id, result.shots[0].id)
    assert.equal(deliveryReceipt.basis_version, result.basis_version)
    assert.equal(deliveryReceipt.scene_id, 'mill')
    const canvas = await read(studio + '/generation-canvases/' + deliveryReceipt.canvas_id + query)
    assert.equal(canvas.document.name, plan.name)
    const chapter = await read(path)
    assert.equal(chapter.has_shooting_plan, true)
    assert.equal(chapter.canvas_count, 1)
    assert.equal(chapter.undelivered_count, 0)
    assert.equal(canvas.document.fixed_source.chapter_id, id)
    assert.equal(canvas.document.cards.length, deliverImages ? 7 : sources ? 4 : twins ? 4 : 3)
    const card = canvas.document.cards.find(c => c.id === deliveryReceipt.card_id)
    if (sources) {
      const file = result.still_positions[0].file_id
      const original = canvas.document.cards.find(c => c.type === 'content.image')
      assert.equal(original.file_id, file)
      assert.deepEqual(card.productions ?? [], [])
      assert.deepEqual(card.production_positions, result.still_positions.map(({ position, file_id }) =>
        file_id ? { ...position, external_sources: [{ card_id: original.id, file_id }] } : position))
      assert.deepEqual(canvas.document.fixed_source.shot_basis[card.id].still_positions, result.still_positions)
      const uses = await read(studio + '/files/' + file)
      assert.ok(uses.canvas_locations.some(row => row.canvas_id === canvas.id && row.card_id === original.id))
      assert.ok(uses.plan_locations.length)
      assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
      assert.deepEqual(canvas.document.edges, [])
      console.log('原件', file, original.id, card.id, result.still_positions[0].position.position_id)
    }
    if (deliverImages) {
      assert.deepEqual(card.production_positions, result.still_positions.map(row => row.position))
      assert.equal(new Set(card.productions.map(row => row.model_card_id)).size, 4)
      for (const { position } of result.still_positions) {
        const owner = card.productions.find(item => item.position_id === position.position_id)
        const image = canvas.document.cards.find(item => item.id === owner.model_card_id)
        assert.equal(image.type, 'model.image')
        assert.deepEqual(image.input_bindings, [])
        assert.deepEqual(image.prompt.segments, [])
      }
    }
    assert.equal(card.type, 'direction.shot')
    assert.equal(card.visible_result.text, fields.画面)
    assert.equal(card.sound.text, fields.声音)
    assert.match(card.estimated_duration.text, /4\.5/)
    if (basisCheck) {
      assert.equal(card.design_requirements.cinematography, '平视跟拍')
      assert.equal(canvas.document.fixed_source.shot_basis[card.id].designs[0].note, '门框遮挡')
      const document = structuredClone(canvas.document)
      document.fixed_source.shot_basis[card.id].designs[0].note = '篡改依据'
      const url = studio + '/generation-canvases/' + canvas.id + query
      const rewrite = await other.request.put(url, { data: { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document } })
      assert.equal(rewrite.status(), 422, await rewrite.text())
      assert.deepEqual((await read(url)).document, canvas.document)
      await page.getByText('第 1 场 · 工厂', { exact: false }).first().waitFor({ timeout: 8000 })
      const viewport = page.viewportSize()
      for (const name of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
        await page.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
        await page.getByRole('menuitemradio', { name, exact: true }).click()
        await page.screenshot({ path: output + '/basis-' + name + '.png' })
      }
      await page.getByText(fields.画面, { exact: false }).first().dblclick()
      await page.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 4000 })
      const basis = page.getByRole('region', { name: '交付依据' })
      for (const value of [raw, '固定全景', '已确认例外', '门框遮挡', '平视跟拍']) assert.ok((await basis.innerText()).includes(value), value)
      await page.setViewportSize({ width: 375, height: 768 })
      await basis.scrollIntoViewIfNeeded()
      await page.screenshot({ path: output + '/basis-narrow.png' })
      assert.ok(await basis.evaluate(el => el.scrollWidth <= el.clientWidth))
      await page.setViewportSize(viewport)
      assert.equal(await basis.locator('input,textarea,[contenteditable=true]').count(), 0)
      await page.reload()
    } else assert.match(card.design_requirements.cinematography, /固定机位留白/)
    await page.waitForURL('**/canvases/' + deliveryReceipt.canvas_id)
    await page.getByText(fields.画面, { exact: false }).first().waitFor()
    await page.getByText(fields.声音, { exact: false }).first().waitFor()
    await page.getByText('4.5 秒', { exact: false }).first().waitFor()
    if (sources) {
      await other.goto(page.url())
      await other.getByText(fields.画面, { exact: false }).first().dblclick()
      await other.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 5000 })
      const proof = await other.getByRole('region', { name: '交付依据' }).innerText()
      for (const text of ['复用原件', result.still_positions[0].file_id, '外拍组', '来源待补', '仅说明', '汽笛前', '汽笛后转身', '黑场', '纯声音', '后期']) assert.ok(proof.includes(text), text)
      await other.goto(list)
    }
    if (twins) {
      const basis = canvas.document.fixed_source.shot_basis[card.id]
      const rows = basis.appearances.filter(a => a.name === '林渡')
      assert.deepEqual(rows.map(a => a.participant_id), ['player0', 'player1'])
      assert.equal(new Set(rows.map(a => a.card_id)).size, 1)
      assert.equal(new Set(rows.map(a => a.object_id)).size, 1)
      assert.deepEqual(result.structured_script, initial.structured_script)
      assert.deepEqual(result.production_objects, initial.production_objects)
      const expected = structuredClone(result.shots[0].staging)
      if (overrideImage) {
        expected.players[0].reference = 'none'
        expected.players[1].reference = { ...expected.players[1].reference, file_id: replacement.id, purpose: '本次右侧参考' }
        const old = await read(studio + '/files/' + image)
        assert.equal(old.plan_locations.length, 2)
        assert.deepEqual(old.canvas_locations, [])
      }
      assert.deepEqual(basis.shot.staging, expected)
      const { players, transfer } = basis.shot.staging
      assert.deepEqual(players.map(p => [p.participant_id, p.alias, p.position, p.action]), [
        ['player0', '渡哥', '桌左', '递表松手'], ['player1', '渡哥', '桌右', '接住随后看表'],
      ])
      assert.equal(transfer.giver, 'player0')
      assert.equal(transfer.receiver, 'player1')
      console.log(id, plan.id, result.revision, rows[0].card_id, players.map(p => p.participant_id),
        tasks.items?.length ?? tasks.length, before.analysis_calls.length, before.media_calls.length)
      await page.reload()
      const details = await openCanvasCard(page, rows[0].card_id)
      const links = details.getByRole('button', { name: /关联镜头/ })
      assert.equal(await links.count(), 1)
      await links.click()
      await details.getByText('交付依据', { exact: true }).click({ timeout: 5000 })
      const region = details.getByRole('region', { name: '交付依据' })
      if (hiddenFace) {
        const text = await region.innerText()
        for (const value of [fields.画面, fields.声音, '暂不揭示递表者身份', '以为递表者是江涛', '正面体态参考']) assert.ok(text.includes(value), value)
        assert.ok(!basis.appearances.some(a => a.name === '江涛' || a.participant_id === 'mentioned'))
        assert.ok(!canvas.document.cards.some(c => c.name === '江涛'))
        assert.deepEqual((await read(studio + '/files/' + cast.second.file_id)).canvas_locations, [])
        assert.deepEqual(await read(cast.gallery), cast.snapshot)
        assert.equal((await read(cast.role)).default_actor_id, cast.next.id)
        assert.equal(chapter.raw_text, raw)
        assert.deepEqual(chapter.structured_script, cast.chapter.structured_script)
        assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
        console.log('固定选图', image, '新主图', cast.second.file_id, '新演员', cast.next.id)
      }
      if (portraits) {
        const ids = new Set(players.map(p => p.reference.file_id).filter(Boolean))
        assert.equal(ids.size, splitImage ? 2 : 1)
        if (splitImage) assert.equal(players[0].spans[0].reference.file_id, image)
        for (const file of ids) {
          const usage = await read(studio + '/files/' + file)
          console.log(file, usage.plan_locations.length, usage.canvas_locations)
          assert.equal(usage.plan_locations.length, overrideImage ? 0 : file === image ? 2 : 1)
          assert.ok(usage.canvas_locations.some(row => row.canvas_id === canvas.id && row.card_id === card.id))
        }
      }
      for (const p of players) {
        const row = region.getByText(p.action, { exact: false })
        const text = await row.innerText({ timeout: 5000 })
        if (portraits) assert.ok(text.includes(p.reference === 'none' ? '明确不用图片' : p.reference.file_id))
        for (const value of [p.alias, p.position, p.interval, p.gaze, p.holding]) assert.ok(text.includes(value), value)
      }
      assert.equal(await region.getByText(/第二秒.*怀表.*渡哥.*桌左.*右手.*渡哥.*桌右.*左手/).count(), 1)
      const desktop = page.viewportSize()
      for (const size of [desktop, { width: 375, height: 768 }]) {
        await page.setViewportSize(size)
        await region.scrollIntoViewIfNeeded()
        assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth))
        await page.screenshot({ path: output + '/twins-' + size.width + '.png' })
      }
      await page.setViewportSize(desktop)
      await closeCanvasDetails(page)
    }
    if (deliverImages) {
      const runtime = await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)
      assert.deepEqual(runtime.runs, [])
      assert.deepEqual(runtime.current_outputs, {})
      assert.deepEqual(canvas.document.edges, [])
      assert.deepEqual(canvas.document.input_order, {})
      assert.equal(card.shot_id, result.still_positions[0].approach_id)
      const target = card.productions[0].model_card_id
      const node = page.locator('article[data-card-id="' + target + '"]')
      const shot = await openCanvasCard(page, card.id)
      await shot.getByRole('button', { name: /^定位制作卡 / }).first().click({ timeout: 5000 })
      await page.locator('article[data-card-id="' + target + '"][data-selected="true"]').waitFor({ timeout: 5000 })
      await node.getByRole('button', { name: /^移动布局/ }).press('ArrowDown')
      const model = await openCanvasCard(page, target)
      for (const text of ['镜头 1', '起始图', '汽笛前', '汽笛后转身', '缺正文', fields.拍法]) {
        await model.getByText(text, { exact: false }).first().waitFor({ timeout: 5000 })
      }
      assert.match(await model.innerText(), /关联 0[\s\S]*已采用 0/)
      await model.screenshot({ path: output + '/still-owner.png' })
      await closeCanvasDetails(page)
      const editor = await openCanvasCard(page, card.id)
      await editor.getByRole('button', { name: '编辑镜头名称' }).click()
      const name = editor.getByRole('textbox', { name: '镜头名称', exact: true })
      await name.fill('晨雾空镜')
      await name.press('Enter')
      await closeCanvasDetails(page)
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      const saved = await read(studio + '/generation-canvases/' + deliveryReceipt.canvas_id + query)
      const renamed = saved.document.cards.find(row => row.id === card.id)
      assert.equal(renamed.name, '晨雾空镜')
      assert.deepEqual(renamed.productions, card.productions)
      assert.deepEqual(renamed.production_positions, card.production_positions)
      await page.reload()
      await (await openCanvasCard(page, target)).getByText('晨雾空镜', { exact: false }).first().waitFor()
      await closeCanvasDetails(page)
    }
    await click('更多操作')
    await click('专业设计')
    await click(deliverImages ? '晨雾空镜 · 本镜安排' : '镜头 1 · 本镜安排')
    assert.equal(await page.getByLabel('设计要求').inputValue(), basisCheck ? '平视跟拍' : '固定全景\n固定机位留白')
    await page.reload()
    await page.getByText(fields.画面, { exact: false }).first().waitFor()
    await page.goto(list)
    const existing = page.getByRole('region', { name: '已有画布' })
    const link = name => existing.getByRole('link', { name, exact: true })
    await link(plan.name).waitFor({ timeout: 5000 })
    await existing.getByRole('button', { name: '拍摄设计' }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('region', { name: '尚未交付' }).count(), 0)
    assert.equal(await existing.getByRole('listitem').count(), 1)
    if (pairedEntry) {
      for (const entry of [link(plan.name).getByText(plan.name), link(plan.name), link('打开画布')]) {
        const box = await entry.boundingBox()
        assert.ok(box)
        await entry.click({ position: { x: 12, y: box.height / 2 } })
        await page.waitForURL('**/canvases/' + deliveryReceipt.canvas_id)
        await page.getByText(fields.画面, { exact: false }).first().waitFor()
        await page.goto(list)
      }
      await page.goto(url + '&edit=' + id + '&panel=script')
      await click('查看画布')
    }
    await click('拍摄设计')
    await page.getByRole('button', { name: '手写一镜', exact: true }).waitFor()
    await page.getByLabel('拟交付第 1 场', { exact: true }).check()
    const scope = page.getByRole('region', { name: '交付准备预览' })
    await scope.getByText(deliverImages ? '请核对原画布与方案差异' : '可复用原镜头', { exact: true }).waitFor({ timeout: 5000 })
    assert.doesNotMatch(await scope.innerText(), /拟新增 1 镜/)
    assert.equal(await button.count(), 0)
    await click('取消拟交付')
    if (overrideImage) {
      await click('查看设计差异')
      const panel = page.getByRole('region', { name: '设计差异' })
      await panel.waitFor()
      assert.equal(await panel.getByRole('checkbox', { name: '一起采用配套声画' }).count(), 0)
      await click('收起设计差异')
    }
    let currentRevision = canvas.revision
    if (pairedEntry) {
      const name = '空厂长镜'
      await page.getByLabel('方案名称', { exact: true }).fill(name)
      const savedName = page.waitForResponse(r => r.url().includes('/shooting-plans/' + plan.id) && r.request().method() === 'PUT')
      await click('保存方案')
      assert.ok((await savedName).ok())
      const canvasUrl = studio + '/generation-canvases/' + canvas.id + query
      const renamed = await read(canvasUrl)
      assert.deepEqual(renamed.document, { ...canvas.document, name })
      assert.deepEqual(await read(detail), (await (await savedName).json()).data)
      await page.getByLabel('拟交付第 1 场', { exact: true }).check()
      await scope.getByText('可复用原镜头', { exact: true }).waitFor({ timeout: 5000 })
      await click('返回画布列表')
      await link(name).waitFor({ timeout: 5000 })
      await click('更多 · ' + name)
      await page.getByRole('menuitem', { name: '重命名' }).click()
      const finalName = '远处汽笛'
      await page.getByLabel('新名称').fill(finalName)
      const patch = page.waitForResponse(r => r.url().includes('/canvases/' + canvas.id + '/name') && r.request().method() === 'PATCH')
      await click('保存名称')
      assert.ok((await patch).ok())
      await link(finalName).waitFor({ timeout: 5000 })
      const finalCanvas = await read(canvasUrl)
      const finalPlan = await read(detail)
      assert.deepEqual(finalCanvas.document, { ...canvas.document, name: finalName })
      assert.deepEqual(finalPlan, { ...result, name: finalName, revision: result.revision + 2,
        first_delivery: deliveryReceipt, renamed_canvas_revision: finalCanvas.revision })
      await click('拍摄设计')
      assert.equal(await page.getByLabel('方案名称', { exact: true }).inputValue(), finalName)
      await page.getByLabel('拟交付第 1 场', { exact: true }).check()
      await scope.getByText('可复用原镜头', { exact: true }).waitFor({ timeout: 5000 })
      currentRevision = finalCanvas.revision
      const endpoint = path + '/canvases/' + canvas.id + '/name' + query
      const invalid = await other.request.patch(endpoint, { data: { name: '长'.repeat(129), expected_revision: currentRevision } })
      assert.equal(invalid.status(), 422)
      assert.deepEqual(await read(detail), finalPlan)
      assert.deepEqual(await read(canvasUrl), finalCanvas)
    }
    const summary = await read(path + '/canvases' + query)
    assert.equal(summary.pagination.total, 1)
    assert.equal((await page.request.post(endpoint, { data: body })).status(), 409)
    const preview = await read(detail + '/discard-preview')
    assert.equal(preview.canvas.id, canvas.id)
    assert.equal((await page.request.delete(detail + '?token=' + preview.token)).status(), 409)
    const remove = path + '/canvases/' + canvas.id + query + '&expected_revision=' + currentRevision
    assert.equal((await page.request.delete(remove)).status(), 409)
    assert.equal((await read(path + '/canvases' + query)).pagination.total, 1)
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
    const after = await send(controls)
    for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']) assert.deepEqual(after[key], before[key])
    assert.deepEqual((await read(detail)).first_delivery, deliveryReceipt)
    if (pairedEntry) {
      const isolated = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
      await page.goto(list)
      await link(isolated.document.name).waitFor()
      await link('远处汽笛').waitFor()
      assert.equal(await existing.getByRole('listitem').count(), 2)
      assert.equal((await read(path)).canvas_count, 2)
      assert.equal((await read(path)).undelivered_count, 0)
      assert.equal(await existing.getByRole('button', { name: '拍摄设计' }).count(), 1)
      console.log('Independent canvas', isolated.id)
    }
    console.log(deliveryReceipt, currentRevision)
    return
  }
  if (resume) {
    assert.equal(result.shots[0].intent, fields.创作意图)
    assert.equal(await intent.inputValue({ timeout: 3000 }), '续编镜头')
    await click('返回画布列表')
    await click('放弃修改')
    await click(plan.name)
    await page.getByRole('button', { name: '恢复镜头输入' }).click({ timeout: 4000 })
    assert.equal(await intent.inputValue(), '续编镜头')
    await page.getByRole('group', { name: '编辑镜头' }).getByRole('button', { name: '取消', exact: true }).click()
  }
  assert.deepEqual(result.direction, initial.direction)
  assert.equal((await send(path + '/shooting-plans'))[0].storyboard_scene_count, images ? 0 : 1)
  if (images) {
    if (spans) {
      const [a, b] = result.shots[0].staging.players
      assert.equal(b.spans, undefined)
      assert.equal(a.spans[0].reference.file_id, image)
      assert.equal(a.spans[0].reference.input_order, 1)
      assert.equal((await send(studio + '/files/' + image)).plan_locations[1].span_id, a.spans[0].id)
    }
    assert.deepEqual(result.shots[0].staging.players.map(p => p.participant_id), ['player0', 'player1'])
    if (uses) assert.equal(result.shots[0].staging.players[1].reference.file_id, image)
    else assert.ok(!result.shots[0].staging.players[1].reference)
    assert.equal(result.shots[0].staging.players[0].reference.file_id, image)
    assert.equal(result.shots[0].staging.players[0].reference.input_order, 2)
    assert.equal((await send(studio + '/files/' + image)).plan_locations[0].participant_id, 'player0')
  }
  assert.equal(result.shots.length, 1)
  assert.deepEqual(result.shots[0].item_ids, ['dawn'])
  await page.getByRole('button', { name: '手写一镜', exact: true }).waitFor()
  if (transition === 'alternative') await planStills(['image'], await uploadStill())
  if (still || bridge) {
    const file = await uploadStill()
    const expected = result.shots
    const purposes = bridge ? ['start_frame', 'end_frame', 'image'] : ['start_frame', 'end_frame', 'key_frame', 'image', 'external']
    await planStills(purposes, file)
    assert.deepEqual(result.shots, expected)
    assert.deepEqual(result.video_positions, [])
    assert.deepEqual(result.still_positions.map(row => row.position.purpose), purposes)
    assert.equal(new Set(result.still_positions.map(row => row.position.position_id)).size, purposes.length)
    if (still) assert.equal(result.still_positions[4].source, '外拍组')
    assert.equal(result.still_positions.find(row => row.position.purpose === 'image').file_id, file)
  }
  const progress = async session => {
    const toggle = session.getByText('查看未交付成果', { exact: true })
    await toggle.click({ timeout: 5000 })
    const region = session.getByRole('region', { name: '未交付成果' })
    const text = await region.innerText({ timeout: 5000 })
    assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth))
    await toggle.click()
    return text
  }
  if (still) {
    await click('返回画布列表')
    await click(plan.name)
    const planned = await progress(page)
    assert.match(planned, /第 1 镜.*已规划/)
    assert.match(planned, /起始图.*缺正文.*待素材/)
    assert.match(planned, /独立图片.*缺正文.*已指定素材/)
    assert.match(planned, /外部制作.*外拍组/)
    const purposes = result.still_positions.map(row => row.position.purpose)
    for (const [i, purpose] of purposes.slice(0, 4).entries()) {
      const field = page.getByLabel('图片提示词正文').nth(i)
      await field.waitFor({ timeout: 4000 })
      const text = await field.inputValue()
      assert.ok(text.includes('清晨空厂 · ' + purpose) && text.includes('固定全景'), text)
      assert.equal(text.includes('转身'), purpose === 'end_frame')
      await field.fill(text + '，晨光')
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await page.getByRole('button', { name: '保存图片正文' }).nth(i).click()
      result = (await (await saved).json()).data
      assert.deepEqual(await send(detail), result)
      assert.equal(result.position_prompts[i].basis.position.position.purpose, purpose)
    }
    const first = page.getByLabel('图片提示词正文').first()
    await first.fill('本地草稿')
    await click('图片与外部制作')
    await page.getByLabel('制作用途').waitFor()
    assert.equal(await first.inputValue({ timeout: 1500 }), '本地草稿')
    await page.getByRole('button', { name: /^取\s*消$/ }).click()
    assert.equal(await first.inputValue(), '本地草稿')
  }
  if (video) {
    assert.equal(result.video_models.mill, 'story-video-model')
    await page.getByRole('button', { name: '直配视频' }).click({ timeout: 5000 })
    if (margin) {
      await click('拆分本段')
      await page.getByLabel('接点秒数').fill('7')
      await page.getByLabel('共享动作接点').fill(joint)
      await page.getByLabel('承接方式').fill(corridor ? joint : '保持姿态，不多敲或提前转身')
      if (transition) await page.getByLabel('承接画面来源').selectOption(
        transition === 'alternative' ? 'image:' + result.still_positions[0].file_id : transition)
      if (bridge) await page.getByLabel('承接画面来源').selectOption('last_frame', { timeout: 3000 })
      await page.getByLabel('声音起止').first().fill('第七秒结束第三声')
      await page.getByLabel('声音起止').last().fill('不重放第三声')
      if (deliverVideo) {
        await page.getByLabel('本镜起始状态').fill('门前举手')
        await page.getByLabel('本镜结束状态').fill('背对门')
        await page.getByLabel('动作与运镜').first().fill('跟拍，敲门三声')
        await page.getByLabel('动作与运镜').last().fill(stunt ? '保持跟拍，转身翻窗' : '保持跟拍，转身')
        await page.getByRole('button', { name: '更换本段模型' }).last().click()
        await click(stunt || transition ? 'viduq3-turbo' : '第二模型')
        await page.getByText(/混用模型/).first().waitFor()
      }
      if (follow) {
        await page.getByLabel('本镜结束状态').fill('背对门')
        await page.getByLabel('动作与运镜').last().fill('转身，带出走廊')
      }
      if (videoPrompt) {
        await page.getByLabel('本镜起始状态').fill('门前举手', { timeout: 4000 })
        await page.getByLabel('本镜结束状态').fill('背对门')
        await page.getByLabel('动作与运镜').first().fill('缓推，敲门三声')
        await page.getByLabel('停顿').first().fill('每声之间停一秒')
      }
      await page.getByLabel('承担次数').first().fill('3')
      await page.getByLabel('承担次数').last().fill('0')
      assert.match(await page.getByRole('group', { name: /主拍法/ }).innerText(), /5 \/ 8\s+秒/)
      await page.getByRole('button', { name: '按使用范围匹配生成时长' }).click({ timeout: 3000 })
      assert.deepEqual(await page.getByLabel('生成秒数').evaluateAll(inputs => inputs.map(i => i.value)), ['8', '5'])
    } else {
      await page.getByLabel('生成秒数').fill('5')
      if (!segments && !uses) {
        await page.getByLabel('本镜起始状态').fill('空厂静默', { timeout: 3000 })
        await page.getByLabel('本镜结束状态').fill('汽笛渐远')
      }
    }
    assert.match(await page.getByRole('group', { name: /主拍法/ }).innerText(), /提示词限制未知/)
    const updated = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('保存视频安排')
    const response = await updated
    assert.ok(response.ok(), await response.text())
    result = (await response.json()).data
    if (stunt) {
      const [first, second] = result.video_positions
      const span = result.shots[0].staging.players[0].spans[0]
      const input = { file_id: stuntFile.id, role: 'reference', treatment: '原图',
        sources: [{ participant_id: 'player0', span_id: span.id }] }
      if (multi) {
        assert.notEqual(image, stuntFile.id)
        const mode = subjects ? 'subject_reference' : 'first_last_frames'
        const ratio = subjects ? '16:9' : 'auto'
        await send(api + '/api/v1/llm/models/story-video-model', {
          name: subjects ? 'viduq3' : 'viduq3-pro', capability_profile: { video_modes: {
            text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5, 8] } },
            [mode]: { supported: true, ratios: [ratio], reference_kinds: ['image'], max_references: 2,
              duration_by_resolution: { '720p': [8] } },
          } },
        }, 'PATCH')
        const shared = { file_id: image, treatment: '原图', sources: [{ participant_id: 'player0' }, { participant_id: 'player1' }] }
        Object.assign(first, { mode, ratio, references: ['image', 'image'], image_inputs: subjects
          ? shared.sources.map(source => ({ ...shared, role: 'subject', sources: [source] }))
          : [{ ...shared, role: 'start_frame' }, { ...shared, role: 'end_frame' }] })
      }
      const inputs = multi ? [input, { ...input, file_id: image, sources: [{ participant_id: 'player1' }] }] : [input]
      const edit = response.request().postDataJSON()
      const saveInputs = image_inputs => send(detail, { ...edit, revision: result.revision,
        plan_video: [first, { ...second, mode: 'reference_images', references: image_inputs.map(() => 'image'), image_inputs }] }, 'PUT')
      if (multi) {
        await assert.rejects(saveInputs([{ ...input, role: 'subject' }, { ...input, role: 'start_frame' }]), /422.*互斥/)
        await assert.rejects(saveInputs(Array(8).fill(input)), /422.*超出/)
        await assert.rejects(saveInputs([{ ...input, sources: [...input.sources, ...input.sources] }]), /422.*原件/)
        result = await saveInputs([input, { ...input, treatment: '裁剪左侧' }])
        await click('返回画布列表')
        const editing = page.waitForRequest(r => r.url().endsWith(plan.id + '/editor') && r.method() === 'POST')
        await click(plan.name)
        edit.edit_token = (await editing).postDataJSON().edit_token
        await page.getByLabel('拟交付第 1 场', { exact: true }).check()
        await page.getByRole('region', { name: '交付准备预览' }).getByText(/裁剪左侧/).waitFor({ timeout: 5000 })
        assert.equal(await page.getByRole('button', { name: '交付并打开新画布', exact: true }).count(), 0)
        assert.deepEqual(await send(detail), result)
      }
      result = await saveInputs(inputs)
      if (deliverText) {
        const shot_id = result.shots[0].id
        const save = patch => send(detail, { ...edit, plan_video: undefined, revision: result.revision, ...patch }, 'PUT')
        result = await save({ plan_still: { shot_id, approach_id: shot_id,
          position: { position_id: 'opening', purpose: 'start_frame', intent: '清晨空厂', ...(replacePrompt && { start: '门前举手' }) } } })
        const ref = { ...span.reference }
        delete ref.input_order
        const references = [{ ...ref, participant_id: 'player0', span_id: span.id }]
        const write = (row, text, refs = []) => save({ write_prompt: { shot_id, approach_id: shot_id,
          position_id: row.position.position_id, purpose: row.position.purpose, text, references: refs } })
        if (fillPrompt) {
          console.log(output)
          fillLater = async (token, revise = false) => {
            edit.edit_token = token
            const player = result.shots[0].staging.players[0]
            const face = { ...player.reference, participant_id: player.participant_id }
            delete face.input_order
            result = await write(result.still_positions[0], revise ? '晨光' : imageText, [face])
            if (revise) result = await write(first, '只听见三声敲门')
            result = await write(second, revise ? '镜头紧随转身，一跃翻窗' : videoText, references)
          }
        } else {
          await assert.rejects(write(first, '越界', references), /422.*本位置/)
          result = await write(first, '临时代号 R' + 'a'.repeat(32))
          const stale = await page.request.post(detail + '/first-delivery' + query, { data: {
            shot_id, scene_id: 'mill', revision: result.revision, basis_version: result.basis_version, edit_token: edit.edit_token,
          } })
          assert.equal(stale.status(), 409, await stale.text())
          assert.match(await stale.text(), /未解析的素材代号/)
          assert.equal((await send(path + '/canvases' + query)).pagination.total, 0)
          const player = result.shots[0].staging.players[0]
          const face = { ...player.reference, participant_id: player.participant_id }
          delete face.input_order
          result = await write(result.still_positions[0], '晨光落在厂房', [face])
          result = await write(first, '敲三声后停住')
          result = await write(second, '转身翻窗', references)
        }
      }
      await click('返回画布列表')
      await click(plan.name)
      await page.getByLabel('拟交付第 1 场', { exact: true }).waitFor({ timeout: 5000 })
    }
    if (uses) {
      const shared = { file_id: image, role: 'reference', treatment: '原图',
        sources: [{ participant_id: 'player0' }, { participant_id: 'player1' }] }
      const row = { ...result.video_positions[0], mode: 'reference_images', references: ['image'], image_inputs: [shared] }
      const body = { ...response.request().postDataJSON(), revision: result.revision, plan_video: [row] }
      const saved = await send(detail, body, 'PUT')
      assert.deepEqual(saved.video_positions[0].image_inputs, [shared])
      const usesByMember = (await send(studio + '/files/' + image)).plan_locations.filter(r => r.position_id === row.position.position_id)
      assert.deepEqual(usesByMember.map(r => r.participant_id), ['player0', 'player1'])
      assert.deepEqual(await send(detail), saved)
      const invalid = async (image_inputs, message) => {
        const invalidRow = { ...row, references: image_inputs.map(() => 'image'), image_inputs }
        await assert.rejects(send(detail, { ...body, revision: saved.revision, plan_video: [invalidRow] }, 'PUT'), message)
        assert.deepEqual(await send(detail), saved)
      }
      await invalid([{ ...shared, role: 'subject' }, { ...shared, role: 'start_frame' }], /422.*互斥/)
      await invalid([{ ...shared, file_id: 'wrong' }], /422.*原件/)
      await invalid(Array(8).fill(shared), /422.*超出/)
      result = saved
    }
    if (bridge) {
      const [first] = result.video_positions
      assert.deepEqual(first.segment.bridge, { kind: 'last_frame', position_id: first.position.position_id })
      assert.deepEqual(await send(detail), result)
      if (follow) {
        await page.locator('p').filter({ hasText: /7–12 秒.*可编写.*等待前段输出的文件末帧/ }).waitFor({ timeout: 3000 })
        await page.getByLabel('拟交付第 1 场', { exact: true }).check()
        const scope = page.getByRole('region', { name: '交付准备预览' })
        await scope.getByLabel('纳入主拍法').uncheck()
        await scope.getByLabel('主拍法 · 纳入视频位置 2').check()
        assert.match(await scope.innerText(), /7–12 秒.*待素材.*等待前段输出的文件末帧.*拟新增 1 镜.*制作位置 1/s)
        await click('取消拟交付')
        assert.deepEqual(await storyboardRequests(await device(), controls).send(detail), result)
      }
      for (const value of ['manual', 'image:' + result.still_positions[2].file_id]) {
        await click('直配视频')
        assert.ok(await page.getByRole('button', { name: '拆分本段' }).first().isDisabled())
        assert.ok(await page.getByRole('button', { name: '合并下一段' }).first().isDisabled())
        await page.getByLabel('承接画面来源').selectOption(value)
        const updated = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('保存视频安排')
        result = (await (await updated).json()).data
        assert.deepEqual(result.video_positions[0].segment.bridge, value === 'manual' ? { kind: 'manual' } :
          { kind: 'alternative', file_id: result.still_positions[2].file_id })
        if (follow && value === 'manual') {
          const body = page.getByLabel('视频提示词正文').last()
          const draft = await body.inputValue({ timeout: 4000 })
          assert.match(draft, /第三声已落，尚未转身.*转身，带出走廊.*不重放第三声/s)
          assert.doesNotMatch(draft, /图\d|第七秒结束第三声/)
          await body.fill(draft + '，停稳')
          const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
          await page.getByRole('button', { name: '保存视频正文' }).last().click()
          result = (await (await receipt).json()).data
          assert.deepEqual(result.position_prompts[0].references ?? [], [])
          await click('返回画布列表')
          await click(plan.name)
          assert.equal(await body.inputValue(), draft + '，停稳')
          await page.locator('p').filter({ hasText: /7–12 秒.*可编写.*保持姿态，不多敲或提前转身.*等待人工选帧.*暂不可提交/ }).waitFor({ timeout: 3000 })
        }
        assert.deepEqual(result.video_positions[1].references, [])
        assert.deepEqual(await send(detail), result)
      }
    }
    if (follow) {
      const file = result.still_positions[2].file_id
      const locations = async () => (await send(studio + '/files/' + file)).plan_locations
      assert.equal((await locations()).length, 2)
      assert.equal((await send(detail + '/discard-preview')).plan.references.length, 2)
      const changeStill = async attach => {
        await page.getByRole('button', { name: '修改制作位置' }).nth(2).click()
        if (attach) {
          await click('复用项目图片')
          await page.getByTitle('mill', { exact: true }).click()
        } else await page.getByRole('button', { name: /解除图片/ }).click()
        const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('保存制作位置')
        const next = (await (await saved).json()).data
        assert.deepEqual(next.video_positions, result.video_positions)
        assert.deepEqual(next.shots, result.shots)
        assert.deepEqual(next.position_prompts, result.position_prompts)
        result = next
        assert.deepEqual(await send(detail), result)
      }
      await changeStill(false)
      assert.deepEqual((await locations()).map(row => row.purpose), ['固定承接'])
      assert.equal((await page.request.delete(studio + '/files/' + file)).status(), 409)
      const stillId = result.still_positions[2].position.position_id
      await click('直配视频')
      await page.getByLabel('承接画面来源').selectOption('still:' + stillId, { timeout: 3000 })
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存视频安排')
      result = (await (await saved).json()).data
      assert.deepEqual(result.video_positions[0].segment.bridge, { kind: 'follow_still', still_id: stillId })
      assert.deepEqual(await locations(), [])
      await page.getByText(/动态跟随替代画面.*等待图片/).first().waitFor({ timeout: 4000 })
      const pending = page.locator('p').filter({ hasText: /7–12 秒.*动态承接等待图片/ })
      await pending.waitFor({ timeout: 3000 })
      const progressBefore = await progress(page)
      assert.match(progressBefore, /0–7 秒.*缺正文/)
      assert.match(progressBefore, /7–12 秒.*已有正文.*待素材/)
      await changeStill(true)
      const progressAfter = await progress(page)
      assert.match(progressAfter, /7–12 秒.*已有正文.*已指定素材.*核对首帧/)
      assert.equal(progressAfter.match(/0–7 秒.*/)[0], progressBefore.match(/0–7 秒.*/)[0])
      await page.locator('p').filter({ hasText: /7–12 秒.*动态承接图片已绑定/ }).waitFor({ timeout: 3000 })
      await changeStill(false)
      await pending.waitFor({ timeout: 3000 })
      assert.deepEqual(await locations(), [])
      await changeStill(true)
      assert.deepEqual((await locations()).map(row => row.purpose), ['图片安排', '动态承接'])
      assert.deepEqual(result.video_positions[1].references, [])
      await page.getByText(/动态跟随替代画面.*核对原件/).first().waitFor({ timeout: 4000 })
    }
    if (videoPrompt) {
      const texts = page.getByLabel('视频提示词正文')
      await texts.first().waitFor({ timeout: 4000 })
      assert.match(await texts.first().inputValue(), /门前举手.*连续跟拍.*缓推，敲门三声.*每声之间停一秒.*第七秒结束第三声.*尚未转身.*余量 1 秒.*保持/s)
      assert.doesNotMatch(await texts.first().inputValue(), /完整呈现敲门与转身/)
      assert.equal(await texts.count(), 1)
      await page.locator('p').filter({ hasText: /7–12 秒.*请补充本段动作与运镜/ }).waitFor({ timeout: 4000 })
      const commitVideo = async (button, continuation) => {
        const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        if (continuation) {
          receipt.catch(() => {})
          await continueEditing(button, texts.first(), continuation)
        } else await button.click()
        const response = await receipt
        assert.ok(response.ok(), await response.text())
        result = (await response.json()).data
        assert.deepEqual(await send(detail), result)
      }
      const savePrompt = page.getByRole('button', { name: '保存视频正文' })
      if (references) {
        await page.getByRole('checkbox', { name: /翻窗背影/ }).check({ timeout: 4000 })
        await page.getByRole('checkbox', { name: /正面体态参考/ }).check()
      }
      if (dynamic) {
        await page.getByText('展开预览', { exact: true }).first().click({ timeout: 3000 })
        await texts.first().fill('开头，结尾')
        await texts.first().evaluate(el => el.setSelectionRange(2, 2))
        await page.getByRole('button', { name: /插入动态文字.*摄影机全程跟拍/ }).first().click()
        assert.equal(await page.getByLabel('当前展开全文').first().textContent(), '开头摄影机全程跟拍，结尾')
      }
      await commitVideo(savePrompt.first(), resume && '续编正文')
      if (resume) {
        assert.equal(await texts.first().inputValue(), '续编正文')
        await click('返回画布列表')
        await click(plan.name)
        assert.equal(await texts.first().inputValue(), result.position_prompts[0].text)
        await page.getByRole('button', { name: '恢复视频正文输入' }).click({ timeout: 4000 })
        assert.equal(await texts.first().inputValue(), '续编正文')
        await click('取消编辑')
      }
      const first = result.position_prompts[0]
      assert.equal(first.basis.position.segment.count, 3)
      await click('直配视频')
      await page.getByLabel('动作与运镜').last().fill('第三声后转身，带出走廊')
      await page.getByLabel('对白', { exact: true }).last().fill('谁在那儿')
      await commitVideo(page.getByRole('button', { name: '保存视频安排' }))
      await texts.nth(1).waitFor()
      const tail = await texts.nth(1).inputValue()
      assert.match(tail, /第三声已落，尚未转身.*第三声后转身，带出走廊.*谁在那儿.*不重放第三声.*背对门/s)
      assert.doesNotMatch(tail, /敲门三声|第七秒结束第三声|每声之间/)
      await texts.nth(1).fill(tail.replace('不重放第三声', ''))
      await page.getByText(/请核对覆盖和先后顺序.*不重放第三声/).waitFor()
      await texts.nth(1).fill(tail + '，停稳')
      if (references) {
        assert.equal(await page.getByRole('checkbox', { name: /翻窗背影/ }).count(), 1)
        await page.getByRole('checkbox', { name: /正面体态参考/ }).last().check()
      }
      await commitVideo(savePrompt.nth(1))
      assert.deepEqual(result.position_prompts[0], first)
      assert.equal(result.position_prompts[1].basis.position.segment.count, 0)
      assert.equal(result.position_prompts[1].text, tail + '，停稳')
      if (references) {
        await click('图片与外部制作')
        await page.getByLabel('制作用途').selectOption('image')
        await page.getByLabel('制作要求').fill('姿态特写')
        await commitVideo(page.getByRole('button', { name: '保存制作位置' }))
        await page.getByLabel('图片提示词正文').fill('青年背影')
        await page.getByRole('group', { name: /独立图片 · 按设计编写/ }).getByRole('checkbox', { name: /翻窗背影/ }).check()
        await commitVideo(page.getByRole('button', { name: '保存图片正文' }))
        assert.deepEqual(result.position_prompts.map(p => p.references.map(r => r.purpose)),
          [['翻窗背影', '正面体态参考'], ['正面体态参考'], ['翻窗背影']])
        assert.ok(result.position_prompts.every(p => p.references.every(r => r.file_id === image)))
      }
    }
    if (handoff) {
      await click('直配视频')
      await page.getByRole('button', { name: '拆分本段' }).first().click()
      await page.getByLabel('接点秒数').first().fill('5')
      await page.getByLabel('共享动作接点').first().fill('第二声后，手向门移动')
      await page.getByLabel('承担次数').first().fill('2')
      await page.getByLabel('承担次数').nth(1).fill('1')
      await click('按使用范围匹配生成时长')
      if (local) {
        await page.getByRole('button', { name: '拆分本段' }).first().click()
        await page.getByLabel('接点秒数').first().fill('2')
        await page.getByLabel('共享动作接点').first().fill('右手持伞')
        await page.getByLabel('承担次数').first().fill('0')
        await page.getByLabel('承担次数').nth(1).fill('2')
      }
      const commit = async name => {
        const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click(name)
        result = (await (await saving).json()).data
        assert.deepEqual(result, await send(detail))
      }
      await commit('保存视频安排')
      await page.getByText('请求结构建议', { exact: true }).click()
      await page.getByLabel('建议类型').selectOption('handoff', { timeout: 3000 })
      await page.getByLabel('建议起镜').selectOption(result.shots[0].id)
      await page.getByLabel('本次接点建议').fill('不要重放第三声')
      if (local) await page.getByLabel('允许调整 5 秒接点').check({ timeout: 3000 })
      await click('授权一次接点判断')
      await page.getByText(local ? /2–7 秒.*生成 5 秒/ : /0–7 秒.*生成 8 秒/).first().waitFor({ timeout: 15000 })
      assert.deepEqual(result, await send(detail))
      if (local) {
        await page.getByText(/制作余量 8 → 3 秒/).waitFor({ timeout: 3000 })
        await click('暂不采用')
        assert.deepEqual(result, await send(detail))
        await click('重新查看建议')
      }
      await commit('采用这条接点建议')
    }
    if (margin) {
      assert.equal(result.shots.length, 1)
      assert.equal(result.shots[0].duration, 12)
      assert.deepEqual(result.video_positions.map(v => [v.start_seconds, v.end_seconds, v.seconds, v.segment.count]),
        local ? [[0, 2, 5, 0], [2, 7, 5, 3], [7, 12, 5, 0]] : [[0, 7, 8, 3], [7, 12, 5, 0]])
      assert.equal(result.video_positions.at(-2).position.end, joint)
      assert.equal(result.video_positions.at(-1).position.start, joint)
    } else {
      assert.equal(result.video_positions[0].seconds, 5)
      if (!segments && !uses) {
        assert.match(await page.getByLabel('视频提示词正文').inputValue(), /起始状态：空厂静默.*结束状态：汽笛渐远/s)
      }
    }
    assert.deepEqual(result, await send(detail))
  }
  if (deliverVideo) {
    console.log(result.video_positions)
    const other = await device()
    const { send: read } = storyboardRequests(other, controls)
    if (replacePrompt) {
      ruleText = await page.getByLabel('视频提示词正文').first().inputValue({ timeout: 5000 })
      assert.match(ruleText, /跟拍，敲门三声/)
      const field = page.getByLabel('图片提示词正文').first().locator('xpath=ancestor::fieldset[1]')
      await field.getByText('智能编写', { exact: true }).click({ timeout: 5000 })
      await field.getByRole('button', { name: '授权智能编写' }).click({ timeout: 5000 })
      imageText = await page.getByLabel('智能编写候选').inputValue({ timeout: 20000 })
      assert.equal(imageText, '桌左青年，柔光')
      console.log('智能稿与规则稿', imageText, ruleText)
    }
    const pair = (pairedVideo || corridor) && await (await import('./pairedVideo.mjs')).prepareTrial({
      page, device, updates, studio, path, query, plan, result, corridor, read, send, controls, api, list, fixture, continuity, manualSeven, frameVersions, archive: archiveRecovery,
    })
    const prepared = await send(controls)
    const baseline = await read(api + '/api/v1/film/tasks')
    if (layout) {
      await click('返回画布列表')
      await matrix.start(list, plan.name)
    }
    await page.getByLabel(t('拟交付第 {{count}} 场').replace('{{count}}', 1), { exact: true }).check()
    const button = page.getByRole('button', { name: t('交付并打开新画布'), exact: true })
    await button.waitFor({ timeout: 5000 })
    if (supplement) {
      const segment = n => page.getByLabel(new RegExp(t('纳入视频位置 {{count}}').replace('{{count}}', n)))
      await segment(1).uncheck()
      await segment(2).uncheck()
      for (const n of [1, 2]) await page.getByLabel(t('纳入图片位置 {{count}}').replace('{{count}}', n), { exact: true }).uncheck()
      await button.waitFor({ timeout: 3000 })
      const deliver = async (action, route) => {
        const response = page.waitForResponse(r => r.url().includes('/' + route + '?'))
        await matrix.activate(action)
        const saved = await response
        assert.ok(saved.ok(), await saved.text())
        const receipt = (await saved.json()).data
        console.log(receipt)
        return [receipt, saved.request()]
      }
      if (layout) await matrix.preview()
      const [first] = await deliver(button, 'first-delivery')
      await page.waitForURL('**/canvases/' + first.canvas_id)
      const canvasUrl = studio + '/generation-canvases/' + first.canvas_id + query
      const readCanvas = () => read(canvasUrl)
      const positions = canvas => canvas.document.fixed_source.shot_basis[first.card_id].video_positions ?? []
      assert.deepEqual(positions(await readCanvas()), [])
      const targetUrl = page.url()
      const box = id => page.locator('article[data-card-id="' + id + '"]').boundingBox({ timeout: 5000 })
      const view = () => page.locator('.generation-world').evaluate(el => getComputedStyle(el).transform)
      let initial, anchor, transform, blocker
      if (placement) {
        if (layout) await matrix.edit(first, readCanvas)
        const { document, revision } = await readCanvas()
        document.cards.push(...['a', 'b', 'c', 'd'].map(id => ({ id, type: 'content.text', text: id })),
          { id: 'draft', type: 'model.text' })
        document.groups = [{ id: 'notes', name: '草稿', card_ids: ['a', 'b'] },
          { id: 'pile', kind: 'stack', name: '比较', card_ids: ['c', 'd'] }]
        document.edges.push({ id: 'manual', source_card: 'a', source_port: 'text', target_card: 'draft', target_port: 'text' })
        document.input_order = { draft: { text: ['manual'] } }
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
        initial = await readCanvas()
        await page.goto(targetUrl)
        await box('draft')
        await moveCanvasCard(page, first.card_id, -1400, 350)
        anchor = await box(first.card_id)
        await moveCanvasCard(page, 'draft', anchor.x + 408, anchor.y + 380)
        await click('缩小')
        anchor = await box(first.card_id)
        blocker = await box('draft')
        transform = await view()
      }
      await page.goto(list)
      await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
        .getByRole('button', { name: t('拍摄设计') }).click({ timeout: 6000 })
      const chosen = page.getByLabel(t('拟交付第 {{count}} 场').replace('{{count}}', 1), { exact: true })
      if (touch && !await chosen.isChecked()) await chosen.tap()
      else await chosen.check()
      if (!placement) await segment(1).uncheck()
      if (layout) await matrix.compare(first, readCanvas)
      const add = page.getByRole('button', { name: t('加入原画布') })
      const [second, request] = await deliver(add, 'add-shots')
      const partial = await readCanvas()
      const shot = c => c.document.cards.find(row => row.id === first.card_id)
      if (placement) {
        assert.equal(await chosen.isChecked(), true)
        assert.deepEqual(partial.document.groups, initial.document.groups)
        assert.deepEqual(partial.document.edges.filter(edge => edge.id === 'manual'), initial.document.edges)
        for (const edge of partial.document.edges.filter(edge => edge.id !== 'manual')) {
          const model = partial.document.cards.find(c => c.id === edge.target_card)
          assert.ok(model.input_bindings.some(input => input.source.card_id === edge.source_card))
        }
        for (const card of initial.document.cards.filter(c => c.id !== first.card_id)) {
          assert.deepEqual(partial.document.cards.find(c => c.id === card.id), card)
        }
        const fileUrl = studio + '/files/' + stuntFile.id
        const usage = (await read(fileUrl)).canvas_locations
        assert.equal(usage.length, 3)
        const replay = await page.request.post(request.url(), { data: request.postDataJSON() })
        assert.deepEqual((await replay.json()).data, second)
        if (navigation) {
          await matrix.activate(page.getByRole('button', { name: /^打开对应镜头|^Open matching shot/ }).first())
          await page.getByRole('button', { name: t('继续完善拍摄方案') }).waitFor({ timeout: 8000 })
          await closeCanvasDetails(page)
          await click('返回拍摄准备')
          await chosen.waitFor({ timeout: 8000 })
          assert.equal(await chosen.isChecked(), true)
          await page.locator('#plan-shot-' + first.shot_id + ':focus').waitFor({ timeout: 5000 })
        }
        await page.goto(targetUrl)
        const ids = shot(partial).productions.map(p => p.model_card_id)
        assert.equal(ids.length, 2)
        const [a, b] = await Promise.all(ids.map(box))
        console.log({ anchor, blocker, a, b, ids, transform })
        assert.deepEqual(await box(first.card_id), anchor)
        assert.equal(await view(), transform)
        assert.ok(a.x >= anchor.x + anchor.width && a.x < anchor.x + anchor.width + 100)
        assert.equal(a.y, anchor.y)
        assert.deepEqual(await box('draft'), blocker)
        assert.ok(a.y + a.height <= blocker.y)
        assert.ok(b.y >= blocker.y + blocker.height)
        assert.equal(b.x, a.x)
        assert.ok(b.y >= a.y + a.height)
        await page.reload()
        assert.deepEqual(await Promise.all(ids.map(box)), [a, b])
        const details = await openCanvasCard(page, first.card_id)
        const beforeLocate = await view()
        await matrix.activate(details.getByRole('button', { name: /^定位制作卡 |^Locate production card / }).first())
        await page.locator('article[data-card-id="' + ids[0] + '"][data-selected="true"]').waitFor({ timeout: 5000 })
        if (await details.isVisible()) await closeCanvasDetails(page)
        assert.notEqual(await view(), beforeLocate)
        await matrix.activate(page.getByRole('button', { name: t('返回定位处') }))
        assert.equal(await view(), beforeLocate)
        if (navigation) {
          await page.locator('article[data-card-id="' + first.card_id + '"][data-selected="true"]:focus').waitFor({ timeout: 4000 })
          const current = structuredClone(script)
          current.scenes[0].items[0].text = '夜幕降临，工厂灯光亮起。'
          await send(path, { structured_script: current }, 'PATCH')
          for (let i = 0; i < 10; i++) {
            await send(path + '/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID(), undefined, 'POST')
          }
          const chapter = await read(path)
          const adopted = await read(detail)
          const model = await openCanvasCard(page, ids[0])
          await matrix.activate(model.getByRole('button', { name: t('定位镜头'), exact: true }))
          await page.getByRole('button', { name: t('继续完善拍摄方案') }).waitFor()
          const leaving = await view()
          console.log('切换前视口', leaving)
          await click('继续完善拍摄方案')
          const shotId = partial.document.fixed_source.shot_basis[first.card_id].shot.id
          await page.locator('#plan-shot-' + shotId + ':focus').waitFor({ timeout: 6000 })
          await matrix.activate(page.getByText(t('核对剧本差异'), { exact: true }))
          const changes = await page.getByRole('region', { name: t('剧本变化') }).innerText()
          for (const text of [t('方案留存稿'), t('当前正式剧本'), script.scenes[0].items[0].text, current.scenes[0].items[0].text]) assert.ok(changes.includes(text), changes)
          await click('返回画布')
          await page.waitForURL(targetUrl)
          assert.equal(await view(), leaving)
          // 概览和剧本都通往该配对，逐层返回仍须回各自入口。
          const dashboard = origin + '/projects/canvas-project?tab=dashboard'
          // 概览仅列三章，后续组从章节表格进入同一配对。
          const fromTable = index > 1
          await page.goto(fromTable ? url : dashboard)
          if (fromTable) await page.locator('[data-chapter-canvas="' + id + '"]').click()
          else {
            await page.getByRole('group', { name: t('选择章节') }).getByRole('button', { name: title }).click()
            await click('画布')
          }
          const drawer = page.getByRole('dialog').filter({ hasText: t('新建画布') })
          const openPair = async (search = '') => {
            if (search) await drawer.getByRole('textbox', { name: t('搜索画布名称') }).fill(search)
            else if (page.viewportSize().width < 768) await matrix.activate(drawer.getByRole('button', { name: t('下一页'), exact: true }))
            else await matrix.activate(drawer.getByTitle('2', { exact: true }))
            const link = drawer.getByRole('link', { name: result.name, exact: true })
            await matrix.activate(link)
            await page.waitForURL(targetUrl)
            await click('返回章节画布')
            await link.and(page.locator(':focus')).waitFor({ timeout: 8000 })
            assert.equal(await drawer.getByRole('textbox', { name: t('搜索画布名称') }).inputValue(), search)
            if (!search && page.viewportSize().width < 768) await drawer.getByText('2 / 2', { exact: true }).waitFor()
            else if (!search) assert.equal(await drawer.locator('.ant-pagination-item-active').innerText(), '2')
            await drawer.getByRole('button', { name: t('返回'), exact: true }).click()
          }
          await openPair()
          await page.waitForURL(fromTable ? url : dashboard, { timeout: 5000 })
          await page.goto(url)
          const queryField = page.getByLabel(t('搜索章节'), { exact: true })
          await queryField.fill(title)
          await click(new RegExp(title + ' · (编辑章节|Edit chapter)'))
          await click('剧本')
          const action = page.getByRole('textbox', { name: t('动作'), exact: true }).first()
          await action.press('Home')
          await action.press('ArrowRight')
          const scroll = () => action.evaluate(el => el.closest('.ant-drawer-body').scrollTop)
          const enter = page.getByRole('button', { name: t('查看画布'), exact: true })
          if (touch) await enter.scrollIntoViewIfNeeded()
          else if (layout) {
            await enter.hover()
            await page.mouse.wheel(0, 24)
            await page.waitForFunction(() => document.querySelector('.chapter-script-active .ant-drawer-body')?.scrollTop > 0)
            await enter.click({ trial: true })
          }
          const beforeScroll = layout && await scroll()
          await matrix.activate(enter)
          await openPair(result.name)
          await action.and(page.locator(':focus')).waitFor({ timeout: 6000 })
          assert.equal(await action.evaluate(el => el.selectionStart), 1)
          assert.equal(await queryField.inputValue(), title)
          if (layout) {
            console.log('reading', beforeScroll, await scroll())
            assert.equal(await scroll(), beforeScroll)
          }
          assert.deepEqual(await read(detail), adopted)
          assert.deepEqual(await read(path), chapter)
          if (layout) {
            const history = await read(studio + '/generation-canvases/' + first.canvas_id + '/runtime' + query)
            assert.deepEqual(history.runs, [])
            console.log('layout', layout, id, plan.id, first.card_id, first.canvas_id, partial.revision, leaving)
          }
        }
        assert.deepEqual(await readCanvas(), partial)
        assert.deepEqual((await read(fileUrl)).canvas_locations, usage)
        assert.deepEqual((await read(detail)).additions, [second])
        console.log('文件', stuntFile.id, usage.length)
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
        const after = await send(controls)
        for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
        console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length)
        if (layout) await Promise.all([page.close(), other.close()])
        return
      }
      const original = result.still_positions[0].file_id
      assert.deepEqual(partial.document.fixed_source.shot_basis[first.card_id].still_positions, result.still_positions)
      assert.equal(shot(partial).production_positions[0].external_sources[0].file_id, original)
      assert.equal(shot(partial).productions.length, 1)
      assert.equal(partial.document.cards.filter(c => c.type === 'model.image').length, 0)
      const external = await read(studio + '/files/' + original)
      assert.ok(external.canvas_locations.length)
      console.log('原件', original, external.canvas_locations)
      for (const position_ids of [['missing'], ['duplicate', 'duplicate']]) {
        const invalid = await page.request.post(request.url(), { data: { ...request.postDataJSON(), position_ids } })
        assert.equal(invalid.status(), 409)
      }
      assert.deepEqual(positions(partial), [result.video_positions[1]])
      assert.equal(partial.document.cards.filter(c => c.type === 'model.video').length, 1)
      assert.equal(await chosen.isChecked(), true)
      await add.waitFor({ state: 'hidden' })
      const fileUrl = studio + '/files/' + stuntFile.id
      const file = await read(fileUrl)
      assert.equal(file.canvas_locations.length, 3)
      const retry = await page.request.post(request.url(), { data: request.postDataJSON() })
      assert.deepEqual((await retry.json()).data, second)
      assert.deepEqual(await readCanvas(), partial)
      await segment(1).check()
      const [third] = await deliver(add, 'add-shots')
      const full = await readCanvas()
      assert.deepEqual(positions(full), [...result.video_positions].reverse())
      assert.deepEqual(full.document.cards.filter(c => c.type === 'direction.shot').map(c => c.id), [first.card_id])
      const models = c => c.document.cards.filter(row => row.type === 'model.video')
      assert.equal(models(full).length, 2)
      assert.deepEqual(models(full).find(c => c.id === models(partial)[0].id), models(partial)[0])
      assert.deepEqual((await read(fileUrl)).canvas_locations, file.canvas_locations)
      assert.deepEqual((await read(studio + '/files/' + original)).canvas_locations, external.canvas_locations)
      assert.deepEqual((await read(detail)).additions, [second, third])
      assert.deepEqual(second.added[0].position_ids, [...result.still_positions, result.video_positions[1]].map(row => row.position.position_id))
      assert.deepEqual(third.added[0].position_ids, [result.video_positions[0].position.position_id])
      await page.getByRole('button', { name: /打开对应镜头/ }).click()
      await page.waitForURL(u => u.href.includes(first.card_id))
      await openCanvasCard(page, first.card_id)
      const panel = page.getByRole('region', { name: '制作位置', exact: true })
      await panel.getByRole('button', { name: '视频片段 4' }).click({ timeout: 5000 })
      await panel.getByRole('button', { name: '上移制作位置' }).click()
      await closeCanvasDetails(page)
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      await page.reload()
      await openCanvasCard(page, first.card_id)
      const reordered = await readCanvas()
      assert.deepEqual(shot(reordered).production_positions.slice(-2), shot(full).production_positions.slice(-2).reverse())
      assert.deepEqual(shot(reordered).productions, shot(full).productions)
      assert.deepEqual(positions(reordered), positions(full))
      assert.deepEqual((await read(detail)).additions, [second, third])
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const after = await send(controls)
      for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
      console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length, file.id)
      return
    }
    if (stunt) {
      const group = page.getByRole('group', { name: /本次用图.*青年/ })
      for (const name of ['明确不用图片', '图片待核对']) {
        await group.getByRole('button', { name }).last().click({ timeout: 5000 })
        assert.equal(await button.count(), 0)
        await group.getByRole('button', { name: '撤回本次指定' }).click()
        await button.waitFor({ timeout: 5000 })
      }
      let attempt
      const original = output + '/media/' + stuntFile.id + '.png'
      await rename(original, original + '.offline')
      try {
        const failed = page.waitForResponse(r => r.url().includes('/first-delivery?'))
        await button.click()
        assert.equal((await failed).status(), 409)
        assert.equal((await read(path + '/canvases' + query)).pagination.total, corridor ? 1 : 0)
        assert.deepEqual(await read(detail), result)
        attempt = (await failed).request()
        assert.deepEqual((await read(studio + '/files/' + stuntFile.id)).canvas_locations, [])
      } finally {
        await rename(original + '.offline', original)
      }
      await click('重新核对交付范围')
      await page.getByText('交付未生效', { exact: true }).waitFor({ state: 'hidden', timeout: 5000 })
      assert.ok(await button.isEnabled())
      const span = result.shots[0].staging.players[0].spans[0]
      for (const reference of ['none', 'review', { ...span.reference, file_id: image }]) {
        const image_choices = [{ participant_id: 'player0', span_id: span.id, reference }]
        const invalid = await page.request.post(attempt.url(), { data: { ...attempt.postDataJSON(), image_choices } })
        assert.equal(invalid.status(), 409)
        assert.match(await invalid.text(), /原件或参与位置已变化|范围或用图不一致/)
        assert.equal((await read(path + '/canvases' + query)).pagination.total, corridor ? 1 : 0)
      }
    }
    const included = page.getByLabel(/纳入视频位置 2/)
    await included.uncheck()
    assert.equal(await button.count(), 1)
    await included.check()
    const recovery = lostDelivery && await (await import('./lostDelivery.mjs')).recoverDelivery({
      button, page, path, query, detail, read, studio,
    })
    const [response] = recovery ? [recovery.response] : await Promise.all([
      page.waitForResponse(r => r.url().includes('/first-delivery?')),
      button.click(),
    ])
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    console.log(receipt)
    assert.deepEqual(await read(detail), { ...result, first_delivery: receipt })
    const canvasUrl = studio + '/generation-canvases/' + receipt.canvas_id + query
    const canvas = await read(canvasUrl)
    assert.equal(canvas.revision, receipt.canvas_revision)
    assert.deepEqual(canvas.document.fixed_source.shot_basis[receipt.card_id].video_positions, result.video_positions)
    assert.equal(canvas.document.cards.filter(c => c.type === 'direction.shot').length, 1)
    assert.equal(canvas.document.cards.filter(c => c.type === 'model.video').length, 2)
    const shot = canvas.document.cards.find(c => c.id === receipt.card_id)
    assert.equal(shot.shot_id, result.shots[0].id)
    assert.match(shot.design_requirements.cinematography, /连续跟拍/)
    const videoOwners = shot.productions.filter(p => p.role === 'segment')
    if (swap) {
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      const upload = async name => {
        const bytes = await page.screenshot()
        const response = await page.request.post(studio + '/files/upload', { multipart: {
          file: { name, mimeType: 'image/png', buffer: bytes }, project_id: 'canvas-project',
        } })
        assert.ok(response.ok())
        return { id: (await response.json()).data.id, bytes }
      }
      const local = await upload('manual.png')
      const custom = await upload('partner.png')
      await page.goto(list)
      const next = await upload('jump.png')
      const target = videoOwners[1].model_card_id
      const model = document => document.cards.find(c => c.id === target)
      const document = structuredClone(canvas.document)
      const [jump, partner] = model(document).input_bindings
      document.cards.find(c => c.id === jump.source.card_id).file_id = local.id
      document.cards.find(c => c.id === partner.source.card_id).file_id = custom.id
      await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }, 'PUT')
      const manual = await read(canvasUrl)
      const edit_token = crypto.randomUUID()
      await send(detail + '/editor', { action: 'open', edit_token })
      const edit_shot = structuredClone(result.shots[0])
      const [span] = edit_shot.staging.players[0].spans
      span.reference.file_id = next.id
      const base = { edit_token, name: result.name, basis_version: result.basis_version }
      const changed = await send(detail, { ...base, revision: result.revision, edit_shot }, 'PUT')
      const plan_video = structuredClone(result.video_positions)
      plan_video[1].image_inputs[0].file_id = next.id
      const latest = await send(detail, { ...base, revision: changed.revision, plan_video }, 'PUT')
      await send(detail + '/editor', { action: 'release', edit_token })
      assert.deepEqual(latest.shots, [edit_shot])
      assert.deepEqual(latest.video_positions, plan_video)
      await page.reload()
      await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
        .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      const reviewUrl = detail + '/video-config' + query
      await click('查看设计差异')
      const decision = page.getByLabel('整卡取舍')
      await decision.selectOption('adopt', { timeout: 5000 })
      await click('收起设计差异')
      assert.deepEqual(await read(canvasUrl), manual)
      await click('查看设计差异')
      const decide = async (action, status = 200) => {
        await decision.selectOption(action)
        const post = page.waitForResponse(r => r.url().includes('/video-config?') && r.request().method() === 'POST')
        await click('确认整卡取舍')
        const response = await post
        assert.equal(response.status(), status, await response.text())
        return response
      }
      const kept = (await (await decide('keep')).json()).data.kept
      console.log('保留', kept)
      assert.equal(kept.card_id, target)
      assert.ok(kept.actual.references.includes(local.id))
      assert.ok(kept.previous.references.includes(stuntFile.id))
      assert.ok(kept.proposed.references.includes(next.id))
      assert.ok(kept.proposed.references.includes(custom.id))
      await click('收起设计差异')
      await click('查看设计差异')
      await page.getByText('已保留当前配置', { exact: false }).first().waitFor()
      assert.equal(await decision.count(), 0)
      await click('查看配置差异')
      const original = output + '/media/' + next.id + '.png'
      await rename(original, original + '.offline')
      try {
        await decide('adopt', 409)
        assert.deepEqual(await read(canvasUrl), manual)
        assert.deepEqual((await read(studio + '/files/' + next.id)).canvas_locations, [])
        assert.equal((await read(reviewUrl)).changes[0].kept, true)
      } finally {
        await rename(original + '.offline', original)
      }
      const applied = await decide('adopt')
      const final = await read(canvasUrl)
      console.log('采用', (await applied.json()).data, latest.id, latest.revision, span.id)
      const bindings = model(final.document).input_bindings
      assert.equal(bindings.length, 2)
      assert.deepEqual(bindings[1], partner)
      assert.deepEqual(final.document.fixed_source, canvas.document.fixed_source)
      for (const card of manual.document.cards.filter(c => c.id !== target)) {
        assert.deepEqual(final.document.cards.find(c => c.id === card.id), card)
      }
      assert.deepEqual(await send(reviewUrl, applied.request().postDataJSON()), (await applied.json()).data)
      assert.deepEqual(await read(canvasUrl), final)
      const runtime = await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)
      assert.deepEqual(runtime.runs, [])
      assert.deepEqual(bindings.map(b => runtime.current_outputs[b.source.card_id][0].file_id), [next.id, custom.id])
      for (const file of [{ id: stuntFile.id, bytes: sameContent }, local, next, custom, { id: image, bytes: sameContent }]) {
        const fileUrl = studio + '/files/' + file.id
        const usage = await read(fileUrl)
        console.log(file.id, usage.plan_locations.length, usage.canvas_locations.map(c => [c.card_id, c.kind]))
        assert.equal(usage.canvas_locations.filter(c => c.card_id === target).length, Number([next.id, custom.id].includes(file.id)))
        if (file === next) {
          assert.equal(usage.plan_locations.length, 2)
          assert.ok(usage.plan_locations.every(row => row.span_id === span.id && row.participant_id === 'player0'))
        } else if (file === custom) {
          assert.deepEqual(usage.canvas_locations.map(c => c.card_id).sort(), [partner.source.card_id, target].sort())
        } else if (file.id !== image) {
          assert.equal(usage.plan_locations.length, 0)
          assert.deepEqual(usage.canvas_locations.map(c => c.card_id), [file === local ? jump.source.card_id : shot.id])
        }
        const download = await other.request.get(fileUrl + '/download')
        assert.ok(download.ok())
        assert.ok((await download.body()).equals(file.bytes))
      }
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const after = await send(controls)
      for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
      console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length)
      assert.deepEqual(await read(detail), latest)
      assert.deepEqual((await read(reviewUrl)).changes, [])
      return
    }
    if (deliverText && !fillPrompt) {
      for (const prompt of result.position_prompts) {
        const owner = shot.productions.find(p => p.position_id === prompt.position_id)
        const model = canvas.document.cards.find(c => c.id === owner.model_card_id)
        assert.equal(model.prompt.segments[0].text, prompt.text)
        assert.deepEqual(model.prompt.segments.slice(1).map(s => s.binding_id), model.input_bindings.map(b => b.id))
        console.log(owner, model.prompt)
      }
    }
    if (impact) {
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      const url = page.url()
      await page.goto(list)
      const endpoint = suffix => studio + '/generation-canvases/' + receipt.canvas_id + suffix + query
      const observed = ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']
      const delivered = await send(controls)
      for (const key of observed) assert.deepEqual(delivered[key], prepared[key])
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const card_id = videoOwners[1].model_card_id
      const document = structuredClone(canvas.document)
      document.design_requirements = { prompt: '第三声后只留风声' }
      const rear = document.cards.find(c => c.id === card_id)
      rear.prompt.segments.push({ kind: 'instruction', id: 'sound', command: '画布共同要求',
        parameters: { canvas_id: document.id, role: 'prompt' }, references: [] })
      document.cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
        acceptance_requirements: [{ id: 'sound', content: '听到风声', stage: 'post' }] })
      document.edges.push({ id: 'check-video', source_card: card_id, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
      document.input_order.check = { check_basis: ['check-video'] }
      await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }, 'PUT')
      const sample = await read(canvasUrl)
      const preview = await send(endpoint('/precheck'), { card_id })
      assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
      const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
      let runtime
      for (let i = 0; i < 100; i++) {
        runtime = await read(endpoint('/runtime'))
        if (runtime.runs[0]?.lifecycle === 'finished') break
        await page.waitForTimeout(150)
      }
      const node = runtime.runs[0].nodes[0]
      assert.equal(node.status, 'succeeded', node.error_message)
      const file = node.outputs[0].file_id
      console.log(result.id, card_id, run_id, file)
      await page.goto(url)
      await openCanvasCard(page, 'check')
      await page.getByRole('tab', { name: '产物验收' }).click()
      await page.getByRole('button', { name: '检查所选产物' }).click({ timeout: 6000 })
      const reports = () => read(endpoint('/checks/check/reports'))
      let records
      for (let i = 0; i < 100; i++) {
        records = await reports()
        if (records.length) break
        await page.waitForTimeout(150)
      }
      assert.equal(records[0].product.file_id, file)
      assert.match(records[0].omitted[0].reason, /音轨未核验/)
      assert.deepEqual(records[0].executions, [])
      const counts = await send(controls)
      const tasks = await read(api + '/api/v1/film/tasks')
      const usage = await read(studio + '/files/' + file)
      console.log('样本', records[0].id, tasks.items?.length ?? tasks.length, counts.check_calls.length, counts.video_posts.length)

      await page.goto(url)
      await openCanvasCard(page, shot.id)
      await click('当前画布设计')
      const input = page.getByLabel('设计要求', { exact: true })
      await input.fill('固定远景')
      await click('预览影响')
      const dialog = page.getByRole('dialog', { name: '当前画布设计' })
      assert.match(await dialog.innerText(), /创作依据变化，不修改生成输入/)
      assert.ok((await dialog.innerText()).includes(file), await dialog.innerText())
      const save = async expected => {
        await click('采用设计')
        await click('完成')
        await closeCanvasDetails(page)
        await click('保存画布')
        await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
        const snapshot = await read(endpoint('/runtime'))
        const output = snapshot.current_outputs[card_id][0]
        assert.equal(output.basis_current, true)
        assert.equal(snapshot.production_inputs_current[output.result_set_id], expected)
        assert.deepEqual(snapshot.runs, runtime.runs)
        const current = await read(canvasUrl)
        console.log('保存', current.revision, expected)
        for (const link of shot.productions) {
          const lookup = doc => doc.cards.find(c => c.id === link.model_card_id)
          assert.deepEqual(lookup(current.document), lookup(sample.document))
        }
      }
      await save(true)
      await openCanvasCard(page, shot.id)
      await click('当前画布设计')
      await click('镜头 1 · 局部例外')
      await input.fill('仰拍')
      await click('预览影响')
      await save(true)
      await openCanvasCard(page, shot.id)
      await click('当前画布设计')
      await input.fill('俯拍')
      await click('预览影响')
      assert.equal(await page.getByLabel('影响镜头').innerText(), '无')
      assert.match(await dialog.innerText(), /有效设计未变化/)
      await click('取消预览')
      await click('完成')
      await closeCanvasDetails(page)
      const sound = async text => {
        await openCanvasCard(page, shot.id)
        await click('当前画布设计')
        await click('画布共同要求')
        await page.getByRole('combobox', { name: '专业' }).click()
        await page.locator('.ant-select-dropdown:visible').getByText('提示词', { exact: true }).click()
        await input.fill(text)
        await click('预览影响')
      }
      await sound('第三声后改为静音')
      const affected = dialog.getByLabel('实际生成输入变化')
      const change = await affected.innerText({ timeout: 4000 })
      assert.ok(change.includes(card_id) && change.includes(file), change)
      assert.match(change, /视频片段/)
      assert.ok(!change.includes(videoOwners[0].model_card_id) && !change.includes('起始图'))
      await click('保留原文')
      assert.equal(await affected.count(), 0)
      await click('更新')
      await save(false)
      await other.goto(url)
      await openCanvasCard(other, shot.id)
      await closeCanvasDetails(other)
      for (const name of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
        await other.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
        await other.getByRole('menuitemradio', { name, exact: true }).click({ timeout: 5000 })
        await openCanvasCard(other, shot.id)
        await other.getByRole('button', { name: '当前画布设计' }).click()
        const review = other.getByRole('dialog', { name: '当前画布设计' })
        await review.getByText(/生成输入已变化/).first().waitFor({ timeout: 5000 })
        await review.getByText('产出时输入').click()
        assert.match(await review.innerText(), /转身翻窗.*第三声后只留风声/s)
        if (name === '雾蓝微渐变') await other.setViewportSize({ width: 390, height: 844 })
        await review.getByText('产出时输入').scrollIntoViewIfNeeded()
        await other.screenshot({ animations: 'disabled', path: output + '/' + name + '.png' })
        assert.ok(await review.evaluate(e => e.scrollWidth <= e.clientWidth + 1))
        await review.getByRole('button', { name: '完成' }).click()
        await closeCanvasDetails(other)
      }
      await other.goto('about:blank')
      await sound('第三声后只留风声')
      await save(true)
      await page.goto(list)
      const original = await read(canvasUrl)
      for (const seconds of [6, rear.config.seconds]) {
        const current = await read(canvasUrl)
        const changed = structuredClone(original.document)
        changed.cards.find(c => c.id === card_id).config.seconds = seconds
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: changed }, 'PUT')
        const check = await read(endpoint('/runtime'))
        assert.equal(check.production_inputs_current[node.result_set_id], seconds === rear.config.seconds)
        assert.deepEqual(check.runs, runtime.runs)
      }
      const reference = rear.input_bindings[0].source.card_id
      const previous = original.document.cards.find(c => c.id === reference).file_id
      assert.notEqual(image, previous)
      for (const file_id of [image, previous]) {
        const current = await read(canvasUrl)
        const changed = structuredClone(original.document)
        changed.cards.find(c => c.id === reference).file_id = file_id
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: changed }, 'PUT')
        const check = await read(endpoint('/runtime'))
        assert.equal(check.production_inputs_current[node.result_set_id], file_id === previous)
        assert.deepEqual(check.runs, runtime.runs)
      }
      console.log('最终修订', (await read(canvasUrl)).revision, previous, image)
      assert.deepEqual(await reports(), records)
      assert.deepEqual((await read(studio + '/files/' + file)).canvas_locations, usage.canvas_locations)
      const download = await other.request.get(studio + '/files/' + file + '/download')
      assert.deepEqual(await download.body(), await readFile(fixture + '/sample.mp4'))
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
      const after = await send(controls)
      for (const key of observed) assert.deepEqual(after[key], counts[key])
      return
    }
    if (fillPrompt) {
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      const canvasPage = page.url()
      await page.goto(list)
      const editing = page.waitForResponse(r => r.url().endsWith(plan.id + '/editor') && r.request().postDataJSON().action === 'open')
      await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
        .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      const token = (await editing).request().postDataJSON().edit_token
      await fillLater(token)
      const post = async text => {
        const response = page.waitForResponse(r => r.url().includes('/fill-prompt?') && r.request().method() === 'POST')
        await page.getByRole('article').filter({ hasText: text.split('\n')[0] }).getByRole('button', { name: '补入正文' }).click({ timeout: 5000 })
        return response
      }
      const trial = crypto.randomUUID()
      const initial = structuredClone(canvas.document)
      const still = shot.productions.find(p => p.position_id === 'opening')
      if (replacePrompt) initial.cards.find(c => c.id === videoOwners[0].model_card_id).prompt.segments.push({
        kind: 'text', id: crypto.randomUUID(), text: ruleText,
      })
      initial.cards.push({ type: 'model.image', id: trial })
      initial.cards.find(c => c.id === shot.id).productions.push({ ...still, model_card_id: trial })
      await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document: initial }, 'PUT')
      console.log(result.id, result.revision, trial)
      await click('查看设计差异')
      const fill = page.getByRole('button', { name: '补入正文', exact: true })
      await fill.first().waitFor({ timeout: 5000 })
      assert.equal(await fill.count(), 3)
      const before = await read(canvasUrl)
      const edited = structuredClone(before.document)
      edited.cards.find(c => c.id === trial).prompt.segments.push({ kind: 'text', id: crypto.randomUUID(), text: '手写晨光' })
      await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: before.revision, document: edited }, 'PUT')
      const manual = await read(canvasUrl)
      const stale = await post(trial)
      assert.equal(stale.status(), 409)
      const comparison = page.getByRole('region', { name: '补入正文' })
      await comparison.getByText(/手写晨光/).waitFor({ timeout: 5000 })
      await comparison.getByText(imageText, { exact: false }).waitFor({ timeout: 5000 })
      assert.deepEqual(await read(canvasUrl), manual)
      assert.deepEqual(await read(detail), result)
      await click('收起设计差异')
      await click('查看设计差异')
      await fill.first().waitFor({ timeout: 5000 })
      assert.equal(await fill.count(), 2)
      let saved = manual
      const model = (snapshot, card) => snapshot.document.cards.find(c => c.id === card)
      let request
      for (const text of [imageText, videoText]) {
        const res = await post(text)
        assert.ok(res.ok(), await res.text())
        request = res.request()
        const applied = (await res.json()).data
        console.log(applied)
        const next = await read(canvasUrl)
        assert.equal(next.revision, saved.revision + 1)
        assert.equal(applied.canvas_revision, next.revision)
        const card = model(next, applied.card_id)
        assert.equal(card.prompt.segments[0].text, text)
        assert.deepEqual(card.prompt.segments.slice(1).map(s => s.binding_id), card.input_bindings.map(b => b.id))
        const file = model(next, card.input_bindings[0].source.card_id).file_id
        assert.equal(file, text === videoText ? stuntFile.id : image)
        const locations = (await read(studio + '/files/' + file)).canvas_locations
        const kind = text === videoText ? 'ordinary_reference' : 'adopted_input'
        assert.ok(locations.some(use => use.card_id === card.id && use.kind === kind))
        assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
        console.log(file, locations.length)
        for (const old of saved.document.cards) if (old.id !== card.id) assert.deepEqual(model(next, old.id), old)
        saved = next
      }
      await other.goto(canvasPage)
      for (const [id, text] of [[still.model_card_id, imageText], [request.postDataJSON().card_id, videoText]]) {
        const details = await openCanvasCard(other, id)
        await details.getByText(text.split('\n')[0], { exact: false }).first().waitFor({ timeout: 5000 })
        await closeCanvasDetails(other)
      }
      await other.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor({ timeout: 5000 })
      await other.goto(list)
      saved = await read(canvasUrl)
      await click('收起设计差异')
      if (replacePrompt) {
        await fillLater(token, true)
        await click('查看设计差异')
        const row = id => page.getByRole('article').filter({ hasText: id })
        const firstId = videoOwners[0].model_card_id
        await row(firstId).getByText(/跟拍，敲门三声/).first().waitFor({ timeout: 5000 })
        await row(firstId).getByText(/只听见三声敲门/).waitFor({ timeout: 5000 })
        const stillId = still.model_card_id
        const videoId = request.postDataJSON().card_id
        const choose = (id, name) => row(id).getByRole('button', { name, exact: true }).click({ timeout: 5000 })
        await choose(trial, '保留当前全文')
        await choose(stillId, '采用候选全文')
        await click('取消正文选择')
        assert.deepEqual(await read(canvasUrl), saved)
        await choose(trial, '保留当前全文')
        await choose(stillId, '采用候选全文')
        await choose(videoId, '编辑候选全文')
        let activeToken = token
        let editorVersion = stalePreview && (await (await editing).json()).data.version
        let moved
        const box = () => other.locator('article[data-card-id="' + shot.id + '"]').boundingBox({ timeout: 5000 })
        if (stalePreview) {
          const source = model(saved, videoId).input_bindings[0].source.card_id
          for (const [label, change] of [
            ['正文', doc => { model(doc, videoId).prompt.segments[0].text = '另一设备改写的翻窗全文' }],
            ['参数', doc => { model(doc, videoId).config.seconds = 6 }],
            ['局部例外', doc => { model(doc, shot.id).design_exceptions = { cinematography: '低机位' } }],
            ['换图', doc => { model(doc, source).file_id = image }],
          ]) {
            const draft = structuredClone(saved)
            change(draft)
            await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: draft.document }, 'PUT')
            saved = await read(canvasUrl)
            if (retryConflict && label === '换图') {
              const position = model(saved, shot.id).productions.find(p => p.model_card_id === videoId)
              const { shot_id, approach_id, position_id, purpose, references } = result.position_prompts.find(p => p.position_id === position.position_id)
              result = await read(detail, { edit_token: activeToken, name: result.name, revision: result.revision, basis_version: result.basis_version,
                write_prompt: { shot_id, approach_id, position_id, purpose, references, text: '新版跟随翻窗' } }, 'PUT')
            }
            if (retryConflict) await page.route('**/generation-canvases/' + canvas.id + '?*',
              route => route.abort('internetdisconnected'), { times: 1 })
            const candidate = '旧候选定稿' + label
            await row(videoId).getByRole('textbox').fill(candidate)
            const pending = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
            await click('确认选中正文')
            assert.equal((await pending).status(), 409)
            assert.deepEqual(await read(canvasUrl), saved)
            if (retryConflict) {
              await page.getByText('读取失败，请重新查看设计差异').waitFor({ timeout: 5000 })
              const claim = label === '参数'
              if (claim) {
                const owner = await read(detail + '/editor', { action: 'takeover', expected: editorVersion, edit_token: crypto.randomUUID() })
                assert.ok(owner.writable)
              }
              await click('查看设计差异')
              await row(videoId).getByText(candidate, { exact: false }).first().waitFor({ timeout: 5000 })
              if (claim) {
                assert.equal(await page.getByRole('button', { name: '确认选中正文' }).count(), 0)
                const claimed = page.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'takeover')
                await click('接管方案')
                const takeover = await claimed
                editorVersion = (await takeover.json()).data.version
                activeToken = takeover.request().postDataJSON().edit_token
                await page.getByText('本窗口正在编辑').waitFor({ timeout: 5000 })
                await click('查看设计差异')
                await row(videoId).getByText(candidate, { exact: false }).first().waitFor({ timeout: 5000 })
                assert.equal(await page.getByRole('button', { name: '确认选中正文' }).count(), 0)
              }
              assert.deepEqual(await read(canvasUrl), saved)
            }
            await row(videoId).getByRole('textbox').waitFor({ state: 'hidden', timeout: 5000 })
            await row(videoId).getByText(candidate, { exact: false }).first().waitFor({ timeout: 5000 })
            assert.match(await row(videoId).innerText(), /另一设备改写的翻窗全文/)
            if (label === '正文') await page.getByRole('button', { name: '确认选中正文' }).waitFor({ timeout: 4000 })
            assert.equal(await row(videoId).getByRole('textbox').count(), 0)
            console.log(label, saved.revision, model(saved, source).file_id)
            if (label === '换图') {
              if (retryConflict) assert.match(await row(videoId).innerText(), /新版跟随翻窗/)
              assert.match(await row(videoId).innerText(), /正文引用或指令已变化/)
              assert.equal(await row(videoId).getByRole('button', { name: '编辑候选全文' }).count(), 0)
              await click('收起设计差异')
              model(saved, source).file_id = stuntFile.id
              await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: saved.document }, 'PUT')
              saved = await read(canvasUrl)
              // 预览已在服务端生成，返回前另一窗口保存无关卡片。
              await page.route('**/fill-prompt?*', async route => {
                const response = await route.fetch()
                const draft = structuredClone(saved)
                draft.document.cards.push({ id: 'manual-note', type: 'content.text', text: '保留手写备注' })
                await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: draft.document }, 'PUT')
                saved = await read(canvasUrl)
                await route.fulfill({ response })
              }, { times: 1 })
              await click('查看设计差异')
              await choose(videoId, '采用候选全文')
              const late = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
              await click('确认选中正文')
              assert.equal((await late).status(), 409)
              await page.getByText('当前画布 · ' + saved.revision, { exact: false }).first().waitFor({ timeout: 5000 })
              await page.getByRole('button', { name: '确认选中正文' }).waitFor({ timeout: 5000 })
              await row(videoId).getByRole('button', { name: '采用候选全文', pressed: true }).waitFor({ timeout: 5000 })
              assert.deepEqual(await read(canvasUrl), saved)
              assert.equal(model(saved, 'manual-note').text, '保留手写备注')
            }
            await choose(trial, '保留当前全文')
            await choose(stillId, '采用候选全文')
            await choose(videoId, '编辑候选全文')
          }
          await other.goto(canvasPage)
          const initial = await box()
          await moveCanvasCard(other, shot.id, initial.x - 180, initial.y)
          moved = await box()
          assert.ok(moved.x < initial.x - 150)
          await other.goto(list)
        }
        if (jointReview) {
          const reject = async (text, reason) => {
            await row(videoId).getByRole('textbox').fill(text)
            const response = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
            await click('确认选中正文')
            const failed = await response
            assert.equal(failed.status(), 409)
            assert.ok((await failed.text()).includes(videoId))
            await page.getByText(reason).first().waitFor({ timeout: 5000 })
            assert.deepEqual(await read(canvasUrl), saved)
          }
          await reject('翻窗后落地 @图片99', /代号尚未确认/)
          await reject('翻窗后落地'.repeat(4), /超过模型上限 20 字/)
        }
        await row(videoId).getByRole('textbox').fill('翻窗后落地')
        const apply = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
        const files = [image, stuntFile.id]
        const usage = async () => Promise.all(files.map(async file => (await read(studio + '/files/' + file)).canvas_locations))
        const beforeUsage = await usage()
        // 暂扣真实回执。另一窗口在提交成功后改稿，再放行旧回执。
        let committed
        if (stalePreview) await page.route('**/replace-prompts?*', async route => {
          const response = await route.fetch()
          committed = await read(canvasUrl)
          const draft = structuredClone(committed)
          model(draft, trial).prompt.segments[0].text = '回执前新写晨光'
          await read(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: committed.revision, document: draft.document }, 'PUT')
          await route.fulfill({ response })
        }, { times: 1 })
        await click('确认选中正文')
        const res = await apply
        assert.ok(res.ok(), await res.text())
        const batch = (await res.json()).data
        console.log(result.id, result.revision, batch)
        assert.deepEqual([...batch.applied].sort(), [stillId, videoId].sort())
        assert.deepEqual(batch.kept, [trial])
        const next = committed ?? await read(canvasUrl)
        assert.equal(next.revision, saved.revision + 1)
        assert.equal(next.revision, batch.canvas_revision)
        const expected = structuredClone(saved)
        for (const [id, text] of [[stillId, '晨光'], [videoId, '翻窗后落地']]) {
          model(expected, id).prompt.segments[0].text = text
        }
        assert.deepEqual(next.document, expected.document)
        assert.deepEqual(await usage(), beforeUsage)
        const retry = data => page.request.post(res.url(), { data })
        const payload = res.request().postDataJSON()
        assert.ok(payload.request_id)
        assert.deepEqual((await (await retry(payload)).json()).data, batch)
        assert.deepEqual(await read(detail + '/increment-receipts/' + payload.request_id + query), batch)
        assert.equal((await retry({ ...payload, request_id: crypto.randomUUID() })).status(), 409)
        const invalid = { ...payload, request_id: crypto.randomUUID(), canvas_revision: next.revision }
        const choice = payload.choices.find(c => c.card_id === videoId)
        assert.equal((await retry({ ...invalid, choices: [{ ...choice, text: ' ' }] })).status(), 422)
        assert.equal((await retry({ ...invalid, choices: [choice, choice] })).status(), 409)
        const current = await read(canvasUrl)
        const manualText = stalePreview ? '回执前新写晨光' : '手写晨光'
        if (stalePreview) {
          assert.equal(current.revision, next.revision + 1)
          model(expected, trial).prompt.segments[0].text = manualText
          assert.deepEqual(current.document, expected.document)
          await row(trial).getByText(/回执前新写晨光/).first().waitFor({ timeout: 5000 })
          await choose(trial, '保留当前全文')
          const edit_token = crypto.randomUUID()
          assert.ok((await read(detail + '/editor', { action: 'takeover', expected: editorVersion, edit_token })).writable)
          const prompt = result.position_prompts.find(item => item.position_id === 'opening')
          const { shot_id, approach_id, position_id, purpose, references } = prompt
          result = await read(detail, { edit_token, name: result.name, revision: result.revision, basis_version: result.basis_version,
            write_prompt: { shot_id, approach_id, position_id, purpose, references, text: '接管后晨光' } }, 'PUT')
          if (retryConflict) await page.route('**/generation-canvases/' + canvas.id + '?*',
            route => route.abort('internetdisconnected'), { times: 1 })
          const rejected = page.waitForResponse(r => r.url().includes('/replace-prompts?') && r.request().method() === 'POST')
          await click('确认选中正文')
          assert.equal((await rejected).status(), 409)
          assert.deepEqual(await read(canvasUrl), current)
          if (retryConflict) {
            await page.getByText('读取失败，请重新查看设计差异').waitFor({ timeout: 5000 })
            const subject = ['default', 'admin']
            await send(controls, { subject, read_only: true })
            const denied = page.waitForResponse(r => r.url().endsWith('/editor') && r.status() === 403, { timeout: 5000 })
            await click('查看设计差异')
            await denied
            await row(trial).getByText(/接管后晨光/).first().waitFor({ timeout: 5000 })
            assert.equal(await page.getByRole('button', { name: '确认选中正文' }).count(), 0)
            assert.equal((await retry(payload)).status(), 403)
            assert.deepEqual(await read(canvasUrl), current)
            await click('收起设计差异')
            // 租户管理员有独立文件权限，项目素材撤权用仅凭项目可读的成员核对。
            const reader = ['default', 'artist']
            const original = studio + '/files/' + image + '/download'
            await send(controls, { subject: reader, read_only: true })
            assert.deepEqual(await (await other.request.get(original)).body(), sameContent)
            await send(controls, { subject: reader, denied_projects: ['canvas-project'] })
            const reviews = []
            page.on('request', r => {
              if (/\/(video-config|fill-prompt|replace-prompts|runs)\?/.test(r.url())) reviews.push(r.method())
            })
            const blocked = page.waitForResponse(r => r.url().includes('/generation-canvases/' + canvas.id + '?'), { timeout: 5000 })
            await click('查看设计差异')
            assert.ok([403, 404].includes((await blocked).status()))
            for (const url of [detail, canvasUrl, original]) {
              const response = await other.request.get(url)
              assert.ok([403, 404].includes(response.status()), response.status().toString())
              assert.doesNotMatch(await response.text(), /接管后晨光|回执前新写晨光|新版跟随翻窗/)
            }
            assert.deepEqual(reviews, [])
            await send(controls, { subject })
            assert.deepEqual(await read(canvasUrl), current)
            assert.deepEqual(await read(detail + '/increment-receipts/' + payload.request_id + query), batch)
            console.log('撤权后独立重读', payload.request_id, current.revision)
          } else await row(trial).getByText(/接管后晨光/).first().waitFor({ timeout: 5000 })
          console.log('接管后', result.revision, current.revision, moved)
        } else {
          assert.deepEqual(current, next)
          await row(trial).getByText('已保留画布', { exact: true }).waitFor({ timeout: 5000 })
        }
        await other.goto(canvasPage)
        if (stalePreview) assert.deepEqual(await box(), moved)
        for (const [id, text] of [[trial, manualText], [stillId, '晨光'], [videoId, '翻窗后落地']]) {
          const details = await openCanvasCard(other, id)
          await details.getByText(text.split('\n')[0], { exact: false }).first().waitFor({ timeout: 5000 })
          await closeCanvasDetails(other)
        }
        assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
      } else {
        const document = structuredClone(saved.document)
        const target = model({ document }, request.postDataJSON().card_id)
        target.prompt.segments = []
        const unlinked = model({ document }, still.model_card_id)
        unlinked.prompt.segments = []
        unlinked.input_bindings = []
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document }, 'PUT')
        const cleared = await read(canvasUrl)
        await click('查看设计差异')
        await page.getByText('正文已主动清空，请核对').waitFor({ timeout: 5000 })
        await page.getByText('已解除输入引用，请核对').waitFor({ timeout: 5000 })
        assert.equal(await fill.count(), 0)
        const denied = await page.request.post(request.url(), { data: { ...request.postDataJSON(), canvas_revision: cleared.revision } })
        assert.equal(denied.status(), 409)
        assert.deepEqual(await read(canvasUrl), cleared)
      }
      assert.deepEqual(await read(detail), result)
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const after = await send(controls)
      for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
      console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length, prepared.direction_calls?.length)
      return
    }
    if (updateConfig) {
      console.log(output)
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      const canvasPage = page.url()
      await page.goto(list)
      const id = videoOwners[1].model_card_id
      const model = doc => doc.cards.find(card => card.id === id)
      const trial = crypto.randomUUID()
      const adjust = async (snapshot, seconds) => {
        const document = structuredClone(snapshot.document)
        const card = model(document)
        if (snapshot === canvas) {
          card.prompt.segments[0].text = '手持追拍，不改正文'
          if (undoDelivery) document.cards.find(c => c.id === videoOwners[0].model_card_id).prompt.segments[0].text = '停留在门外'
          card.config.seed = 37
          if (redeliverTrial) document.cards.find(c => c.id === receipt.card_id).design_exceptions = { prompt: '不加旁白' }
          document.cards.push({ type: 'model.video', id: trial, model_id: 'story-video-model',
            ...(jointConfig && { prompt: { segments: [{ kind: 'text', id: 'action', text: '必须停步。'.repeat(5) }] } }),
            config: { seconds: 5, resolution: '720p', ratio: resolveConfig ? '9:16' : '16:9' } })
        }
        if (resolveConfig && !redeliverTrial && snapshot !== canvas) {
          const links = document.cards.find(c => c.id === receipt.card_id).productions
          if (!links.some(link => link.model_card_id === trial)) links.push({ ...videoOwners[1], model_card_id: trial })
        }
        card.config.seconds = seconds
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: snapshot.revision, document }, 'PUT')
        return read(canvasUrl)
      }
      const before = await adjust(canvas, 5)
      let history
      const observed = ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']
      const endpoint = suffix => studio + '/generation-canvases/' + receipt.canvas_id + suffix + query
      if (undoDelivery) {
        const delivered = await send(controls)
        for (const key of observed) assert.deepEqual(delivered[key], prepared[key])
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
        const preview = await send(endpoint('/precheck'), { card_id: videoOwners[0].model_card_id })
        assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
        const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
        for (let i = 0; i < 100; i++) {
          const { runs } = await read(endpoint('/runtime'))
          if (runs[0]?.lifecycle === 'finished') {
            const node = runs[0].nodes[0]
            assert.equal(node.status, 'succeeded', node.error_message)
            history = { runs, file: node.outputs[0].file_id, tasks: await read(api + '/api/v1/film/tasks'), counts: await send(controls) }
            console.log('历史', run_id, history.file, history.tasks.items?.length ?? history.tasks.length, history.counts.video_posts.length)
            break
          }
          await page.waitForTimeout(150)
        }
        assert.ok(history)
      }
      const fileUrl = studio + '/files/' + stuntFile.id
      const locations = (await read(fileUrl)).canvas_locations
      if (!protectSegments) await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
        .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
      if (resegment) {
        const endpoint = suffix => studio + '/generation-canvases/' + receipt.canvas_id + suffix + query
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
        const deliveredCounts = await send(controls)
        const observed = ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']
        for (const key of observed) assert.deepEqual(deliveredCounts[key], prepared[key])
        const journey = resumeSegments && (await import('./resumeSegments.mjs')).journey({
          page, other, send, read, endpoint, controls, api, studio, list, fixture, canvasUrl, videoOwners, stuntFile,
        })
        if (journey) await send(controls, { media_cancel_reply: 'accepted' })
        const primary = videoOwners[0]
        const preview = await send(endpoint('/precheck'), { card_id: primary.model_card_id })
        assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
        const { run_id } = await (journey ? journey.submit : send)(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
        let runtime
        for (let i = 0; i < 100; i++) {
          runtime = await read(endpoint('/runtime'))
          if (runtime.runs[0]?.lifecycle === 'finished') break
          await page.waitForTimeout(150)
        }
        const node = runtime.runs[0].nodes[0]
        assert.equal(node.status, 'succeeded', node.error_message)
        const file_id = node.outputs[0].file_id
        const document = structuredClone(before.document)
        const owner = document.cards.find(c => c.id === shot.id)
        owner.productions.push({ ...primary, model_card_id: trial })
        owner.production_positions.find(p => p.position_id === primary.position_id).selection = {
          run_id, file_id, position: 0, card_id: primary.model_card_id, modality: 'video',
        }
        document.cards.push({ id: 'check', type: 'review.check', acceptance_requirements: [{ id: 'beat', content: '确认三声敲门' }] })
        document.edges.push({ id: 'check-video', source_card: primary.model_card_id, source_port: 'check_basis',
          target_card: 'check', target_port: 'check_basis' })
        document.input_order = { ...document.input_order, check: { check_basis: ['check-video'] } }
        let frame
        if (protectSegments) {
          Object.assign(document.cards.at(-1), { check_model_id: 'view', enabled_categories: ['requirements'],
            acceptance_requirements: [{ id: 'light', content: '确认画面光线', stage: 'post' }] })
          if (journey) document.cards.push({ id: 'note', type: 'content.text', text: '保留前段选片' })
          frame = await send(endpoint('/video-frames'), { source_card_id: primary.model_card_id, source_file_id: file_id,
            at_ms: 1000, result: { run_id, node_id: node.id, position: 0 }, request_id: crypto.randomUUID() })
          document.cards.push(frame, { ...document.cards.find(c => c.id === trial), id: 'follow',
            prompt: { segments: [{ id: 'follow-text', kind: 'text', text: '跟拍背影' }] },
            input_bindings: [{ id: 'fixed', input_port: 'first_frame',
              source: { canvas_id: document.id, card_id: frame.id, port_id: 'image', position: 0 } }] })
          document.edges.push({ id: 'fixed-edge', source_card: frame.id, source_port: 'image', target_card: 'follow', target_port: 'first_frame' })
          document.input_order.follow = { first_frame: ['fixed-edge'] }
          const rear = videoOwners[1]
          const check = await send(endpoint('/precheck'), { card_id: rear.model_card_id })
          assert.ok(check.can_run, JSON.stringify(check.diagnostics))
          const run = await (journey ? journey.submit : send)(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
          for (let i = 0; i < 100; i++) {
            runtime = await read(endpoint('/runtime'))
            if (runtime.runs.find(r => r.id === run.run_id)?.lifecycle === 'finished') break
            await page.waitForTimeout(150)
          }
          const result = runtime.runs.find(r => r.id === run.run_id)
          assert.equal(result.production.position_id, rear.position_id)
          const rearFile = result.nodes[0].outputs[0].file_id
          assert.notEqual(rearFile, file_id)
          owner.production_positions.find(p => p.position_id === rear.position_id).selection = {
            run_id: run.run_id, file_id: rearFile, position: 0, card_id: rear.model_card_id, modality: 'video',
          }
        }
        await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: before.revision, document }, 'PUT')
        const reopen = async () => {
          await page.goto(list)
          await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
          await page.waitForURL('**/canvases/' + receipt.canvas_id)
        }
        const reports = () => read(endpoint('/checks/check/reports'))
        let evidence
        if (protectSegments) {
          const preview = await send(endpoint('/precheck'), { card_id: 'follow' })
          assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
          assert.equal(preview.input.video_media.frames.first.file_id, frame.file_id)
          await reopen()
          await openCanvasCard(page, 'check')
          await page.getByRole('tab', { name: '产物验收' }).click()
          await click('检查所选产物')
          for (let i = 0; i < 100 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(150)
          evidence = await reports()
          assert.equal(evidence[0].product.file_id, file_id)
          assert.deepEqual(evidence[0].results.map(r => r.outcome), ['risk'])
          if (journey) await journey.interrupt()
          await page.goto(list)
          await page.getByRole('region', { name: '已有画布' }).getByRole('button', { name: '拍摄设计' }).click()
        }
        const selected = await read(canvasUrl)
        const usage = await read(studio + '/files/' + file_id)
        const tasks = await read(api + '/api/v1/film/tasks')
        const counts = await send(controls)
        console.log('selected', selected.revision, trial, file_id, run_id)
        await click('直配视频')
        await page.getByRole('button', { name: '拆分本段' }).first().click()
        await page.getByLabel('接点秒数').first().fill('5')
        await page.getByLabel('共享动作接点').first().fill('第二声后，手向门移动')
        await page.getByLabel('承接方式').first().fill('保持机位')
        await page.getByLabel('动作与运镜').first().fill('跟拍，敲门两声')
        await page.getByLabel('动作与运镜').nth(1).fill('敲第三声')
        await page.getByLabel('声音起止').first().fill('第二声后停顿')
        await page.getByLabel('声音起止').nth(1).fill('第七秒结束第三声')
        await page.getByLabel('承担次数').first().fill('2')
        await page.getByLabel('承担次数').nth(1).fill('1')
        await click('按使用范围匹配生成时长')
        const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('保存视频安排')
        const changed = await put
        assert.ok(changed.ok(), await changed.text())
        const latest = await read(detail)
        await page.getByRole('button', { name: '保存视频安排' }).waitFor({ state: 'hidden', timeout: 4000 })
        assert.notEqual(latest.video_positions[0].position.position_id, primary.position_id)
        assert.deepEqual(latest.video_positions[2], result.video_positions[1])
        const all = latest.video_positions.map(r => r.position.position_id)
        const request = { ...response.request().postDataJSON(), revision: latest.revision, edit_token: changed.request().postDataJSON().edit_token }
        for (const attempt of [
          { position_ids: all.slice(0, 2) },
          { resegment: 'keep', position_ids: all, reviewed_canvas_revision: selected.revision - 1 },
          { resegment: 'keep', position_ids: all.slice(0, 1), reviewed_canvas_revision: selected.revision },
        ]) {
          const failed = await page.request.post(detail + '/add-shots' + query, { data: { ...request, ...attempt, request_id: crypto.randomUUID() } })
          assert.equal(failed.status(), 409, await failed.text())
        }
        assert.deepEqual(await read(canvasUrl), selected)
        await click('查看设计差异')
        const review = page.getByRole('region', { name: '重新分段核对' })
        await review.waitFor({ timeout: 4500 })
        for (const value of [trial, file_id, run_id, '第二声后，手向门移动', 'check']) assert.ok((await review.innerText()).includes(value), value)
        if (protectSegments) {
          assert.match(await review.innerText(), /新段需重新验收/)
          assert.ok((await review.innerText()).includes(frame.file_id), '失配位置缺少固定帧原件')
          assert.ok((await review.innerText()).includes(frame.id + ' → follow'), '失配位置缺少下游实际采用')
        }
        const confirm = review.getByRole('button', { name: '确认重新分段并补卡' })
        if (detachSegments) await review.getByRole('checkbox').check()
        console.log('任务', baseline.items?.length ?? baseline.length, tasks.items?.length ?? tasks.length,
          '分析', prepared.analysis_calls.length, '媒体', prepared.media_calls.length, counts.media_calls.length,
          '视频', counts.video_posts.length, '验收', counts.check_calls.length, '文件使用', usage.canvas_locations.length)
        assert.ok(await confirm.isEnabled({ timeout: 4000 }))
        const post = page.waitForResponse(r => r.url().includes('/add-shots?'))
        await confirm.click({ timeout: 4000 })
        const saved = await post
        assert.ok(saved.ok(), await saved.text())
        const added = (await saved.json()).data
        const operation = saved.request().postDataJSON()
        assert.ok(operation.request_id)
        assert.deepEqual(await send(saved.url(), operation), added)
        const opposite = await page.request.post(saved.url(), {
          data: { ...operation, resegment: detachSegments ? 'keep' : 'detach' },
        })
        assert.equal(opposite.status(), 409)
        assert.match(await opposite.text(), /交付操作/)
        console.log(operation.request_id, added)
        const final = await read(canvasUrl)
        assert.equal(final.revision, selected.revision + 1)
        assert.equal(added.canvas_revision, final.revision)
        assert.deepEqual(added.added[0].position_ids, all.slice(0, 2))
        assert.deepEqual((await read(detail)).additions.at(-1), added)
        const positions = final.document.fixed_source.shot_basis[owner.id].video_positions
        assert.deepEqual(positions.filter(row => row.approach_id === shot.shot_id).map(row => row.segment.count), [2, 1, 0])
        for (const card of selected.document.cards.filter(c => c.id !== owner.id))
          assert.deepEqual(final.document.cards.find(c => c.id === card.id), card)
        const updated = final.document.cards.find(c => c.id === owner.id)
        assert.deepEqual(updated.production_positions.filter(p => p.purpose === 'segment').map(p => p.use_seconds), [5, 2, 5])
        assert.deepEqual(updated.alternatives[0].production_positions, owner.production_positions.filter(p => p.position_id === primary.position_id))
        assert.deepEqual(updated.alternatives[0].replaces, all.slice(0, 2))
        const retained = owner.productions.filter(link => !detachSegments || link.position_id !== primary.position_id)
        assert.deepEqual(updated.productions.filter(link => !all.slice(0, 2).includes(link.position_id)), retained)
        for (const key of all.slice(0, 2)) {
          const link = updated.productions.find(p => p.position_id === key)
          const model = final.document.cards.find(card => card.id === link.model_card_id)
          assert.deepEqual(model.input_bindings, [])
          assert.deepEqual(model.prompt.segments, [])
          assert.ok(!updated.production_positions.find(p => p.position_id === key).selection)
        }
        assert.deepEqual(final.document.edges, selected.document.edges)
        assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
        assert.deepEqual((await read(studio + '/files/' + file_id)).canvas_locations, usage.canvas_locations)
        if (protectSegments) {
          if (journey) return journey.finish({ final, owner, frame, reports, evidence, counts, tasks, observed })
          assert.equal(counts.video_posts.length, 2)
          assert.equal(counts.check_calls.length, 1)
          console.log('运行与报告', runtime.runs.map(r => [r.id, r.production.position_id]), evidence[0].id,
            counts.video_queries.length, counts.video_downloads.length)
          const { protectResults } = await import('./protectSegments.mjs')
          await protectResults({ page, read, send, canvasUrl, reopen, final, owner, primary, rear: videoOwners[1],
            studio, original: await readFile(fixture + '/sample.mp4') })
          assert.deepEqual(await reports(), evidence)
          const preview = await send(endpoint('/precheck'), { card_id: 'follow' })
          assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
          assert.equal(preview.input.video_media.frames.first.file_id, frame.file_id)
          assert.equal((await page.request.delete(studio + '/files/' + frame.file_id)).status(), 409)
          console.log('保留首帧', frame.file_id, '任务', tasks.items.map(t => [t.task_id, t.status]))
        }
        assert.deepEqual((await read(endpoint('/runtime'))).runs, runtime.runs)
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
        const after = await send(controls)
        for (const key of observed) assert.deepEqual(after[key], counts[key])
        const file = await other.request.get(studio + '/files/' + file_id + '/download')
        assert.ok(file.ok())
        assert.deepEqual(await file.body(), await readFile(fixture + '/sample.mp4'))
        return
      }
      const propose = async seconds => {
        await click('直配视频')
        if (redeliverTrial && seconds === 5) await page.getByRole('combobox', { name: '画幅', exact: true }).last().selectOption('9:16')
        await page.getByLabel('生成秒数').last().fill(String(seconds))
        const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('保存视频安排')
        const changed = await put
        assert.ok(changed.ok(), await changed.text())
        const latest = await read(detail)
        assert.equal(latest.video_positions[1].seconds, seconds)
        return latest
      }
      const reviewUrl = detail + '/video-config' + query
      const update = page.getByRole('button', { name: '更新生成卡配置' })
      const apply = async (snapshot, old, seconds) => {
        await click('查看设计差异')
        await update.waitFor({ timeout: 6000 })
        const lose = !resolveConfig && old === 5
        let request
        const post = lose ? new Promise(resolve => {
          page.route('**/video-config?*', async route => {
            request = route.request()
            const response = await route.fetch()
            await route.abort()
            resolve(response)
          }, { times: 1 })
        }) : page.waitForResponse(r => r.url().includes('/video-config?') && r.request().method() === 'POST')
        await update.click({ timeout: 5000 })
        const response = await post
        assert.ok(response.ok(), await response.text())
        const saved = (await response.json()).data
        console.log(saved, trial, stuntFile.id)
        assert.equal(saved.canvas_revision, snapshot.revision + 1)
        assert.equal(saved.applied.card_id, id)
        const pairedRatio = redeliverTrial && seconds === 5
        assert.deepEqual(saved.applied.previous, { seconds: String(old), ...(pairedRatio && { ratio: '16:9' }) })
        assert.deepEqual(saved.applied.proposed, { seconds: String(seconds), ...(pairedRatio && { ratio: '9:16' }) })
        const expected = structuredClone(snapshot.document)
        if (pairedRatio) model(expected).config.ratio = '9:16'
        model(expected).config.seconds = seconds
        const after = await read(canvasUrl)
        assert.deepEqual(after.document, expected)
        assert.equal(after.revision, saved.canvas_revision)
        assert.deepEqual((await read(reviewUrl)).changes, [])
        assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
        const body = (request ?? response.request()).postDataJSON()
        assert.ok(body.request_id)
        assert.deepEqual(await send(reviewUrl, body), saved)
        assert.equal((await page.request.post(reviewUrl, { data: { ...body, request_id: crypto.randomUUID() } })).status(), 409)
        if (lose) await page.getByRole('button', { name: '核实原增量结果' }).waitFor({ timeout: 5000 })
        else await click('收起设计差异')
        return [after, body]
      }
      await propose(8)
      const [first, body] = await apply(before, 5, 8)
      const manual = await adjust(first, 6)
      if (!resolveConfig) {
        await click('返回画布列表')
        await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
          .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
        const check = page.waitForResponse(r => r.url().includes('/increment-receipts/' + body.request_id))
        await click('核实原增量结果')
        assert.equal((await (await check).json()).data.canvas_revision, first.revision)
        await page.getByText('已核实原增量结果 · ' + first.revision, { exact: false }).waitFor({ timeout: 5000 })
        assert.deepEqual(await read(canvasUrl), manual)
      }
      const original = await read(detail + '/increment-receipts/' + body.request_id + query)
      console.log('核实原配置', body.request_id, original.canvas_revision, manual.revision)
      assert.equal(original.canvas_revision, first.revision)
      assert.deepEqual(await send(reviewUrl, body), original)
      assert.deepEqual(await read(canvasUrl), manual)
      assert.equal((await page.request.post(reviewUrl, { data: { ...body, card_id: trial } })).status(), 409)
      const latest = await propose(5)
      await click('查看设计差异')
      if (resolveConfig) {
        const target = page.getByLabel('本次制作目标')
        if (!redeliverTrial) {
          await target.waitFor({ timeout: 4000 })
          assert.equal(await target.inputValue(), '')
          await target.selectOption(id)
        }
        const decide = async (action, withPrompts = false) => {
          await page.getByLabel('整卡取舍').selectOption(action)
          const post = page.waitForResponse(r => r.url().includes('/video-config?') && r.request().method() === 'POST')
          await page.getByRole('button', { name: withPrompts ? '确认配置和选中正文' : '确认整卡取舍' }).click({ timeout: 5000 })
          const response = await post
          assert.ok(response.ok(), await response.text())
          const data = (await response.json()).data
          console.log(data)
          assert.deepEqual(await send(reviewUrl, response.request().postDataJSON()), data)
          return data
        }
        const kept = await decide('keep')
        assert.equal(kept.kept.card_id, id)
        assert.equal((await read(reviewUrl)).changes.find(c => c.card_id === id).kept, true)
        assert.ok(!kept.applied)
        assert.deepEqual(await read(canvasUrl), manual)
        await page.getByText('已保留当前配置', { exact: false }).first().waitFor()
        await click('收起设计差异')
        await click('查看设计差异')
        await page.getByText('已保留当前配置', { exact: false }).first().waitFor()
        assert.equal(await page.getByLabel('整卡取舍').count(), 0)
        await click('收起设计差异')
        if (redeliverTrial) {
          const { trialAfterKeep } = await import('./trialAfterKeep.mjs')
          const { current, verify } = await trialAfterKeep({ page, click, id, kept, latest, manual, canvasUrl, detail,
            read, send, list, result, receipt, api, baseline, controls, prepared, endpoint, fixture, fileUrl, studio })
          const restored = await adjust(current, 8)
          await apply(restored, 8, 5)
          await verify()
          return
        }
        const changed = await adjust(manual, 7)
        await click('查看设计差异')
        await target.selectOption(id)
        const adopted = await decide('adopt')
        assert.deepEqual(adopted.applied.previous, { seconds: '8' })
        assert.equal(adopted.applied.actual.seconds, '7')
        const expected = structuredClone(changed.document)
        model(expected).config.seconds = 5
        assert.deepEqual((await read(canvasUrl)).document, expected)
        assert.deepEqual(await read(detail), latest)
        assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
        await click('收起设计差异')
        const secondPlan = await propose(8)
        await click('查看设计差异')
        await target.selectOption(trial)
        if (jointConfig) {
          await page.getByLabel('整卡取舍').selectOption('adopt')
          const post = page.waitForResponse(r => r.url().includes('/video-config?') && r.request().method() === 'POST')
          await click('确认整卡取舍')
          const failure = await post
          assert.equal(failure.status(), 409)
          await page.getByText(/正文展开后 25 字，超过模型上限 20 字/).first().waitFor({ timeout: 5000 })
          const unchanged = await read(canvasUrl)
          assert.deepEqual(unchanged.document, expected)
          assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
          await click('收起设计差异')
          expected.cards.find(c => c.id === trial).prompt.segments[0].text = '停步。停步。'
          const bound = structuredClone(expected)
          const selected = bound.cards.find(c => c.id === trial)
          const source = model(bound).input_bindings[0].source
          const edge = { id: crypto.randomUUID(), source_card: source.card_id, source_port: 'image', target_card: trial, target_port: 'first_frame' }
          bound.edges.push(edge)
          bound.input_order[trial] = { first_frame: [edge.id] }
          selected.input_bindings.push({ id: 'frame', input_port: 'first_frame', source })
          selected.prompt.segments.push({ id: 'ref', kind: 'reference', binding_id: 'frame' })
          await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: unchanged.revision, document: bound }, 'PUT')
          const withFrame = await read(canvasUrl)
          const used = (await read(fileUrl)).canvas_locations
          await click('查看设计差异')
          await target.selectOption(trial)
          await page.getByLabel('整卡取舍').selectOption('adopt')
          const rejectFrame = page.waitForResponse(r => r.url().includes('/video-config?') && r.request().method() === 'POST')
          await click('确认整卡取舍')
          assert.equal((await rejectFrame).status(), 409)
          await page.getByText(/参考涉及正文/).first().waitFor({ timeout: 5000 })
          assert.deepEqual(await read(canvasUrl), withFrame)
          assert.deepEqual((await read(fileUrl)).canvas_locations, used)
          await click('收起设计差异')
          await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: withFrame.revision, document: expected }, 'PUT')
          await click('查看设计差异')
          await target.selectOption(trial)
        }
        const firstId = videoOwners[0].model_card_id
        if (undoDelivery) await page.getByRole('article').filter({ hasText: firstId }).getByRole('button', { name: '采用候选全文' }).click({ timeout: 5000 })
        const switched = await decide('adopt', undoDelivery)
        assert.equal(switched.applied.card_id, trial)
        assert.equal(switched.applied.actual.mode, 'text_to_video')
        assert.equal(switched.applied.actual.ratio, '9:16')
        assert.equal(switched.applied.previous.model_id, '未自动应用')
        assert.equal(switched.applied.proposed.mode, 'reference_images')
        const final = await read(canvasUrl)
        assert.equal(final.document.cards.length, expected.cards.length, '复用同一原图卡')
        assert.equal((await read(fileUrl)).canvas_locations.length, locations.length + 1)
        const selected = final.document.cards.find(c => c.id === trial)
        if (jointConfig) assert.equal(selected.prompt.segments[0].text, '停步。停步。')
        assert.equal(selected.model_id, 'other-video')
        assert.equal(selected.config.ratio, '16:9')
        assert.equal(selected.config.seconds, 8)
        assert.equal(selected.input_bindings.length, 1)
        const binding = selected.input_bindings[0]
        assert.equal(binding.input_port, 'reference_image')
        assert.equal(final.document.cards.find(c => c.id === binding.source.card_id).file_id, stuntFile.id)
        if (undoDelivery) {
          assert.equal(final.document.cards.find(c => c.id === firstId).prompt.segments[0].text, '敲三声后停住')
          assert.equal(final.revision, changed.revision + 2)
          const undo = async () => {
            await click('收起设计差异')
            await click('返回画布列表')
            await page.getByRole('link', { name: result.name, exact: true }).waitFor()
            await page.goto(canvasPage)
            const response = page.waitForResponse(r => r.url().includes('/undo-delivery?') && r.request().method() === 'POST')
            await page.getByRole('button', { name: '撤销本批交付' }).click({ timeout: 8000 })
            const res = await response
            assert.ok(res.ok(), await res.text())
            const data = (await res.json()).data
            console.log('撤销', data)
            if (data.skipped.length) await page.getByText(/未恢复/).first().waitFor({ timeout: 5000 })
            assert.equal((await other.request.post(res.url())).status(), 409)
            return data
          }
          assert.deepEqual((await undo()).restored.sort(), [firstId, trial].sort())
          assert.deepEqual((await read(canvasUrl)).document, expected)
          assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
          assert.equal((await read(canvasUrl)).delivery_undo_revision, undefined)
          const compared = (await read(reviewUrl)).changes.find(c => c.card_id === trial)
          assert.equal(compared.previous.seconds, '8')
          assert.equal(compared.actual.seconds, '5')
          assert.equal(compared.proposed.seconds, '8')
          assert.equal(compared.selectable, true)
          const anotherBatch = async ids => {
            await page.goto(list)
            await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
              .getByRole('button', { name: '拍摄设计' }).click()
            const claim = page.getByRole('button', { name: /接管方案|重新申请编辑/ })
            const writable = page.getByText('本窗口正在编辑', { exact: true })
            await writable.or(claim).first().waitFor()
            if (await claim.isVisible()) await claim.click()
            await writable.waitFor()
            await click('查看设计差异')
            await target.selectOption(trial)
            for (const key of ids) await page.getByRole('article').filter({ hasText: key })
              .getByRole('button', { name: '采用候选全文' }).click({ timeout: 5000 })
            await decide('adopt', true)
            return read(canvasUrl)
          }
          const editCanvas = async (snapshot, edit) => {
            const document = structuredClone(snapshot.document)
            edit(document.cards)
            await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: snapshot.revision, document }, 'PUT')
            return read(canvasUrl)
          }
          const stillId = shot.productions.find(link => link.position_id === 'opening').model_card_id
          const editText = (cards, key, text) => { cards.find(c => c.id === key).prompt.segments[0].text = text }
          await editCanvas(await read(canvasUrl), cards => editText(cards, stillId, '画布原稿'))
          const batch = await anotherBatch([firstId, stillId])
          const changedAgain = await editCanvas(batch, cards => editText(cards, firstId, '后来的决定'))
          const stillImage = changedAgain.document.cards.find(c => c.id === stillId).input_bindings[0].source.card_id
          const original = output + '/media/' + changedAgain.document.cards.find(c => c.id === stillImage).file_id + '.png'
          await rename(original, original + '.offline')
          try {
            const partial = await undo()
            assert.deepEqual(partial.restored, [trial])
            assert.ok(partial.skipped.some(msg => msg.includes(firstId) && msg.includes('变化')))
            assert.ok(partial.skipped.some(msg => msg.includes(stillId) && msg.includes('参考图')))
          } finally {
            await rename(original + '.offline', original)
          }
          const safe = structuredClone(expected)
          editText(safe.cards, firstId, '后来的决定')
          assert.deepEqual((await read(canvasUrl)).document, safe)
          const again = await anotherBatch([firstId])
          const later = await editCanvas(again, cards => {
            const target = cards.find(c => c.id === trial)
            target.prompt.segments.push({ id: 'later', kind: 'reference', binding_id: target.input_bindings[0].id })
          })
          const partial = await undo()
          assert.deepEqual(partial.restored, [firstId])
          assert.ok(partial.skipped[0].includes(trial))
          editText(later.document.cards, firstId, '后来的决定')
          assert.deepEqual((await read(canvasUrl)).document, later.document)
          assert.equal((await read(fileUrl)).canvas_locations.length, locations.length + 1)
          const file = await other.request.get(studio + '/files/' + history.file + '/download')
          assert.ok(file.ok())
          assert.deepEqual(await file.body(), await readFile(fixture + '/sample.mp4'))
        }
        for (const card of expected.cards.filter(c => c.id !== trial && (!undoDelivery || c.id !== firstId))) assert.deepEqual(final.document.cards.find(c => c.id === card.id), card)
        assert.deepEqual(await read(detail), secondPlan)
        if (!undoDelivery) assert.deepEqual((await read(reviewUrl)).changes, [])
        assert.deepEqual((await read(studio + '/generation-canvases/' + receipt.canvas_id + '/runtime' + query)).runs, history?.runs ?? [])
        console.log('方案', secondPlan.id, secondPlan.revision, '使用', (await read(fileUrl)).canvas_locations.length)
        assert.deepEqual(await read(api + '/api/v1/film/tasks'), history?.tasks ?? baseline)
        const after = await send(controls)
        for (const key of observed) assert.deepEqual(after[key], (history?.counts ?? prepared)[key])
        console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length, '使用', locations.length)
        return
      }
      await page.getByText('画布相关配置已手动调整，请核对').waitFor({ timeout: 5000 })
      assert.equal(await update.count(), 0)
      const denied = async card_id => page.request.post(reviewUrl, { data: {
        ...body, request_id: crypto.randomUUID(), card_id, revision: latest.revision, canvas_revision: manual.revision,
      } })
      for (const card of [id, trial]) assert.equal((await denied(card)).status(), 409)
      assert.deepEqual(await read(canvasUrl), manual)
      await click('收起设计差异')
      const restored = await adjust(manual, 8)
      const [last] = await apply(restored, 8, 5)
      assert.deepEqual(await read(detail), latest)
      // 用户重新指定了制作归属。试验卡即使配置相同也不能接收原卡的自动更新。
      const replaced = structuredClone(last.document)
      const link = replaced.cards.find(c => c.id === receipt.card_id).productions.find(p => p.model_card_id === id)
      link.model_card_id = trial
      await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: last.revision, document: replaced }, 'PUT')
      const detached = await read(canvasUrl)
      const next = await propose(8)
      await click('查看设计差异')
      await page.getByText('原生成卡的制作归属已变化，请核对').waitFor({ timeout: 5000 })
      assert.equal(await update.count(), 0)
      for (const card_id of [id, trial]) {
        const denied = await page.request.post(reviewUrl, { data: {
          ...body, request_id: crypto.randomUUID(), card_id, revision: next.revision, canvas_revision: detached.revision,
        } })
        assert.equal(denied.status(), 409)
      }
      assert.deepEqual(await read(canvasUrl), detached)
      assert.deepEqual((await read(fileUrl)).canvas_locations, locations)
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const after = await send(controls)
      for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
      console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length,
        '方案', latest.revision, next.revision, '画布', last.revision, detached.revision, '使用', locations.length)
      return
    }
    assert.deepEqual(shot.production_positions.filter(p => p.purpose === 'segment').map(p => p.use_seconds), [7, 5])
    assert.equal(new Set(shot.productions.map(p => p.model_card_id)).size, deliverText ? 3 : 2)
    for (const [i, row] of result.video_positions.entries()) {
      const owner = videoOwners[i]
      assert.equal(owner.role, 'segment')
      assert.equal(owner.position_id, row.position.position_id)
      const position = shot.production_positions.filter(p => p.purpose === 'segment')[i]
      assert.equal(position.position_id, owner.position_id)
      assert.equal(position.start, row.position.start)
      assert.equal(position.end, row.position.end)
      assert.equal(position.handoff, row.position.handoff)
      const model = canvas.document.cards.find(c => c.id === owner.model_card_id)
      assert.equal(model.type, 'model.video')
      assert.equal(model.model_id, ['story-video-model', 'other-video'][i])
      assert.equal(model.config.seconds, [8, 5][i])
      assert.equal(model.config.ratio, row.ratio)
      assert.equal(model.config.resolution, row.resolution)
      if (multi && i === 0) {
        assert.deepEqual(model.input_bindings.map(b => b.input_port), subjects
          ? ['subject_image', 'subject_image'] : ['first_frame', 'last_frame'])
        if (subjects) assert.deepEqual(model.input_bindings.map(b => b.subject_name), ['player0', 'player1'])
        for (const binding of model.input_bindings) {
          assert.equal(canvas.document.cards.find(c => c.id === binding.source.card_id).file_id, image)
        }
      } else if (stunt && i === 1) {
        const [binding] = model.input_bindings
        assert.deepEqual(model.input_bindings.map(b => canvas.document.cards.find(c => c.id === b.source.card_id).file_id),
          row.image_inputs.map(input => input.file_id))
        assert.equal(binding.input_port, 'reference_image')
        assert.equal(canvas.document.cards.find(c => c.id === binding.source.card_id).file_id, stuntFile.id)
      } else assert.deepEqual(model.input_bindings, [])
      if (!deliverText) assert.deepEqual(model.prompt.segments, [])
    }
    await page.waitForURL('**/canvases/' + receipt.canvas_id + (recovery ? '?card=' + receipt.card_id : ''))
    const followCorridor = corridor && await pair({ receipt, canvas, shot, videoOwners, detail, baseline, prepared })
    if (pairedVideo) return pair({ receipt, canvas, shot, videoOwners, detail, baseline, prepared, recovery, compareEntries, raceCard })
    for (const pass of ['first', 'reopen']) {
      if (pass === 'reopen') {
        await page.setViewportSize({ width: 375, height: 768 })
        await page.reload()
      }
      await openCanvasCard(page, shot.id)
      await page.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 5000 })
      const basis = page.getByRole('region', { name: '交付依据' })
      const text = await basis.innerText()
      for (const phrase of ['计划使用 12 秒', '计划生成 13 秒', '制作余量 1 秒', '素材实际时长未知',
        '第三声已落，尚未转身', '保持姿态，不多敲或提前转身', '不重放第三声', '保持跟拍，转身']) {
        assert.ok(text.includes(phrase), text)
      }
      if (transition) {
        assert.match(text, /计划使用终点 7 秒.*后段承接/s)
        assert.ok(text.includes({ last_frame: '动态取文件末帧', manual: '等待人工选帧', alternative: '固定替代画面' }[transition]), text)
        assert.ok(text.includes('未批准后段首帧输入'), text)
      }
      assert.match(text, /story-video-model.*承担次数 3.*other-video.*承担次数 0/s)
      await basis.scrollIntoViewIfNeeded()
      assert.ok(await basis.evaluate(el => el.scrollWidth <= el.clientWidth))
      await page.screenshot({ path: output + '/video-' + pass + '.png' })
    }
    const runtime = await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)
    assert.deepEqual(runtime.runs, [])
    if (stunt) {
      const { players } = canvas.document.fixed_source.shot_basis[shot.id].shot.staging
      assert.deepEqual(players, result.shots[0].staging.players)
      assert.deepEqual(players.map(p => p.reference.file_id), [image, image])
      const [span] = players[0].spans
      assert.deepEqual([span.performer, span.action, span.start_seconds, span.end_seconds], ['替身甲', '翻窗', 7, 12])
      assert.equal(span.reference.file_id, stuntFile.id)
      // 保存会补齐同一对卡的兼容候选端口，实际采用仅认 input_bindings。
      const rear = canvas.document.edges.filter(e => e.target_card === videoOwners[1].model_card_id)
      const edge = rear.find(e => e.target_port === 'reference_image')
      const ordered = rear.filter(e => e.target_port === 'reference_image')
      const front = canvas.document.cards.find(c => c.id === videoOwners[0].model_card_id)
      const sources = front.input_bindings.map(b => b.source.card_id)
      const still = canvas.document.cards.find(c => c.type === 'model.image')
      const stillSources = still?.input_bindings.map(b => b.source.card_id) ?? []
      if (deliverText) {
        assert.equal(still.input_bindings[0].input_port, 'image')
        // 接收方按实际制作位置重读持久化展开值，不提交预检或运行。
        for (const [card, text, files] of [
          [still, '晨光落在厂房[media:1]', [image]],
          [front, '敲三声后停住', []],
          [canvas.document.cards.find(c => c.id === edge.target_card), '转身翻窗[@1]', [stuntFile.id]],
        ]) {
          const compiled = await read(studio + '/generation-canvases/' + canvas.id + '/cards/' + card.id + '/compile' + query)
          console.log('交接输入', card.id, card.model_id, card.config, compiled.text, compiled.media.map(item => item.file_id), compiled.diagnostics)
          assert.equal(compiled.revision, canvas.revision)
          if (card === still) {
            assert.equal(compiled.can_run, false)
            assert.ok(compiled.diagnostics.some(issue => issue.code === 'MODEL_REQUIRED'))
          }
          assert.equal(compiled.text, text)
          assert.deepEqual(compiled.media.map(item => item.file_id), files)
        }
        assert.equal(runtime.current_outputs[stillSources[0]][0].file_id, image)
      }
      assert.deepEqual(Object.keys(runtime.current_outputs).sort(), [...sources, ...stillSources, ...ordered.map(e => e.source_card)].sort())
      const [originalOutput] = runtime.current_outputs[edge.source_card]
      assert.equal(originalOutput.file_id, stuntFile.id)
      assert.equal(originalOutput.result_set_id, null)
      assert.equal(edge.target_card, videoOwners[1].model_card_id)
      assert.equal(edge.target_port, 'reference_image')
      assert.deepEqual(canvas.document.input_order[edge.target_card].reference_image, ordered.map(e => e.id))
      const file = await read(studio + '/files/' + stuntFile.id)
      console.log('翻窗', span, edge, file.canvas_locations, file.plan_locations)
      assert.deepEqual(file.canvas_locations.map(row => [row.card_id, row.kind]).sort(), [
        [shot.id, 'card_content'], [edge.source_card, 'card_content'], [edge.target_card, 'ordinary_reference'],
      ].sort())
      assert.equal(file.plan_locations.length, deliverText ? 3 : 2)
      assert.ok(file.plan_locations.every(row => row.span_id === span.id && row.participant_id === 'player0'))
      const original = await read(studio + '/files/' + image)
      assert.deepEqual([...new Set(original.canvas_locations.map(row => row.card_id))].sort(),
        (multi ? [shot.id, ...sources, front.id, ordered[1].source_card, edge.target_card] : deliverText ? [shot.id, ...stillSources, still.id] : [shot.id]).sort())
      if (multi) {
        console.log('前段', front.input_bindings, original.canvas_locations)
        assert.deepEqual(original.canvas_locations.filter(row => row.card_id === front.id).map(row => row.kind).sort(),
          subjects ? ['subject_reference'] : ['first_frame', 'last_frame'])
        assert.deepEqual(original.plan_locations.filter(row => row.position_id === videoOwners[0].position_id)
          .map(row => row.participant_id).sort(), subjects ? ['player0', 'player1'] : ['player0', 'player0', 'player1', 'player1'])
      }
    } else if (transition) {
      const { cards, edges } = canvas.document
      const source = cards.find(c => c.type === 'processor.last_frame' || c.type === 'content.image')
      assert.equal(result.video_positions[0].segment.bridge.kind, transition)
      assert.deepEqual(canvas.document.fixed_source.shot_basis[shot.id].incoming_bridges,
        { [videoOwners[1].position_id]: result.video_positions[0].segment.bridge })
      if (transition === 'manual') {
        assert.equal(source, undefined)
        assert.deepEqual(edges, [])
      } else {
        assert.ok(edges.some(e => e.source_card === source.id && e.target_card === videoOwners[1].model_card_id &&
          e.target_port === 'first_frame'))
        if (transition === 'last_frame') {
          assert.equal(source.type, 'processor.last_frame')
          assert.ok(edges.some(e => e.source_card === videoOwners[0].model_card_id && e.target_card === source.id && e.target_port === 'video'))
        } else {
          assert.equal(source.file_id, result.video_positions[0].segment.bridge.file_id)
          const file = await read(studio + '/files/' + source.file_id)
          console.log(source.file_id, file.canvas_locations)
          assert.ok(file.canvas_locations.some(row => row.card_id === source.id))
          assert.equal(runtime.current_outputs[source.id][0].file_id, source.file_id)
        }
      }
      if (transition === 'manual') assert.deepEqual(runtime.current_outputs, {})
      if (transition === 'last_frame') {
        assert.deepEqual(Object.keys(runtime.current_outputs), [source.id])
        const [waiting] = runtime.current_outputs[source.id]
        assert.deepEqual([waiting.processing_status, waiting.available, waiting.file_id, waiting.token, waiting.result_set_id],
          ['waiting', false, null, '', null])
      }
    } else {
      assert.deepEqual(runtime.current_outputs, {})
      assert.deepEqual(canvas.document.edges, [])
      assert.deepEqual(canvas.document.input_order, {})
    }
    assert.deepEqual((await read(canvasUrl)).document, canvas.document)
    if (transition === 'alternative') {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.reload()
      const target = videoOwners[1].model_card_id
      const rear = await openCanvasCard(page, target)
      const saved = page.waitForResponse(r => r.url().includes('/generation-canvases/' + canvas.id + '?') && r.request().method() === 'PUT')
      await rear.getByRole('region', { name: '视频实际输入' }).getByRole('button', { name: /^采用 .* 为首帧$/ }).click({ timeout: 5000 })
      const response = await saved
      assert.ok(response.ok(), await response.text())
      const next = await read(canvasUrl)
      const model = next.document.cards.find(c => c.id === target)
      assert.equal(model.input_bindings[0].input_port, 'first_frame')
      assert.equal(next.document.cards.find(c => c.id === model.input_bindings[0].source.card_id).file_id, result.still_positions[0].file_id)
      assert.deepEqual(model.prompt, canvas.document.cards.find(c => c.id === target).prompt)
      assert.deepEqual(next.document.cards.filter(c => c.id !== target), canvas.document.cards.filter(c => c.id !== target))
      assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, [])
      if (checkBridge) {
        const { checkRequiredFrame } = await import('./videoOmissions.mjs')
        await checkRequiredFrame({ next, model, canvasUrl, send, read, studio, query })
      }
      console.log('主动采用首帧', next.revision, model.input_bindings)
    }
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
    const after = await send(controls)
    for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
    console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length)
    if (pendingFrame) {
      const { verifyPendingFrame } = await import('./pendingFrame.mjs')
      return verifyPendingFrame({ page, list, studio, query, canvas, videoOwners, read, send, fixture, controls, prepared, api })
    }
    if (produceSubjects) {
      const { produceSubjectsTrial } = await import('./produceSubjects.mjs')
      return produceSubjectsTrial({ page, list, send, studio, query, read, controls, canvas, shot, videoOwners,
        stuntFile, image, sameContent, distinct, renameReferences, detail, receipt, videoOmissions, api, fixture })
    }
    if (produceStill) {
      if (saveFirst) {
        const { saveFirstTrial } = await import('./saveFirst.mjs')
        return saveFirstTrial({ page, list, canvas, shot, studio, query, read, controls, image, api, baseline, other, uploadStill, mode: saveFirst })
      }
      const { produceStartImage } = await import('./produceStartImage.mjs')
      const receipts = corridor ? [] : undefined
      await produceStartImage({ receipts, page, list, canvas, shot, studio, query, read, send, controls, image, sameContent, api, baseline, compareEntries, effectiveSettings: effectiveSettings || archiveRecovery || comparePosition, archiveRecovery, comparePosition })
      if (originalRace) {
        const { checkOriginalRace } = await import('./originalRace.mjs')
        await checkOriginalRace({ page, other, list, studio, canvasUrl, detail, read, send, controls, image, shot, api, query })
      }
      if (produceStunt) {
        const { produceStuntSegments } = await import('./produceStuntSegments.mjs')
        await produceStuntSegments({ receipts, page, studio, query, read, controls, canvas, shot, videoOwners, stuntFile, sameContent, detail, receipt, effectiveSettings, send, fixture })
        if (followCorridor) await followCorridor(receipts)
      }
    }
    return
  }
  if (segments) {
    const original = result.video_positions[0].position.position_id
    const saveVideo = async () => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存视频安排')
      const response = await saved
      assert.ok(response.ok(), await response.text())
      result = (await response.json()).data
      assert.deepEqual(result, await send(detail))
      assert.equal(result.shots.length, 1)
      await page.getByRole('button', { name: '保存视频安排' }).waitFor({ state: 'hidden' })
      assert.ok(result.video_positions.every(v => v.approach_id === result.shots[0].id))
    }
    await click('直配视频')
    await click('拆分本段')
    await page.getByLabel('接点秒数').fill('3')
    await page.getByLabel('共享动作接点').fill('汽笛已响，机位不动', { timeout: 4000 })
    await page.getByLabel('承接方式').fill('声音延续')
    await page.getByLabel('承担次数').first().fill('1')
    await page.getByLabel('承担次数').last().fill('0')
    if (mixed) {
      await page.getByRole('button', { name: '更换本段模型' }).last().click({ timeout: 4000 })
      await click('第二模型')
      await page.getByText(/混用模型/).first().waitFor()
    }
    await saveVideo()
    const [a, b] = result.video_positions
    assert.equal(a.position.position_id, original)
    assert.equal(a.end_seconds, 3)
    assert.equal(b.position.start, '汽笛已响，机位不动')
    assert.deepEqual(b.segment.sources, [original])
    await click('返回画布列表')
    await click(plan.name)
    if (mixed) {
      const route = '**/models/other-video/capability*'
      await page.route(route, request => request.abort())
      await click('直配视频')
      await page.getByText('能力读取失败，已保留选择', { exact: true }).waitFor({ timeout: 4000 })
      assert.ok(await page.getByRole('button', { name: '保存视频安排' }).isDisabled())
      assert.deepEqual(await send(detail), result)
      await page.getByRole('group', { name: /主拍法/ }).getByRole('button', { name: /取\s*消/ }).click()
      await page.unroute(route)
    }
    if (pairRange) {
      await click('直配视频')
      await page.getByRole('button', { name: '拆分本段' }).first().click()
      await page.getByLabel('共享动作接点').first().fill('抬手')
      await page.getByLabel('承担次数').first().fill('1')
      await page.getByLabel('承担次数').nth(1).fill('0')
      await saveVideo()
      assert.equal(result.video_positions.length, 3)
      await page.getByLabel('替代末段').selectOption('1')
    } else if (!partAlternative) {
      await click('直配视频')
      assert.equal(await page.getByLabel('承接方式').inputValue(), '声音延续')
      if (mixed) {
        assert.deepEqual([a.model_id, b.model_id], ['story-video-model', 'other-video'])
        await page.getByText(/混用模型/).first().waitFor({ timeout: 4000 })
        await saveVideo()
        assert.deepEqual(result.video_positions, [a, b])
        await click('直配视频')
        await click('统一为场次模型')
        await saveVideo()
        assert.deepEqual(result.video_positions, [a, { ...b, model_id: a.model_id }])
        await click('直配视频')
      }
      await click('合并下一段')
      await saveVideo()
      assert.equal(result.video_positions.length, 1)
      assert.equal(result.video_positions[0].segment.count, 1)
      assert.ok(result.video_positions[0].segment.sources.includes(b.position.position_id))
    }
  }
  if (alternative) {
    const primary = result.video_positions
    const apply = async name => {
      const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click(name)
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      result = (await response.json()).data
      assert.deepEqual(result, await send(detail))
      assert.deepEqual(result.video_positions, primary)
      assert.deepEqual(result.shots.map(row => row.duration), [4.5])
    }
    if (partAlternative) await page.getByLabel('替代末段').selectOption('0')
    await page.getByRole('button', { name: '新增备选拍法' }).click({ timeout: 4000 })
    if (pairRange) await click('合并下一段')
    await click('拆分本段')
    await page.getByLabel('共享动作接点').fill('汽笛将响，镜头上摇')
    await apply('保存备选拍法')
    assert.equal(result.alternatives[0].selected, false)
    assert.equal(result.alternatives[0].positions.length, 2)
    await click('查看备选')
    await page.getByText(/前接.*后接/).waitFor()
    await page.getByText(/汽笛将响，镜头上摇/).first().waitFor()
    await click('取消切换')
    assert.deepEqual(await send(detail), result)
    if (!partAlternative && !official) {
      await click('查看备选')
      await apply('确认采用备选')
    }
    if (deliverAlternative) {
      const { send: read } = storyboardRequests(await device(), controls)
      const prepared = await send(controls)
      const baseline = await read(api + '/api/v1/film/tasks')
      await page.getByLabel('拟交付第 1 场', { exact: true }).check()
      const button = page.getByRole('button', { name: '交付并打开新画布', exact: true })
      await button.waitFor({ timeout: 4000 })
      if (partAlternative) await page.getByLabel('纳入备选拍法 1').uncheck()
      const saved = page.waitForResponse(r => r.url().includes('/first-delivery?'))
      await button.click()
      const response = await saved
      assert.ok(response.ok(), await response.text())
      const receipt = (await response.json()).data
      console.log(receipt)
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      const url = studio + '/generation-canvases/' + receipt.canvas_id + query
      const alt = result.alternatives[0]
      if (partAlternative) {
        const first = await read(url)
        const original = first.document.cards.find(c => c.id === receipt.card_id)
        assert.equal(original.alternatives?.length ?? 0, 0)
        await page.goto(list)
        const document = structuredClone(first.document)
        const model = document.cards.find(c => c.id === original.productions[0].model_card_id)
        const trials = [{ ...model, id: 'other-model', model_id: 'other-video' },
          { ...model, id: 'other-seed', config: { ...model.config, seed: 376 } }]
        const withTrials = document.cards.find(c => c.id === receipt.card_id)
        for (const trial of trials) withTrials.productions.push({ ...original.productions[0], model_card_id: trial.id })
        const extra = { id: 'extra', type: 'direction.shot', name: '反应补拍' }
        document.cards.push(...trials, extra)
        await send(url, { request_id: crypto.randomUUID(), expected_revision: first.revision, document }, 'PUT')
        const before = await read(url)
        await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: result.name, exact: true }) })
          .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
        await page.getByLabel('拟交付第 1 场', { exact: true }).check()
        const supplement = page.waitForResponse(r => r.url().includes('/add-shots?'))
        await page.getByRole('button', { name: '加入原画布' }).click()
        const added = await supplement
        assert.ok(added.ok(), await added.text())
        const addition = (await added.json()).data
        console.log(addition)
        assert.deepEqual(addition.added[0].position_ids, alt.positions.map(p => p.position.position_id))
        assert.deepEqual((await read(detail)).additions, [addition])
        const invalid = await page.request.post(added.url(), { data: { ...added.request().postDataJSON(), position_ids: ['missing'] } })
        assert.equal(invalid.status(), 409)
        await page.getByRole('button', { name: /打开对应镜头/ }).click()
        await page.waitForURL(u => u.href.includes(receipt.card_id))
        const current = await read(url)
        assert.deepEqual(current.document.cards.find(c => c.id === receipt.card_id).productions.slice(0, 4), withTrials.productions)
        for (const card of before.document.cards.filter(c => c.id !== receipt.card_id))
          assert.deepEqual(current.document.cards.find(c => c.id === card.id), card)
        assert.equal(current.document.cards.length, before.document.cards.length + alt.positions.length)
      }
      const canvas = await read(url)
      const shot = canvas.document.cards.find(c => c.id === receipt.card_id)
      if (official) {
        const { verifyOfficial } = await import('./verifyOfficial.mjs')
        return verifyOfficial({ page, read, send, list, url, canvas, shot, primary, alt, pairRange, receipt,
          detail, controls, prepared, api, baseline, fixture, studio, query })
      }
      assert.equal(!!shot.alternatives[0].is_official, !partAlternative)
      assert.equal(shot.alternatives[0].alternative_id, alt.positions[0].approach_id)
      assert.deepEqual(shot.alternatives[0].replaces, partAlternative ? alt.source_ids : 'whole')
      assert.equal(shot.production_positions.reduce((n, p) => n + p.use_seconds, 0), 4.5)
      assert.equal(shot.alternatives[0].production_positions.reduce((n, p) => n + p.use_seconds, 0), partAlternative ? 3 : 4.5)
      assert.deepEqual(shot.productions.map(p => p.position_id), [...primary, ...(partAlternative ? [primary[0], primary[0]] : []),
        ...alt.positions].map(p => p.position.position_id))
      await page.reload()
      await openCanvasCard(page, receipt.card_id)
      const arrangement = partAlternative ? '备选 1 · 片段 1' : '备选 1 · 整镜 · 正式'
      await page.getByRole('button', { name: arrangement, exact: true }).click({ timeout: 5000 })
      const positions = page.getByRole('region', { name: '制作位置', exact: true })
      await positions.getByRole('button', { name: '视频片段 1', exact: true }).click()
      assert.equal(await positions.getByLabel('起始状态', { exact: true }).inputValue(), alt.positions[0].position.start)
      assert.deepEqual(await read(url), canvas)
      assert.deepEqual((await read(studio + '/generation-canvases/' + receipt.canvas_id + '/runtime' + query)).runs, [])
      assert.deepEqual((await read(detail)).first_delivery, receipt)
      const edit_token = crypto.randomUUID()
      const opened = await send(detail + '/editor', { action: 'open', edit_token })
      if (!opened.writable) assert.ok((await send(detail + '/editor', { action: 'takeover', expected: opened.version, edit_token })).writable)
      const row = alt.positions[0]
      const { position_id, purpose } = row.position
      const card_id = shot.productions.find(p => p.position_id === position_id).model_card_id
      const text = '备选专用的上摇镜头'
      const currentPlan = await read(detail)
      const written = await send(detail, { edit_token, name: currentPlan.name, revision: currentPlan.revision,
        basis_version: currentPlan.basis_version, write_prompt: { shot_id: row.shot_id, approach_id: row.approach_id,
          position_id, purpose, text } }, 'PUT')
      const endpoint = detail + '/fill-prompt' + query
      const targets = (await read(endpoint)).targets
      assert.deepEqual(targets.map(t => t.card_id), [card_id])
      const filled = await send(endpoint, { edit_token, revision: written.revision, basis_version: written.basis_version,
        canvas_revision: canvas.revision, card_id, position_id })
      const updated = await read(url)
      assert.equal(updated.revision, filled.canvas_revision)
      assert.equal(updated.document.cards.find(c => c.id === card_id).prompt.segments[0].text, text)
      assert.deepEqual(updated.document.cards.filter(c => c.id !== card_id), canvas.document.cards.filter(c => c.id !== card_id))
      console.log('备选正文', filled)
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
      const after = await send(controls)
      for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], prepared[key])
      console.log('准备', baseline.items?.length ?? baseline.length, prepared.analysis_calls.length, prepared.media_calls.length)
      return
    }
    assert.equal(result.alternatives[0].selected, true)
    await click('返回画布列表')
    await click(plan.name)
    await click('查看备选')
    await page.getByText(/正式安排.*2 段/).waitFor()
    await apply('确认恢复主拍法')
    assert.equal(result.alternatives[0].selected, false)
    await click('查看备选')
    await apply('确认采用备选')
  }
  await click('返回画布列表')
  if (copying) {
    await page.goto(list)
    await click('复制方案 ' + plan.name)
    await page.getByLabel('沿用原方案剧本和拍摄范围').check()
    await page.getByLabel('复用第 1 镜').check({ timeout: 5000 })
    await page.getByLabel('主拍法视频').check()
    await click('核对镜头和素材')
    await page.getByText('剧本条目和已选素材核对通过').waitFor()
    const savedCopy = page.waitForResponse(r => r.url().endsWith('/copies'))
    await click('创建副本')
    const copy = (await (await savedCopy).json()).data
    assert.deepEqual(copy.video_positions, result.video_positions)
    assert.deepEqual(copy.alternatives, [])
    await click('返回画布列表')
    await click(copy.name)
    assert.match(await page.getByRole('region', { name: '文字分镜' }).innerText(), /清晨空厂/)
    assert.deepEqual(await send(path + '/shooting-plans/' + copy.id), copy)
    assert.deepEqual(await send(detail), result)
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
    const after = await send(controls)
    for (const key of ['direction_calls', 'analysis_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
    console.log('copy', plan.id, copy.id, copy.revision)
    return
  }
  if (exiting) {
    const remove = page.getByRole('dialog', { name: '移出第 1 场' })
    const selected = page.getByRole('checkbox', { name: '纳入第 1 场', exact: true })
    await click(plan.name)
    await selected.click()
    const impact = remove.getByRole('region', { name: '受影响的未交付成果' })
    const affected = await impact.innerText({ timeout: 3000 })
    assert.ok(affected.includes(result.still_positions[2].file_id))
    assert.ok(affected.includes(result.position_prompts[0].text))
    assert.match(affected, /0–7.*缺正文/)
    await remove.getByRole('button', { name: /取\s*消/ }).click()
    assert.deepEqual(await send(detail), result)
    const removeScene = async () => {
      await selected.click()
      await remove.getByRole('button', { name: '移出并保留成果' }).click()
    }
    const saveScope = async (order, change) => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT' &&
        r.request().postDataJSON().shooting_order?.length === order.length, { timeout: 10000 })
      await change()
      assert.ok((await saved).ok())
      await page.getByText('方案已保存', { exact: true }).waitFor({ timeout: 3000 })
      const read = await send(detail)
      assert.deepEqual(read.shooting_order, order)
      for (const key of ['shots', 'still_positions', 'video_positions', 'position_prompts']) assert.deepEqual(read[key], result[key])
      result = read
    }
    await saveScope([], removeScene)
    await saveScope(['mill'], () => selected.click())
    // 服务已移出，暂扣回执，原窗立即勾回。晚到的回执不能覆盖新选择。
    const held = Promise.withResolvers()
    const release = Promise.withResolvers()
    const pattern = '**/' + plan.id
    const delayRemoval = async route => {
      if (route.request().method() !== 'PUT' || route.request().postDataJSON().shooting_order.length) return route.continue()
      const response = await route.fetch()
      held.resolve(response.ok())
      await release.promise
      await route.fulfill({ response })
    }
    await page.route(pattern, delayRemoval)
    await saveScope(['mill'], async () => {
      await removeScene()
      await page.getByText('保存中…', { exact: true }).first().waitFor({ timeout: 5000 })
      try {
        assert.ok(await held.promise)
        assert.deepEqual((await send(detail)).shooting_order, [])
        await selected.click({ timeout: 3000 })
      } finally { release.resolve() }
    })
    await page.unroute(pattern, delayRemoval)
    await saveScope([], removeScene)
    await click('返回画布列表')
    await click(plan.name)
    await saveScope(['mill'], () => selected.click())
    await click('返回画布列表')
    await click('放弃方案 ' + plan.name)
    const discard = page.getByRole('dialog', { name: '放弃拍摄方案' })
    const loss = discard.getByRole('region', { name: '受影响的未交付成果' })
    assert.match(await loss.innerText({ timeout: 3000 }), /第七秒第三声落下/)
    assert.ok((await loss.innerText()).includes(result.still_positions[2].file_id))
    await discard.getByRole('button', { name: /取\s*消/ }).click()
    await discard.waitFor({ state: 'hidden' })
    assert.deepEqual(await send(detail), result)
  }
  await click(plan.name)
  if (still) {
    for (const [i, item] of result.position_prompts.entries()) {
      assert.equal(await page.getByLabel('图片提示词正文').nth(i).inputValue(), item.text)
      assert.ok(item.text.endsWith('晨光'))
    }
    for (const row of result.still_positions) {
      const text = await page.getByRole('region', { name: '文字分镜' }).locator('span').filter({ hasText: '汽笛前' }).filter({ hasText: row.position.intent }).first().innerText()
      assert.ok(text.includes('汽笛前') && text.includes(row.source || row.file_id || '待补素材'), text)
    }
  }
  if (uses) {
    await click('直配视频')
    const role = page.getByLabel('输入用途')
    await role.first().selectOption('subject', { timeout: 4000 })
    await page.getByRole('button', { name: '添加图片输入' }).first().click()
    await role.last().selectOption('start_frame')
    await page.getByText(/主体与首尾帧互斥/).first().waitFor({ timeout: 3000 })
    assert.ok(await page.getByRole('button', { name: '保存视频安排' }).isDisabled())
    await page.getByRole('group', { name: /主拍法/ }).getByRole('button', { name: /取[ ]*消/ }).click()
    assert.deepEqual(await send(detail), result)
    await click('直配视频')
    assert.equal(await role.first().inputValue(), 'reference')
    await page.getByLabel('视频模式').selectOption('subject_reference')
    await role.first().selectOption('subject')
    const subject = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('保存视频安排')
    const saved = (await (await subject).json()).data
    assert.equal(saved.video_positions[0].image_inputs[0].role, 'subject')
    assert.deepEqual(await send(detail), saved)
    await click('直配视频')
    await page.getByLabel('视频模式').selectOption('first_last_frames')
    await role.first().selectOption('start_frame')
    await page.getByRole('button', { name: '添加图片输入' }).first().click()
    await role.last().selectOption('end_frame')
    await page.getByLabel('图片处理').last().fill('裁切右手')
    const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('保存视频安排')
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    result = (await response.json()).data
    assert.deepEqual(result.video_positions[0].image_inputs.map(r => [r.file_id, r.role, r.treatment]),
      [[image, 'start_frame', '原图'], [image, 'end_frame', '裁切右手']])
    assert.deepEqual(await send(detail), result)
  }
  if (uses) {
    await click('直配视频')
    await click('拆分本段')
    await page.getByLabel('图片处理').last().fill('保留全景')
    assert.ok(await page.getByRole('button', { name: '合并下一段' }).isDisabled())
    await page.getByRole('group', { name: /主拍法/ }).getByRole('button', { name: /取[ ]*消/ }).click()
    assert.deepEqual(await send(detail), result)
  }
  const other = await device({ viewport: { width: 375, height: 768 } })
  await other.goto(list)
  if (!video && !staging && !design) {
    await other.getByText(/已完成分镜 1 场.*已交付 0 场/).waitFor({ timeout: 6000 })
  }
  await other.getByRole('button', { name: plan.name, exact: true }).click()
  if (!video && !staging && !design) {
    const saved = await progress(other)
    if (still) {
      assert.equal(saved.match(/已有正文/g)?.length, 4)
      assert.equal(saved.match(/待素材/g)?.length, 3)
      assert.doesNotMatch(saved, /缺正文/)
    } else assert.match(saved, /第 1 镜.*仅设计/)
  }
  for (const session of [page, other]) {
    const region = session.getByRole('region', { name: '文字分镜' })
    const text = await region.innerText()
    for (const word of [...Object.values(fields), ...(spans ? ['替身甲', '翻窗背影', '图1.1', '输入顺序 1'] : []), ...(images ? ['正面体态参考', '输入顺序 2', image] : []), ...(staging ? ['青年', '老年', '右手松开', '左手持表', '怀表', '第二秒'] : [scenes[0].items[0].text]), direction]) assert.ok(text.includes(word), word)
    if (videoPrompt) {
      if (dynamic) {
        await region.getByText('展开预览', { exact: true }).first().click()
        assert.equal(await region.getByLabel('当前展开全文').first().textContent(), '开头摄影机全程跟拍，结尾')
      }
      if (references) {
        assert.equal(await region.getByLabel('图片提示词正文').inputValue(), '青年背影')
        assert.equal(await region.getByRole('checkbox', { checked: true, name: /翻窗背影|正面体态参考/ }).count(), 4)
      }
      for (const [index, prompt] of result.position_prompts.filter(p => p.purpose === 'segment').entries()) {
        assert.equal(await region.getByLabel('视频提示词正文').nth(index).inputValue(), prompt.text)
        assert.equal(prompt.position_id, result.video_positions[index].position.position_id)
      }
    }
    if (margin) {
      for (const word of ['计划使用 12 秒', local ? '计划生成 15 秒' : '计划生成 13 秒', local ? '制作余量 3 秒' : '制作余量 1 秒', '重叠 0 秒', '费用未知',
        '素材实际时长未知', '后期', '保持姿态，不多敲或提前转身', '不重放第三声']) assert.ok(text.includes(word), word)
    } else if (video) assert.match(text, /整镜视频.*0.*4.5.*5.*费用未知/)
    if (bridge) for (const word of ['计划使用终点 7 秒', '第三声已落，尚未转身', '文件末帧', '替代画面', '起始图', '结束图', '未批准后段首帧输入']) assert.ok(text.includes(word), word)
    if (alternative) assert.ok(text.includes('正式采用备选'), text)
    if (design) assert.ok(text.includes('已确认例外') && text.includes('门框遮挡'))
    assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  assert.deepEqual(await storyboardRequests(other, controls).send(detail), result)
  if (dynamic) {
    const field = page.getByLabel('视频提示词正文').first()
    const marker = '{{设计:["camera","mill"]}}'
    assert.equal(await field.inputValue(), '开头' + marker + '，结尾')
    await field.fill([direction, marker, '强调', marker, '对白：别动！'].join('\n'))
    await page.getByText(/固定文字与动态引用重复/).first().waitFor({ timeout: 3000 })
    const full = page.getByLabel('当前展开全文').first()
    assert.equal(await full.textContent(), '摄影机全程跟拍\n摄影机全程跟拍\n强调\n摄影机全程跟拍\n对白：别动！')
    const limit = page.getByLabel('手填字符上限').first()
    await limit.fill('0', { timeout: 3000 })
    await page.getByText('字符上限应为正整数').waitFor({ timeout: 3000 })
    await limit.fill('10')
    await click('移除这行固定文字')
    await page.getByText(/仍超限.*手动/).waitFor({ timeout: 3000 })
    assert.equal(await full.textContent(), '摄影机全程跟拍\n强调\n摄影机全程跟拍\n对白：别动！')
    await field.fill('{{设计:["camera","旧场"]}}')
    await page.getByText(/技术问题.*待解析/).waitFor({ timeout: 3000 })
    assert.doesNotMatch(await full.textContent(), /摄影机全程跟拍/)
    await page.getByRole('button', { name: '取消编辑', exact: true }).click()
    assert.equal(await full.textContent(), '开头摄影机全程跟拍，结尾')
    assert.deepEqual(await send(detail), result)
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('mill')
    await page.getByLabel('本场摄影方向').fill('从侧面跟拍')
    const change = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用摄影方向')
    const updated = (await (await change).json()).data
    assert.deepEqual(updated.position_prompts, result.position_prompts)
    assert.deepEqual(await send(detail), updated)
    await page.getByText('开头从侧面跟拍，结尾', { exact: true }).first().waitFor({ timeout: 4000 })
    const impact = page.getByRole('region', { name: '提示词更新范围' })
    await impact.waitFor({ timeout: 3000 })
    assert.match(await impact.innerText(), /第 1 场.*第 1 镜.*连续跟拍.*0–7 秒.*视频片段/)
    assert.match(await impact.innerText(), /开头摄影机全程跟拍，结尾.*开头从侧面跟拍，结尾/s)
    assert.doesNotMatch(await impact.innerText(), /7–12 秒/)
    const commit = async name => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click(name)
      result = (await (await saved).json()).data
      assert.deepEqual(await storyboardRequests(other, controls).send(detail), result)
    }
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('mill')
    await page.getByLabel('本场摄影方向').fill(direction)
    await commit('采用摄影方向')
    await impact.waitFor({ state: 'hidden', timeout: 3000 })
    await click('图片与外部制作')
    await page.getByLabel('制作要求').fill('门前背影')
    await page.getByLabel('范围起点').fill('敲门前')
    await commit('保存制作位置')
    await page.getByLabel('图片提示词正文').fill('起始图人工正文')
    await commit('保存图片正文')
    const original = result
    await click('直配视频')
    await page.getByLabel('声音起止').last().fill('第三声后只留风声')
    await commit('保存视频安排')
    assert.deepEqual(result.position_prompts, original.position_prompts)
    await impact.waitFor({ timeout: 3000 })
    assert.match(await impact.innerText(), /第 1 场.*第 1 镜.*连续跟拍.*7–12 秒.*视频片段.*第三声后只留风声/s)
    assert.doesNotMatch(await impact.innerText(), /0–7 秒|起始图/)
    await page.getByRole('button', { name: '按设计重新编写', exact: true }).last().click()
    await click('取消编辑')
    assert.deepEqual(await send(detail), result)
  }
  if (references) {
    for (const kind of ['图片', '视频']) {
      const field = page.getByLabel(kind + '提示词正文').first()
      const originalText = await field.inputValue()
      if (editPrompt) {
        await field.fill('先放弃这份调整')
        if (kind === '视频') {
          await page.getByText(/直接编辑可能偏离设计/).waitFor()
          await page.getByRole('link', { name: '返回本镜设计' }).click({ timeout: 3000 })
          assert.match(page.url(), /#plan-shot-/)
        }
        await page.getByRole('button', { name: '取消编辑' }).click({ timeout: 3000 })
        assert.equal(await field.inputValue(), originalText)
        assert.deepEqual(await send(detail), result)
      }
      const text = originalText + '，柔光'
      await field.fill(text)
      const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await page.getByRole('button', { name: '保存' + kind + '正文' }).first().click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const changed = (await response.json()).data
      const target = changed.position_prompts.find(p => p.text === text)
      for (const original of result.position_prompts) {
        const current = changed.position_prompts.find(p => p.position_id === original.position_id)
        assert.deepEqual(current, target === current ? { ...original, text } : original)
      }
      assert.ok(target)
      assert.deepEqual(await send(detail), changed)
      if (editPrompt) {
        const undo = page.getByRole('button', { name: '撤销' + kind + '正文修改' })
        await undo.waitFor({ timeout: 3000 })
        const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await undo.click()
        const restored = (await (await receipt).json()).data
        assert.deepEqual(await storyboardRequests(other, controls).send(detail), restored)
        for (const key of ['shots', 'shot_designs', 'video_positions', 'still_positions']) {
          assert.deepEqual(changed[key], result[key])
          assert.deepEqual(restored[key], result[key])
        }
        assert.equal(restored.position_prompts.length, result.position_prompts.length)
        for (const prompt of result.position_prompts ?? []) {
          assert.deepEqual(restored.position_prompts.find(p => p.position_id === prompt.position_id), prompt)
        }
        assert.equal(await field.inputValue(), originalText)
        result = restored
      } else result = changed
    }
  }
  const panel = page.getByRole('group', { name: '选择编写位置' })
  if (compare) {
    await page.getByText('批量编写', { exact: true }).click()
    const methods = panel.getByLabel('编写方式')
    const read = storyboardRequests(other, controls).send
    const all = []
    for (const modes of [['design', 'design', 'design'], ['smart', 'smart', 'smart'], ['smart', 'design', 'smart']]) {
      const start = performance.now()
      const offset = (await send(controls)).direction_calls?.length ?? 0
      for (const [i, mode] of modes.entries()) await methods.nth(i).selectOption(mode)
      const admissions = []
      const collect = response => {
        if (response.url().endsWith('/direction-tasks') && response.request().method() === 'POST') admissions.push(response)
      }
      page.on('response', collect)
      await send(controls, { pause_worker: true })
      await panel.getByRole('button', { name: '确认批量编写' }).click()
      const count = modes.filter(m => m === 'smart').length
      for (let i = 0; i < 100 && admissions.length < count; i++) await page.waitForTimeout(100)
      page.off('response', collect)
      assert.deepEqual(admissions.map(response => response.status()), Array(count).fill(200))
      if (count) {
        const request = admissions[0].request()
        const duplicate = await page.request.post(request.url(), {
          headers: { 'X-Storyboard-Window': request.headers()['x-storyboard-window'] },
          data: { ...request.postDataJSON(), request_id: crypto.randomUUID() },
        })
        assert.equal(duplicate.status(), 409)
        assert.match(await duplicate.text(), /task_target_busy/)
      }
      await send(controls, { pause_worker: false })
      const drafts = panel.getByLabel('批量编写候选')
      await panel.getByRole('button', { name: '清空本批候选并重新选择', disabled: false }).waitFor({ timeout: 30000 })
      assert.equal(await drafts.count(), 3, await panel.innerText())
      const texts = await drafts.evaluateAll(nodes => nodes.map(n => n.value))
      const calls = ((await send(controls)).direction_calls ?? []).slice(offset)
      console.log(modes, texts, texts.map(t => t.length), calls.length, performance.now() - start)
      const rows = [...result.still_positions, ...result.video_positions]
      const scopes = calls.filter(row => row.at(-1).includes('"storyboard"')).map(row => JSON.parse(row.at(-1)).storyboard.writing)
      assert.deepEqual(scopes.map(s => s.position.position.position_id).sort(),
        rows.filter((_, i) => modes[i] === 'smart').map(row => row.position.position_id).sort())
      for (const scope of scopes) {
        const saved = result.position_prompts.find(p => p.position_id === scope.position.position.position_id)
        assert.equal(scope.references.length, saved?.references?.length ?? 0)
      }
      assert.equal(calls.length, modes.filter(m => m === 'smart').length * 2)
      assert.deepEqual(await read(detail), result)
      all.push(texts)
      await panel.getByRole('button', { name: '清空本批候选并重新选择' }).click()
    }
    const [rule, smart, mixedTexts] = all
    assert.match(rule[0], /姿态特写.*摄影机全程跟拍/s)
    assert.doesNotMatch(rule[0], /敲门|转身/)
    assert.deepEqual(smart, ['桌左青年，柔光', '桌左青年，柔光', '桌左青年，柔光'])
    assert.match(rule[1], /缓推，敲门三声.*第七秒结束第三声.*余量 1 秒/s)
    assert.match(rule[2], /第三声已落，尚未转身.*第三声后转身.*谁在那儿.*不重放第三声/s)
    assert.deepEqual(mixedTexts, [smart[0], rule[1], smart[2]])
  } else if (batch) {
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/direction-tasks')) {
        const body = request.postDataJSON()
        if (body.writing) operations.set(body.request_id, body.storyboard_operation_id)
      }
    })
    await verifyReplay(page, '**/direction-tasks', 'POST', body =>
      body.writing && { ...body, writing: { ...body.writing, text: '替换正文' } })
    await verifyReplay(page, '**/' + plan.id, 'PUT', body =>
      body.write_prompt && { ...body, write_prompt: { ...body.write_prompt, text: '替换正文' } })
    await page.getByText('批量编写', { exact: true }).click({ timeout: 4000 })
    const methods = panel.getByLabel('编写方式')
    assert.equal(await methods.count(), 3)
    for (const [i, mode] of ['smart', 'design', 'smart'].entries()) await methods.nth(i).selectOption(mode)
    if (stale) await send(controls, { report_mode: 'hold-writing' })
    await send(controls, { writing_faults: stale ? [{ codes: ['outside'] }] : [{ codes: ['outside'] }, { text: ' ' }, { extra: [] }] })
    await panel.getByRole('button', { name: '确认批量编写' }).click()
    const waitForCalls = async count => {
      // 领取和查阅前仍有修订保护。等两份授权均已外发，再保存人工修改。
      for (let i = 0; i < 150; i++) {
        if ((await send(controls)).direction_calls?.length === (before.direction_calls?.length ?? 0) + count) return
        await page.waitForTimeout(100)
      }
      assert.fail('未收到预期的文本请求 ' + count)
    }
    if (stale) {
      await waitForCalls(4)
      await page.getByLabel('图片提示词正文').fill('人工例外：保留逆光')
      const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存图片正文')
      assert.ok((await receipt).ok())
      await send(controls, { report_mode: 'normal' })
    }
    await panel.getByText('候选待确认', { exact: true }).nth(1).waitFor({ timeout: 20000 })
    await panel.getByRole('alert').filter({ hasText: /素材代号/ }).waitFor({ timeout: 12000 })
    const calls = (await send(controls)).direction_calls.slice(before.direction_calls?.length ?? 0)
    assert.equal(calls.length, 4)
    const sent = calls.filter(row => row.at(-1).includes('"storyboard"')).map(row => JSON.parse(row.at(-1)).storyboard.writing)
    assert.deepEqual(sent.map(item => item.position.position.position_id).sort(),
      [result.still_positions[0], result.video_positions[1]].map(r => r.position.position_id).sort())
    assert.doesNotMatch(JSON.stringify(calls), /每声之间停一秒/)
    if (stale) {
      const imageRow = methods.first().locator('xpath=../..')
      const save = panel.getByRole('button', { name: '保存本份正文' })
      await imageRow.getByText('依据已变，请重新决定').waitFor({ timeout: 3000 })
      for (const label of ['发起依据', '青年背影', '当前正文', '人工例外：保留逆光']) assert.ok((await imageRow.innerText()).includes(label))
      assert.equal(await imageRow.getByLabel('批量编写候选').inputValue(), '桌左青年，柔光')
      assert.ok(await save.first().isDisabled())
      assert.ok(await save.last().isEnabled())
      const changed = await send(detail)
      const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await save.last().click()
      assert.ok((await receipt).ok())
      await imageRow.getByRole('button', { name: '拒绝本份候选' }).click()
      await imageRow.getByText('已拒绝').waitFor()
      await other.reload()
      await other.getByRole('button', { name: plan.name, exact: true }).click()
      assert.equal(await other.getByLabel('图片提示词正文').inputValue(), '人工例外：保留逆光')
      const finished = await storyboardRequests(other, controls).send(detail)
      assert.equal(finished.revision, result.revision + 2)
      for (const prompt of changed.position_prompts) {
        const actual = finished.position_prompts.find(p => p.position_id === prompt.position_id)
        if (prompt.basis.position.start_seconds === 0) assert.match(actual.text, /每声之间停一秒/)
        else assert.deepEqual(actual, prompt)
      }
      result = finished
      // 分别修改一项输入，保持原稿不变。只读回执不得恢复已撤下的引用。
      const checkChange = async (count, index, change, button, expected) => {
        await panel.getByRole('button', { name: '清空本批候选并重新选择' }).click()
        await methods.nth(index).selectOption('smart')
        await send(controls, { report_mode: 'hold-writing' })
        await panel.getByRole('button', { name: '确认批量编写' }).click()
        await waitForCalls(count)
        await change()
        const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click(button)
        const saved = await put
        assert.ok(saved.ok(), await saved.text())
        result = (await saved.json()).data
        await send(controls, { report_mode: 'normal' })
        await panel.getByText('依据已变，请重新决定').waitFor({ timeout: 12000 })
        assert.match(await panel.innerText(), expected)
        assert.ok(await save.isDisabled())
        await panel.getByRole('button', { name: '拒绝本份候选' }).click()
        if (await page.getByRole('button', { name: '查看设计进度' }).count()) await click('查看设计进度')
        await click('刷新设计进度')
        assert.deepEqual(await storyboardRequests(other, controls).send(detail), result)
      }
      await checkChange(6, 0, () => page.getByRole('group', { name: /独立图片 · 按设计编写/ })
        .getByRole('checkbox', { name: /翻窗背影/ }).uncheck(), '保存图片正文', /翻窗背影/)
      assert.deepEqual(result.position_prompts.find(p => p.purpose === 'image').references ?? [], [])
      await checkChange(8, 0, async () => {
        await click('编辑摄影方向')
        await page.getByLabel('摄影场次').selectOption('mill')
        await page.getByLabel('本场摄影方向').fill('从侧面跟拍')
      }, '采用摄影方向', /摄影机全程跟拍.*从侧面跟拍/s)
      await checkChange(10, 2, async () => {
        await click('直配视频')
        await page.getByLabel('生成秒数').last().fill('8')
      }, '保存视频安排', /5s.*8s/s)
      assert.equal(result.video_positions[1].seconds, 8)
      assert.deepEqual(result.position_prompts.find(p => p.purpose === 'image').references ?? [], [])
      assert.equal(result.position_prompts.find(p => p.purpose === 'image').text, '人工例外：保留逆光')
    }
  }
  if (batch && !stale && !compare) {
    assert.deepEqual(await send(detail), result)
    await panel.getByRole('button', { name: '保存本份正文' }).first().waitFor({ timeout: 3000 })
    const adopt = panel.getByRole('button', { name: '保存本份正文' })
    const saveBatch = async () => {
      const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await adopt.first().click({ timeout: 4000 })
      assert.ok((await saved).ok())
      return storyboardRequests(other, controls).send(detail)
    }
    const partial = await saveBatch()
    const imageId = result.still_positions[0].position.position_id
    for (const prompt of result.position_prompts ?? []) {
      assert.deepEqual(partial.position_prompts.find(p => p.position_id === prompt.position_id),
        prompt.position_id === imageId ? { ...prompt, text: '桌左青年，柔光' } : prompt)
    }
    if (!migration) {
      await other.reload()
      await other.getByRole('button', { name: plan.name, exact: true }).click()
      const kept = await progress(other)
      assert.match(kept, /未安排正式对白/)
      assert.match(kept, /7–12 秒.*已有正文/)
      assert.equal(kept.match(/已有正文/g)?.length, 3)
      assert.equal(await other.getByLabel('图片提示词正文').inputValue(), '桌左青年，柔光')
      assert.deepEqual(await storyboardRequests(other, controls).send(detail), partial)
      assert.equal((await send(controls)).direction_calls.length, (before.direction_calls?.length ?? 0) + 4)
    }
    const retry = panel.getByRole('button', { name: '仅重试此位置' })
    for (const issue of [/正文不能为空/, /核对说明和代号列表/]) {
      await retry.click({ timeout: 4000 })
      await panel.getByRole('alert').filter({ hasText: issue }).waitFor({ timeout: 15000 })
    }
    await retry.click()
    await panel.getByText('候选待确认', { exact: true }).nth(1).waitFor({ timeout: 15000 })
    assert.equal(operations.size, 5)
    assert.ok([...operations.values()].every(Boolean))
    assert.equal(new Set(operations.values()).size, 1)
    await panel.getByText('本批文本请求 · 8', { exact: true }).waitFor({ timeout: 3000 })
    assert.deepEqual(await send(detail), partial)
    await saveBatch()
    const finished = await saveBatch()
    assert.equal(finished.revision, result.revision + 3)
    for (const key of ['video_positions', 'still_positions', 'shots']) assert.deepEqual(finished[key], result[key])
    assert.deepEqual(finished.position_prompts.find(p => p.position_id === imageId), partial.position_prompts.find(p => p.position_id === imageId))
    await other.reload()
    await other.getByRole('button', { name: plan.name, exact: true }).click()
    assert.equal(await other.getByLabel('图片提示词正文').inputValue(), '桌左青年，柔光')
    result = finished
    const attempts = (await send(controls)).direction_calls.slice(-6)
    assert.deepEqual(attempts.filter(row => row.at(-1).includes('"storyboard"')).map(row =>
      JSON.parse(row.at(-1)).storyboard.writing.position.start_seconds), [7, 7, 7])
    if (migration) {
      const savePosition = async button => {
        const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await button.click()
        const response = await saved
        assert.ok(response.ok(), await response.text())
        return storyboardRequests(other, controls).send(detail)
      }
      const manual = page.getByLabel('视频提示词正文').first()
      await manual.fill((await manual.inputValue()) + '，手写保持三声')
      await savePosition(page.getByRole('button', { name: '保存视频正文' }).first())
      await page.getByLabel('替代末段').selectOption('0')
      await click('新增备选拍法')
      const source = await savePosition(page.getByRole('button', { name: '保存备选拍法' }))
      assert.equal(source.alternatives.length, 1)
      const usage = async () => (await send(studio + '/files/' + image)).plan_locations
      const originalUsage = await usage()
      await send(controls, { pause_worker: true })
      const first = page.getByLabel('视频提示词正文').first().locator('xpath=ancestor::div[1]')
      await first.getByText('智能编写', { exact: true }).click({ timeout: 4000 })
      await first.getByLabel('本次编写建议').fill('等候核对')
      const admission = page.waitForResponse(r => r.url().endsWith('/direction-tasks') && r.request().method() === 'POST')
      await first.getByRole('button', { name: '授权智能编写' }).click()
      const taskId = (await (await admission).json()).data.task_id
      const taskPath = api + '/api/v1/film/tasks/' + taskId + '/result'
      const task = await send(taskPath)
      assert.equal(task.status, 'queued')
      assert.equal(task.metadata.target, source.shots[0].id)
      if (sync) {
        const revised = await send(path, { structured_script: { ...script, scenes: [...scenes,
          { id: 'night', items: [{ id: 'late', kind: 'action', text: '夜幕降临。' }] }] } }, 'PATCH')
        await page.reload()
        await click(plan.name)
        assert.deepEqual(await send(detail), source)
        await page.getByText('核对剧本差异', { exact: true }).click()
        const opening = page.waitForRequest(r => r.url().endsWith('/sync'))
        await click('预览同步')
        const dialog = page.getByRole('dialog', { name: '同步正式剧本' })
        const preview = await dialog.innerText({ timeout: 5000 })
        assert.ok(preview.includes(taskId.slice(0, 8)), preview)
        assert.ok(preview.includes('手写保持三声') && preview.includes('视频制作位置') && preview.includes('智能编写 · 第 1 镜'), preview)
        const request = (await opening).postDataJSON()
        const outdated = { ...request, confirm: true, revision: source.revision - 1 }
        assert.equal((await page.request.post(detail + '/sync', { data: outdated })).status(), 409)
        await click('取消同步')
        assert.deepEqual(await usage(), originalUsage)
        assert.deepEqual(await send(detail), source)
        await click('预览同步')
        const commit = page.waitForResponse(r => r.url().endsWith('/sync') && r.request().postDataJSON().confirm)
        await click('确认整套同步')
        assert.ok((await commit).ok())
        const updated = await storyboardRequests(other, controls).send(detail)
        assert.equal(updated.basis_version, revised.basis_version)
        assert.deepEqual(updated.structured_script, revised.structured_script)
        for (const key of ['shots', 'still_positions', 'video_positions', 'alternatives', 'position_prompts'])
          assert.deepEqual(updated[key], source[key])
        assert.deepEqual(await usage(), originalUsage)
        assert.deepEqual((await send(taskPath)).metadata, task.metadata)
        await dialog.waitFor({ state: 'hidden' })
        const line = { ...scenes[0].items[0], text: '表先留在这里。',
          participation: { player1: { roles: ['speaker'] }, player0: { roles: ['listener'] } } }
        const merged = { ...scenes[0], items: [line, revised.structured_script.scenes[1].items[0]] }
        const latest = await send(path, { structured_script: { ...script, scenes: [merged] } }, 'PATCH')
        await page.reload()
        await click(plan.name)
        await page.getByText('核对剧本差异', { exact: true }).click()
        await click('预览同步')
        const changed = await dialog.innerText({ timeout: 5000 })
        for (const text of ['表先留在这里。', '林渡（player1）', '原镜已移除', image, '手写保持三声'])
          assert.ok(changed.includes(text), text)
        assert.deepEqual(await usage(), originalUsage)
        await click('确认整套同步')
        await dialog.waitFor({ state: 'hidden' })
        const final = await storyboardRequests(other, controls).send(detail)
        assert.equal(final.basis_version, latest.basis_version)
        assert.deepEqual(final.shots, [])
        assert.deepEqual(await usage(), [])
        assert.ok(final.sync_reviews.some(row => row.includes('手写保持三声')))
        assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
        const after = await send(controls)
        assert.equal(after.direction_calls.length, (before.direction_calls?.length ?? 0) + 10)
        assert.deepEqual(after.media_calls, before.media_calls)
        console.log(id, source.id, updated.revision, originalUsage.length, 'script sync')
        return
      }
      await click('拆镜')
      await page.getByLabel('切点说明').fill('第三声落下')
      await page.getByLabel('切点秒数').fill('7')
      await page.getByText('制作成果对应', { exact: true }).waitFor({ timeout: 3000 })
      await page.getByLabel('制作成果对应').getByText(taskId, { exact: false }).waitFor({ timeout: 3000 })
      assert.equal(await page.getByLabel('片段动作', { exact: true }).count(), 1)
      await page.getByLabel('交接物品').fill('另一件道具')
      const rejected = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('确认拆镜')
      assert.equal((await rejected).status(), 422)
      assert.deepEqual(await send(detail), source)
      assert.deepEqual(await usage(), originalUsage)
      await click('取消拆镜')
      assert.deepEqual(await send(detail), source)
      assert.deepEqual(await usage(), originalUsage)
      await click('拆镜')
      await page.getByLabel('切点说明').fill('第三声落下')
      await page.getByLabel('切点秒数').fill('7')
      const change = async name => {
        const saved = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click(name)
        const response = await saved
        assert.ok(response.ok(), await response.text())
        return storyboardRequests(other, controls).send(detail)
      }
      const split = await change('确认拆镜')
      assert.deepEqual(split.video_positions.map(v => [v.shot_id, v.start_seconds, v.end_seconds]), [
        [split.shots[0].id, 0, 7], [split.shots[1].id, 0, 5]])
      assert.deepEqual(split.production_history.position_prompts, source.position_prompts)
      assert.equal(split.alternatives[0].positions[0].shot_id, split.shots[0].id)
      assert.ok(split.position_prompts.some(p => p.text.includes('手写保持三声')))
      assert.ok((await usage()).every(row => row.shot_id !== source.shots[0].id))
      assert.equal(split.shots[1].staging.players[0].spans, undefined)
      const texts = source.position_prompts.filter(p => p.purpose === 'segment')
      assert.equal(texts.length, 2)
      for (const row of texts) assert.deepEqual(split.position_prompts.find(p => p.position_id === row.position_id).text, row.text)
      await click('与下一镜合并')
      await page.getByLabel('制作成果对应').waitFor()
      await click('取消合镜')
      assert.deepEqual(await send(detail), split)
      await click('与下一镜合并')
      const joined = await change('确认合镜')
      assert.deepEqual(joined.video_positions, source.video_positions.map(v => ({
        ...v, approach_id: joined.shots[0].id, shot_id: joined.shots[0].id,
      })))
      assert.deepEqual(joined.shots[0].staging, source.shots[0].staging)
      assert.equal(joined.shots[0].duration, 12)
      assert.equal(joined.alternatives[0].positions[0].shot_id, joined.shots[0].id)
      assert.ok(joined.position_prompts.some(p => p.text.includes('手写保持三声')))
      assert.deepEqual((await send(taskPath)).metadata, task.metadata)
      assert.equal((await send(taskPath)).status, 'queued')
      await click('拆镜')
      await page.getByLabel('切点说明').fill('跨段')
      const cross = await change('确认拆镜')
      assert.deepEqual(cross.video_positions, [])
      assert.equal(cross.position_prompts, undefined)
      assert.deepEqual(cross.production_history.position_prompts.filter(p => p.shot_id === joined.shots[0].id), joined.position_prompts)
      result = cross
    }
  } else if (writing && !stale && !compare) {
    const imagePrompt = page.getByLabel('图片提示词正文').locator('xpath=ancestor::fieldset[1]')
    await imagePrompt.getByText('智能编写', { exact: true }).click({ timeout: 4000 })
    await imagePrompt.getByLabel('本次编写建议').fill('突出青年')
    await imagePrompt.getByRole('button', { name: '授权智能编写' }).click()
    const draft = page.getByLabel('智能编写候选')
    await draft.waitFor({ timeout: 15000 })
    assert.equal(await draft.inputValue(), '桌左青年，柔光')
    assert.deepEqual(await send(detail), result)
    const actual = await send(controls)
    assert.equal(actual.direction_calls.length, (before.direction_calls?.length ?? 0) + 2)
    const evidence = JSON.parse(actual.direction_calls.at(-1).at(-1))
    assert.equal(evidence.suggestion, '突出青年')
    const original = result.position_prompts.find(p => p.position_id === evidence.storyboard.writing.position.position.position_id)
    assert.equal(evidence.storyboard.writing.text, original.text)
    const comparison = page.getByRole('group', { name: '正文全文核对' })
    await comparison.waitFor({ timeout: 3000 })
    const comparisonText = await comparison.innerText()
    for (const label of ['智能编写', '适用设计', '当前选择', original.text, original.position_id]) assert.ok(comparisonText.includes(label), comparisonText)
    await click('保留原稿')
    assert.equal(await page.getByRole('button', { name: '采用编写候选' }).count(), 0)
    assert.deepEqual(await send(detail), result)
    await click('重新核对候选')
    await draft.fill('桌左青年，侧光')
    const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用编写候选')
    assert.ok((await receipt).ok())
    const changed = await send(detail)
    assert.deepEqual(changed.position_prompts.at(-1), { ...original, text: '桌左青年，侧光' })
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    assert.deepEqual((await send(controls)).media_calls, before.media_calls)
    const second = page.getByLabel('视频提示词正文').nth(1).locator('xpath=ancestor::div[1]')
    await second.getByText('智能编写', { exact: true }).click({ timeout: 4000 })
    await second.getByLabel('本次编写建议').fill('突出转身')
    await second.getByRole('button', { name: '授权智能编写' }).click()
    await draft.nth(1).waitFor({ timeout: 15000 })
    await draft.first().locator('xpath=ancestor::fieldset[1]').getByRole('alert').filter({ hasText: /请核对覆盖和先后顺序/ }).first().waitFor({ timeout: 3000 })
    const final = await send(controls)
    const videoScope = JSON.parse(final.direction_calls.at(-1).at(-1))
    assert.equal(videoScope.suggestion, '突出转身')
    assert.equal(videoScope.storyboard.writing.position.start_seconds, 7)
    assert.ok(JSON.stringify(videoScope).includes('谁在那儿'))
    assert.doesNotMatch(JSON.stringify(videoScope), /每声之间停一秒|翻窗背影|突出青年/)
    assert.deepEqual(await send(detail), changed)
    if (review) {
      await imagePrompt.getByText('独立审查正文', { exact: true }).click({ timeout: 3000 })
      await imagePrompt.getByRole('button', { name: '授权审查单份' }).click()
      await page.getByText(/背影来源与正面特写不符/).waitFor({ timeout: 15000 })
      assert.ok((await page.getByText(/背影来源与正面特写不符/).innerText()).includes(original.references[0].file_id))
      const one = await send(controls)
      const single = JSON.parse(one.direction_calls.at(-1).at(-1)).storyboard.prompt_review
      assert.deepEqual(single.map(item => item.text), ['桌左青年，侧光'])
      if (layouts) {
        await click('手写一镜')
        await page.getByLabel('镜头剧本位置').selectOption('dawn')
        for (const [label, value] of Object.entries({ 创作意图: '留白', 画面: '门外空景', 拍法: '固定', 预计秒数: '3' })) {
          await page.getByLabel(label, { exact: true }).fill(value)
        }
        const written = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('保存镜头')
        assert.ok((await written).ok())
        await click('返回画布列表')
        await page.getByRole('button', { name: plan.name, exact: true }).waitFor()
        const { checkLayouts } = await import('./planLayouts.mjs')
        await checkLayouts({ device, send, list, plan, detail, output, narrow })
        assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
        assert.deepEqual((await send(controls)).media_calls, before.media_calls)
        return
      }
      const field = page.getByLabel('视频提示词正文').first()
      const injected = '敲两声就转身，第八秒再敲一声，已在走廊，声音中断'
      await field.fill(injected)
      const panel = field.locator('xpath=ancestor::div[1]')
      await panel.getByText('独立审查正文', { exact: true }).click({ timeout: 3000 })
      await panel.getByRole('button', { name: /授权审查连续/ }).click()
      for (const issue of ['漏击', '提前转身', '越界', '跨段重复', '承接跳变', '声音断裂']) {
        await page.getByText(issue, { exact: true }).waitFor({ timeout: 15000 })
      }
      const calls = (await send(controls)).direction_calls
      const batch = JSON.parse(calls.at(-1).at(-1)).storyboard.prompt_review
      assert.deepEqual(batch.map(item => item.text), [injected, changed.position_prompts.find(p => p.basis.position.start_seconds === 7).text])
      assert.ok(batch.every(item => item.capability && item.neighbors.length === 1))
      assert.doesNotMatch(JSON.stringify(calls.at(-1)), /突出青年|突出转身|桌左青年/)
      assert.deepEqual(await send(detail), changed)
      assert.equal(await field.inputValue(), injected)
      await page.getByRole('button', { name: '取消编辑' }).first().click()
      if (correction) {
        await page.getByRole('button', { name: '授权修正一次' }).first().click({ timeout: 3000 })
        const receipt = page.getByText(/发现 6 · 解决 1 · 仍存 5 · 新增 0/)
        await receipt.waitFor({ timeout: 15000 })
        const candidate = receipt.locator('xpath=ancestor::fieldset[1]')
        assert.ok((await candidate.innerText()).includes('敲三声'))
        assert.deepEqual(await send(detail), changed)
        await candidate.getByRole('button', { name: '保留原稿' }).click()
        assert.deepEqual(await send(detail), changed)
      }
    }
    const firstVideo = page.getByLabel('视频提示词正文').first().locator('xpath=ancestor::div[1]')
    await firstVideo.getByRole('button', { name: '按设计重新编写' }).click({ timeout: 3000 })
    const rule = await page.getByLabel('视频提示词正文').first().inputValue()
    assert.doesNotMatch(rule, /柔光/)
    const manual = '细看青年侧脸'
    await page.getByLabel('图片提示词正文').fill(manual)
    const secondText = '向走廊转身'
    const active = page.getByRole('button', { name: '采用编写候选' }).locator('xpath=ancestor::fieldset[1]')
    await active.getByLabel('智能编写候选').fill(secondText)
    await active.getByRole('button', { name: '定位制作位置' }).click({ timeout: 4000 })
    assert.ok(await page.getByLabel('视频提示词正文').nth(1).evaluate(input => input === document.activeElement))
    await click('返回定位处')
    assert.equal(await active.getByLabel('智能编写候选').inputValue(), secondText)
    assert.equal(await page.getByLabel('图片提示词正文').inputValue(), manual)
    const pick = scope => scope.getByRole('checkbox', { name: '选择整份采用' }).check({ timeout: 3000 })
    for (const [scope, reason, text] of [[firstVideo, '按设计重新编写', rule], [imagePrompt, '手动编辑', manual]]) {
      const updated = await scope.getByRole('group', { name: '正文全文核对' }).innerText()
      assert.ok(updated.includes(reason) && updated.includes(text), updated)
    }
    await pick(firstVideo)
    await pick(imagePrompt)
    await pick(active)
    assert.deepEqual(await send(detail), changed)
    await click('确认采用所选 3 份')
    await page.getByText('已采用 3 份', { exact: true }).waitFor({ timeout: 5000 })
    const reread = await storyboardRequests(other, controls).send(detail)
    assert.equal(reread.revision, changed.revision + 3)
    for (const prompt of changed.position_prompts) {
      const text = prompt.position_id === original.position_id ? manual :
        prompt.basis.position.start_seconds === 0 ? rule : secondText
      assert.deepEqual(reread.position_prompts.find(row => row.position_id === prompt.position_id), { ...prompt, text })
    }
    if (night) {
      await page.getByLabel('拟交付第 1 场', { exact: true }).check()
      const preview = page.getByRole('region', { name: '交付准备预览' })
      assert.match(await preview.innerText(), /已规划.*已有正文/s)
      await click('取消拟交付')
      assert.deepEqual(await send(detail), reread)
      assert.equal(reread.shots[0].intent, fields.创作意图)
    }
    console.log(id, plan.id, original.position_id, changed.revision, reread.revision, '智能编写与混合采用')
  }
  if (follow) {
    await click('核对原件')
    const preview = page.getByRole('img', { name: '承接原件' })
    await preview.waitFor({ timeout: 5000 })
    await preview.evaluate(image => image.decode())
    const file = result.still_positions[2].file_id
    assert.ok((await preview.getAttribute('src')).includes(file))
    await click('删除镜头')
    if (exiting) {
      const loss = page.getByRole('region', { name: '受影响的未交付成果' })
      assert.match(await loss.innerText({ timeout: 3000 }), /第七秒第三声落下/)
      assert.ok((await loss.innerText()).includes(file))
      await page.getByRole('button', { name: '取消', exact: true }).click()
      assert.deepEqual(await send(detail), result)
      await click('删除镜头')
      await loss.waitFor()
    }
    const removed = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('确认删除镜头')
    assert.ok((await removed).ok())
    assert.deepEqual((await send(detail)).shots, [])
    assert.deepEqual((await send(studio + '/files/' + file)).plan_locations, [])
    assert.deepEqual((await send(detail + '/discard-preview')).plan.references, [])
  }
  if (resume) {
    const field = page.getByLabel('视频提示词正文').first()
    const save = page.getByRole('button', { name: '保存视频正文' }).first()
    await field.fill('未提交正文')
    await page.route('**/' + plan.id, route => route.abort('internetdisconnected'), { times: 1 })
    await save.click()
    await page.getByRole('alert').filter({ hasText: /网络|请求|Failed to fetch|连接|Network/ }).first().waitFor({ timeout: 4000 })
    assert.equal(await field.inputValue(), '未提交正文')
    assert.equal(await page.getByText('方案已保存', { exact: true }).count(), 0)
    assert.deepEqual(await send(detail), result)
    await page.evaluate(() => {
      const write = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage) {
          Storage.prototype.setItem = write
          throw new DOMException('full', 'QuotaExceededError')
        }
        write.call(this, key, value)
      }
    })
    await field.fill('空间不足时输入')
    await page.getByText(/视频正文暂存失败/).waitFor({ timeout: 4000 })
    assert.equal(await field.inputValue(), '空间不足时输入')
    await click('取消编辑')
    const isSave = r => r.url().endsWith(plan.id) && r.request().method() === 'PUT'
    for (const shot of [false, true]) {
      const label = shot ? '保存镜头' : '保存视频正文'
      const editor = shot ? intent : field
      const button = name => other.getByRole('button', { name, exact: true })
      if (shot) await click('编辑镜头')
      await editor.fill('第一次正式提交')
      const [late] = await Promise.all([
        page.waitForResponse(isSave),
        continueEditing(page.getByRole('button', { name: label, exact: true }).first(), editor, '原窗口续编', async () => {
          await other.goto(list)
          await button(plan.name).click()
          assert.equal(await other.getByText('原窗口续编').count(), 0)
          await button('接管方案').click({ timeout: 5000 })
          if (shot) await button('编辑镜头').click()
          const second = shot ? other.getByLabel('创作意图', { exact: true }) : other.getByLabel('视频提示词正文').first()
          assert.equal(await second.inputValue(), '第一次正式提交')
          await second.fill('接管后正式提交')
          const [response] = await Promise.all([other.waitForResponse(isSave), button(label).first().click()])
          assert.ok(response.ok(), await response.text())
          result = (await response.json()).data
          assert.deepEqual(await send(detail), result)
          await button('返回画布列表').click()
          await button(plan.name).waitFor()
        }),
      ])
      assert.equal((await late.json()).data.revision + 1, result.revision)
      assert.equal(await editor.inputValue(), '原窗口续编')
      assert.deepEqual(await send(detail), result)
      await click('返回画布列表')
      if (shot) await click('放弃修改')
      await click(plan.name)
      if (shot) assert.equal(result.shots[0].intent, '接管后正式提交')
      else assert.equal(await editor.inputValue(), '接管后正式提交')
      await click(shot ? '恢复镜头输入' : '恢复视频正文输入')
      assert.equal(await editor.inputValue(), '原窗口续编')
      if (shot) await page.getByRole('group', { name: '编辑镜头' }).getByRole('button', { name: '取消', exact: true }).click()
      else {
        await click('取消编辑')
        assert.equal(await editor.inputValue(), '接管后正式提交')
      }
      assert.deepEqual(await send(detail), result)
    }
  }
  // 公开接口也允许只建文字方案，不能把本机预填的项目要求写回空要求。
  await click('返回画布列表')
  const empty = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const created = await send(empty, { edit_token, name: '无要求', revision: 0, basis_version: result.basis_version }, 'PUT')
  assert.equal(created.requirements, null)
  await send(empty + '/editor', { edit_token, action: 'release' })
  await page.reload()
  await click('无要求')
  await click('手写一镜')
  await page.getByLabel('镜头剧本位置').selectOption('dawn')
  for (const [label, value] of Object.entries(fields)) {
    if (label !== '画面') await page.getByLabel(label, { exact: true }).fill(value)
  }
  const audio = page.waitForResponse(r => r.url().endsWith(created.id) && r.request().method() === 'PUT')
  await click('保存镜头')
  const response = await audio
  assert.ok(response.ok(), await response.text())
  const reread = await send(empty)
  assert.equal(reread.shots[0].picture, '')
  assert.equal(reread.shots[0].sound, fields.声音)
  assert.equal(reread.requirements, null)
  await page.getByRole('button', { name: '手写一镜' }).waitFor()
  const region = page.getByRole('region', { name: '文字分镜' })
  const rows = region.getByRole('article')
  const action = (row, name) => rows.nth(row).getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const write = async callback => {
    const [receipt] = await Promise.all([page.waitForResponse(r => r.url().endsWith(created.id) && r.request().method() === 'PUT'), callback()])
    assert.ok(receipt.ok(), await receipt.text())
    assert.deepEqual((await receipt.json()).data, await send(empty))
  }
  await action(0, '在此前插入')
  await page.getByLabel('镜头剧本位置').selectOption('dawn')
  for (const [label, value] of Object.entries({ ...fields, 原稿镜号: 'A-7', 时限秒数: '4' })) {
    await page.getByLabel(label, { exact: true }).fill(value)
  }
  await write(() => click('保存镜头'))
  const inserted = (await send(empty)).shots[0]
  assert.equal(inserted.original_number, 'A-7')
  await write(() => action(0, '下移'))
  await write(() => action(1, '上移'))
  await action(0, '编辑镜头')
  await page.getByLabel('预计秒数').fill('6')
  await page.getByLabel('创作意图', { exact: true }).fill('留白')
  await write(() => click('保存镜头'))
  await rows.first().getByText('超出时限').waitFor()
  await action(1, '删除镜头')
  await region.getByText('此后 0 镜将重新编号').waitFor()
  await region.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await send(empty)).shots.length, 2)
  await write(() => action(0, '下移'))
  await action(0, '删除镜头')
  await region.getByText('此后 1 镜将重新编号').waitFor()
  await write(() => click('确认删除镜头'))
  await click('返回画布列表')
  await click('无要求')
  await rows.first().getByText('超出时限').waitFor()
  assert.match(await rows.first().innerText(), /第 1 镜.*6.*秒/)
  assert.deepEqual((await send(empty)).shots, [{ ...inserted, duration: 6, intent: '留白' }])
  await action(0, '编辑镜头')
  await page.getByLabel('时限秒数', { exact: true }).fill('7')
  await write(() => click('保存镜头'))
  await region.getByText('超出时限').waitFor({ state: 'hidden' })
  assert.deepEqual((await send(empty)).shots, [{ ...inserted, duration: 6, intent: '留白', limit_seconds: 7 }])
  if (exiting) {
    const independent = await send(empty)
    await click('返回画布列表')
    await click('放弃方案 ' + plan.name)
    await click('确认放弃方案')
    await page.getByRole('button', { name: '放弃方案 ' + plan.name }).waitFor({ state: 'hidden' })
    assert.equal((await page.request.get(detail)).status(), 404)
    assert.deepEqual(await send(empty), independent)
    assert.deepEqual(await send(trialUrl), originalTrial)
  }
  console.log(created.id, inserted.id, 'renumber, edit, delete, reread, adjust limit')
  assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
  if (!handoff && !writing) assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  const after = await send(controls)
  if (night) assert.deepEqual(after.video_posts, [])
  if (handoff || writing) assert.equal(after.direction_calls.length, (before.direction_calls?.length ?? 0) + (batch ? 10 : correction ? 11 : review ? 8 : writing ? 4 : 2))
  else assert.deepEqual(after.direction_calls, before.direction_calls)
  for (const key of ['analysis_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, plan.id, result.shots[0].id, result.revision, batch ? 'batch writing' : writing ? 'writing' : handoff ? 'handoff' : 'manual save and two reads, no extra calls')
}
