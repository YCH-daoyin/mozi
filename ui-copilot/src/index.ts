/**
 * ui-copilot: the HTTP surface behind one AI-guided policy change.
 *
 * What this plugin does, in the order a user meets it:
 *
 *   - `GET /copilot/welcome` — the first screen, as facts
 *   - `POST /copilot/intent`, `POST /copilot/plan`, `POST /copilot/plan/choose` —
 *     one utterance in, one reviewable card out (read-only)
 *   - `POST /copilot/apply` — the card's change, written to `rbac.yaml`
 *   - `POST /copilot/budget/apply` — the tenant budget total
 *
 * Every route is authenticated with the host's own
 * `ctx.connection.authorizeIndex`; the two writers additionally pass
 * `authorizeWriter`, which asks `rbac-guard` for the caller's role. A policy
 * write is validated against the file's current state, backed up, written
 * atomically, and only reported as applied once the reload has been observed and
 * the active policy answers like the file does — see `apply.ts`.
 *
 * @module dsh-plugin-ui-copilot
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { toolDefs } from './tool-compat.js'
import { cp, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-client-connection'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import * as persona from './persona.js'
/** 同一模块的别名：`expert/say` 里有个局部变量也叫 `persona`（字符串），会把它盖掉。 */
import * as personaSvc from './persona.js'
import { runRecallFlow } from './recall-flow.js'
import { audit as auditDrama, loadProject as loadDrama, saveRun as saveDramaRun } from './drama-pipeline.js'
import { runShots, pickCandidate, composeEpisode, readLedger, adoptClip, dubShot, readBudget, preflightRun } from './drama-run.js'
import { backendFor } from './drama-backends/pick.js'
import { applyCharmWords, AWAKE_BLOCK, CHARMED_BLOCK, charmWord, charmPhase, readCharm, writeCharm, readSpellbook, looseBlock } from './charm.js'
/** 蹇修那边的东西都要带前缀：`readTrace` 平台已经有一个了（返回带 payload 的），重名。 */
import { pickCue as pickJianxiuCue, compose as composeJianxiu, appendNote, readNotes } from './jianxiu.js'
import { CREW_ROLES, DEFAULT_ENTITIES, dropsMemoryRecall, entityById, entityRoster, expertEntity, hasOwnDay, heartbeatEntities } from './entities.js'
import { ResumeLedger } from './metrics.js'
import { CompanionBook, DEFAULT_RHYTHM, beat, wakeNotice } from './companion.js'
import {
  advance,
  answerPeer,
  appendJournal,
  appendTrace,
  gateFor,
  localDay,
  moveStage,
  settleFriction,
  probeVerdict,
  OWNER,
  promisePrompt,
  overdueOf,
  readJournal,
  readLife,
  readPromises,
  readTrace,
  relationOf,
  recentJournal,
  applyFeel,
  driftAlerts,
  driftOf,
  impressionOf,
  noteImpression,
  noteRegard,
  noteTalk,
  autoStageOf,
  OWNER_HANDLE,
  USER_ID,
  whoOf,
  satisfy,
  serialLife,
  markAimDone,
  withAim,
  withPattern,
  biasAttachment,
  driftPersona,
  dropStaleWaits,
  emotionWords,
  localDay as lifeDay,
  selfStateText,
  urgePrompt,
  recentTalkPrompt,
  masteryPrompt,
  desireSentence,
  DESIRES,
  swallowOf,
  takeGave,
  clashOf,
  conflictOf,
  settleEmotion,
  stateStoreFile,
  addUnpaid,
  sleepVerdict,
  wakeByCall,
  clockLineOf,
  takeDid,
  takeEnt,
  withRelation,
  writeLife,
  writePromises,
  sleepOnRest,
  allowedWhenFallen,
  type DesireKey,
} from './companion-life.js'
import { hourOf } from './companion-clock.js'
import { coordPrompt, harvestCoord, mergeCoord, readCoord, writeCoord } from './companion-coord.js'
import { judgeMany, appendLeads } from './prospect.js'
import { renderProspectHtml, renderResults } from './prospect-page.js'
import { snapshot, snapshotBytes, search as xhsSearch, saveCookies, closeBrowser, readPage, clickText, fillInput, scrollPage, pressKey, searchNotes } from './xhs.js'
import { runCompanionTurn } from './companion-loop.js'
import { blockedBlock, noteBlocked, readBlocked } from './companion-blocked.js'
import { ensureSelfImage, packDirOf } from './companion-selfimage.js'
import { buildSelf, loadSelfData, selfText } from './companion-self.js'
import { CONTEXT_PARTS, missingOf } from './context-map.js'
import { blockIndexText, blockOf } from './context-blocks.js'
import { knownBy } from './companion-known.js'
import { boardPrompt } from './companion-board.js'
import { answerAtPlace } from './companion-ask.js'
import { faceDirOf, lookPrompt, packRoots, readFace } from './companion-face.js'
import { auditPrompt } from './companion-prompt.js'
import { appendWorldEvent, ensureCommonEvent, myDoingsLine, readWorldEvents, regardLine, regardOf, rememberLine } from './companion-world-log.js'
import {
  applyFeelToBody,
  unpaidCost,
  interoception,
  readingOf as bodyReadingOf,
  readBody,
  satisfactionOf,
  tickBody,
  writeBody,
} from './companion-body.js'
import {
  migrateEntityFromFiles,
  openPrediction,
  insertPrediction,
  settlePrediction,
  stateDb,
} from './companion-store.js'
import {
  compete,
  decaySlots,
  readMind,
  salienceOf,
  writeMind,
} from './companion-mind.js'
import { existsSync, readdirSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import {
  attentionOf,
  capacityOf,
  stateSheetOf,
  pressuresOf,
} from './companion-pressure.js'
import {
  clothingFromUtterance,
  ownPoseFromReply,
  SimulatedPort,
  poseFromUtterance,
  snapshotOf,
  stimuliFromUtterance,
  type EmbodimentPort,
} from './companion-embodiment.js'
import { registerCompanionTools, type CompanionTools } from './companion-tools.js'
import { inboxPrompt, isDelivered, queueReceipt, readInbox, writeInbox } from './companion-inbox.js'
import { edgesOf, edgeLine, noteEdge, otherEnd, readEdges } from './companion-edges.js'
import { bareName, readWorld, seedThings, worldPrompt, writeWorld } from './companion-world.js'
import { readRoom, roomPrompt, sayInRoom } from './companion-room.js'
import { applyActToHome, homePrompt, isSpoiled, readHome, seedHome, writeHome } from './companion-home.js'
import { changeAtShop, pay, pursePrompt, readPurse, seedPurse, writePurse } from './companion-money.js'
import { applyBodyEffect, doAction } from './companion-do.js'
import { ambientOf, coldOf, commonDayOf, commonPrompt, skyOf, skyPrompt, warmthOf } from './companion-season.js'
import { etchOf } from './companion-etch.js'
import { lightLine, windowLight } from './companion-light.js'
import { PRESENCE_GRACE_MS, knownLine, openAt, HOME_OWNER, OWNER_HOME } from './companion-place.js'
import { decodeImage, receivePhoto } from './companion-photo.js'
import { settleEconomy } from './companion-ledger.js'
import { noticedLine, noticedOf } from './companion-notice.js'
import { bodyAttentionOf, feltPrompt, sampleBodyOf } from './companion-felt.js'
import { objectsLine } from './companion-objects.js'
import { HOMEOSTASIS } from './companion-body-model.js'
import { auditOf } from './companion-sanity.js'
import { vectorOf } from './companion-body-log.js'
import { ACTIONS, actionNamed, actionOf, intentionsOf, intentPrompt, lackErrand } from './companion-actions.js'
import { giftPrompt, giftTo, readGifts } from './companion-gift.js'
import { neighboursOf, neighboursPrompt } from './companion-neighbours.js'
import { GOODS } from './companion-goods.js'
import { advanceStep, closeTask, dueOfAim, dueTasks, newTask, nextId, openTasks, readTasks, taskPrompt, writeTasks } from './companion-task.js'
import type { Task } from './companion-task.js'
import { EMPTY_PROGRESS, visible } from './companion-unlock.js'
import { DEEPSEEK_PCM_RATE, companionVoiceOf, speakDeepSeek, speakText, voiceEngineOf, voiceIdFor } from './companion-tts.js'
import { meterOf } from './companion-voice.js'
import { aboutPrompt, readAbout, writeAbout } from './companion-about.js'
import { PLAIN_TRAITS, traitsPrompt } from './companion-traits.js'
import { willChoicesOf, willRoll } from './companion-will.js'
import { lureOf } from './companion-lure.js'
import { homeChangesOf, worldTriggerOf } from './companion-worldtick.js'
import { callerOf, knockingText } from './companion-call.js'
import { restockIfStale, seedShopsIfEmpty, settleDay, shopLine, walkInSold, writeShops } from './companion-vendor.js'
import { readSkills, skillsPrompt as learnedSkillsPrompt } from './companion-skill.js'
import { PHANTOM_BLOCK, PHANTOM_FOR_OFFICER } from './companion-phantom.js'
import {
  PLAIN_APPEARANCE,
  appearancePrompt,
  normalizeAppearance,
  situationOf,
  worldFacts,
  type Appearance,
} from './companion-appearance.js'
import { creedPrompt, readCreed, writeCreed } from './companion-creed.js'
import { bodyCurve } from './companion-store.js'
import { appendLifeEvents, judgePrompt as lifebookJudgePrompt, parseJudge as parseLifebookJudge, rebuildCreed, refOf as lifeEventRef } from './companion-lifebook.js'
import { KNOWS_RULE, commitPage, readTexts, textsPrompt, turnPage } from './companion-texts.js'
import { deliveryPrompt, planSpeech, styleOf } from './companion-delivery.js'
import {
  addressInSpeech,
  checkAddressedToHim,
  parseTo,
  pickProactive,
  probeSystemPrompt,
  proactivePath,
  pushProactive as pushProactiveAt,
  readProactive as readProactiveAt,
  type Queued,
} from './companion-proactive.js'
import { doubtMaterial, reckonText } from './companion-reckon.js'
import {
  askBaiguan,
  ensureBaiguanManual,
  readBaiguanView,
  renderBaiguanHtml,
  writeDaily,
} from './companion-baiguan.js'
import { lingoPrompt, noteUsed, readLingo } from './companion-lingo.js'
import {
  activeGuests, advanceGuests, blankMember, ensureGuests, groupPronoun, guestMember, meetGuests,
  memberLine, memberOf, membersOf, peoplePrompt, readGuests, withGuestPresence,
} from './companion-members.js'
import type { Acquaintance, Guest, Member } from './companion-members.js'
import { debtMaterial, readDebts } from './companion-debt.js'
import { checkRules, readRules, rulePrompt, settleRules, writeRules } from './companion-rule.js'
import {
  beliefAbout,
  beliefHistory,
  entitiesOf,
  noteBelief,
  noteRelationEvent,
  relationHistory,
  graphReady,
  mentionsIn,
  noteUtterance,
  noteWorld,
  worldOf,
  recentWords,
  reconcileChroma,
  semanticRecall,
  configureGraphStores,
} from './companion-graph.js'
import { attachGraphHub } from './graph-hub.js'
import { sweepMemoryDecay } from './memory-decay.js'
import { auditExport } from './audit-export.js'
import {
  clearOwed,
  dueToAnswer,
  markOwed,
  readOwed,
} from './companion-away.js'
import {
  HOME_PLACE,
  findPlace,
  happeningsOf,
  isHome,
  placePrompt,
  presenceLine,
  presenceOf,
  readPlaces,
  readPresence,
  seedPlacesIfEmpty,
  withPresence,
  writePresence,
} from './companion-place.js'
import type { Presence } from './companion-place.js'
import {
  aboutPerson,
  appendReflection,
  materialPrompt,
  parseReflections,
  readReflections,
  rewriteReflections,
  selfNarrative,
  type Material,
  type PeopleAliases,
} from './companion-reflect.js'
import type { Entity } from './entities.js'
import Schema from '@deepseek-ai/schemastery'

import { runIntent } from './engine.js'
import type { EngineResult } from './engine.js'
import { SYSTEM_PROMPT } from './intent.js'
import { applyTenantTotal } from './budget.js'
import type { BudgetDeps, ConfigEditorFace, LimitProvenance, TenantBudgetFace } from './budget.js'
import { annotateLimit, findLimitSource } from './profile-note.js'
import { planFromChoice, planFromIntent } from './plan.js'
import type { DecisionFace, PatchOp, PlanIntent, RbacRulesFace } from './plan.js'
import { applyPatchesToFile, parsePatch } from './apply.js'
import type { ApplyDeps, ApplyOutcome } from './apply.js'
import { emitBudgetWrite, emitPolicyWrite } from './audit.js'
import { deadMarksOf } from './marks.js'
import { dashboardFacts } from './dashboard.js'
import type { ActivityRow } from './dashboard.js'
import { renderDashboardHtml } from './dashboard-page.js'
import { renderDramaHtml } from './drama-page.js'
import { renderWorldHtml } from './world-page.js'
import { renderEpisodeHtml } from './episode-page.js'
import { renderWritingHtml } from './writing-page.js'
import { loadWritingDesk } from './writing-desk.js'
import { takeEvidence } from './writing-officer.js'
import { LISHISHI_ORIGIN } from './episode-script.js'
import type { AuditBusFace } from './audit.js'
import { diffToPatch } from './edit-diff.js'
import type { DiffCode } from './edit-diff.js'
import { createWelcome, servesLanguage } from './onboarding.js'
import type { ActivityEntryFace, BudgetSnapshotFace } from './onboarding.js'
import { authorizeWriter } from './authz.js'
import { canAttach } from '@mozhi/mem-provider'
import { gateWrite } from './write-gate.js'
import { agentNames, applyExpertIdentity, armorOf, assembleExpert, attachPersona, dropLiveHandle, ensureExpert, grantTools, liveHandleOf, peekDenials, recordDenial, setupFor, takeDenials } from './assemble.js'
import { CAPABILITY, limitsPrompt } from './limits.js'
import { SHOPKEEPER_PACK, personaFor } from './packs/shopkeeper.js'
import { COMPANION_EXTRA, HAND_PACKS, LAYERS, composePersona } from './blueprint.js'
import { PLATFORM_SKILLS, loadImportedSkills, registerSkills, skillById, skillsPrompt } from './skills.js'
import { companionPersona } from './companion-persona.js'
import { loadPack, packPersona } from './companion-pack.js'
import { memoryCard } from './memory-format.js'
import { arrange, resolvePolicy } from './mem-profile.js'
import { markOrder, readOrders, registerShopTools } from './shop-tools.js'
import { registerWorkshopTools } from './workshop-tools.js'
import { registerWorkshopDraftTool } from './workshop-draft-tool.js'
import { registerWorkshopWriteTools } from './workshop-write-tool.js'
import { registerWorkshopRecipeTool } from './workshop-recipe-tool.js'
import { registerWorkshopTuneTool } from './workshop-tune-tool.js'
import { registerWorkshopCodeTools } from './workshop-code-tool.js'
import { registerWorkshopObserveTools } from './workshop-observe.js'
import { readWorkshopModeSync, setWorkshopMode } from './workshop-mode.js'
import { readRuntimeModelSync, setRuntimeModel } from './runtime-model.js'
import { catalogAdd, catalogNames, catalogSearch } from './tool-catalog.js'
import { readTuneSync, setTune, TUNE_ALLOWED, TUNE_MANDATORY } from './workshop-tune.js'
import { recordRecipe, readRecipesSync, skillCandidates } from './workshop-recipes.js'
import { readDrafts } from './workshop-drafts.js'
import { readMemosSync } from './shop-memo.js'
import { configureWritingStores, openGraph, openPg } from './writing-store.js'
import { registerWritingTools } from './writing-tools.js'
import { WRITING_BRIEF } from './writing-brief.js'
import { commitPatch, decideProposal } from './writing-commit.js'
import { appendInspection, readInspections, runInspection } from './inspect.js'
import { fileURLToPath } from 'node:url'
import type { ShopFacts } from './packs/shopkeeper.js'
import type { ArmorFacts } from './assemble.js'
import type { MemoryRequirement, ProviderManifest } from '@mozhi/mem-provider'
import { DEFAULT_INITIATIVE, shouldSpeak } from './initiative.js'
import type { InitiativeConfig } from './initiative.js'
import { pulsePageHtml } from './pulse-page.js'
import { socialPageHtml } from './social-page.js'
import { readSelfView, selfPageHtml } from './self-page.js'
import { maybeRunSelfBench, readBenchLog } from './self-auto-bench.js'
import { noteGossipFrom, readGossip } from './companion-gossip.js'
import {
  inspect as pulseInspect,
  newTraceId,
  pulseHere,
  pulseMeta,
  readContext as pulseReadContext,
  saveContext as pulseSaveContext,
  splitBlocks as pulseSplitBlocks,
  pulseScope,
  readDay as pulseReadDay,
  recent as pulseRecent,
  traces as pulseTraces,
} from './pulse.js'
import { rankMemories, similarityOf } from './recall.js'
import type { RecallConfig } from './recall.js'
import {
  PALACE_DOMAIN_NAME,
  PALACE_TABLES,
  foldProfile,
  palaceDomain,
  sanitizeDeposit,
  userKey,
} from './mempalace.js'
import type { CommitmentRow, Deposit, InteractionRow, ProfileRow } from './mempalace.js'
import type { RoleLookup } from './authz.js'

export { INTENT_ACTIONS, intentSchema, parseIntent, SYSTEM_PROMPT } from './intent.js'
export type { Intent, ParseOutcome } from './intent.js'
export { runIntent } from './engine.js'
export type { CompleteInput, EngineDeps, EngineResult } from './engine.js'
export {
  PALACE_DOMAIN_NAME, PALACE_TABLES, foldProfile, palaceDomain, sanitizeDeposit, sanitizeTag, userKey,
} from './mempalace.js'
export type { CommitmentRow, Deposit, DepositResult, InteractionRow, ProfileRow, ShopfrontFacts } from './mempalace.js'
export { armorOf, assembleExpert, personaSection } from './assemble.js'
export type { ArmorFacts, ArmorLine, AssembledExpert, ExpertSpec, HarnessLike } from './assemble.js'
export {
  DEFAULT_INITIATIVE, isStale, pickThread, shouldSpeak, urgencyOf,
} from './initiative.js'
export type { InitiativeConfig, OpenThread, SpeakDecision, SpeakInput, SpeakReason } from './initiative.js'
export { DEFAULT_RECALL, freshness, rankMemories, similarityOf } from './recall.js'
export type { MemoryCandidate, RankedMemory, RecallConfig } from './recall.js'
export { MEMORY_KINDS } from './mempalace.js'
export type { MemoryKind } from './mempalace.js'
export { authorizeWriter } from './authz.js'
export type { RoleLookup, WriteAuth, WritePolicy } from './authz.js'
export { applyTenantTotal } from './budget.js'
export { annotateLimit, findLimitSource } from './profile-note.js'
export { applyPatchToFile, applyPatchesToFile, parsePatch } from './apply.js'
export type { ApplyDeps, ApplyOutcome, RollbackCause } from './apply.js'
export { deadRules, findingsOf } from './analysis.js'
export { deadMarksOf } from './marks.js'
export type { DeadMark } from './marks.js'
export { dashboardFacts, startOfDay } from './dashboard.js'
export type { ActivityRow, DashboardFacts, WaterFacts } from './dashboard.js'
export { renderDashboardHtml } from './dashboard-page.js'
export type { Finding } from './analysis.js'
export { diffToPatch } from './edit-diff.js'
export type { DiffCode, DiffOutcome } from './edit-diff.js'
export { budgetWriteEvent, emitBudgetWrite, emitPolicyWrite, policyWriteEvent, sidesOfPatch } from './audit.js'
export type { AuditBusFace, BudgetWriteFacts, PolicyWriteFacts } from './audit.js'
export { editPolicyText, editPolicyTextMany, projectDocument, roleBeforeRemoval, sameProjection, ruleSignature } from './policy-file.js'
export type { ConflictCode, EditManyOutcome, EditOptions, EditOutcome, ProjectedDocument } from './policy-file.js'
export { covers, insertionPoint, patchPath, planFromChoice, planFromIntent, verdictFingerprint } from './plan.js'
export type {
  CandidateFact,
  DecisionFace,
  ImpactFact,
  PatchOp,
  PlanDeps,
  PlanFacts,
  PlanIntent,
  RbacRulesFace,
  RefuseCode,
  RiskCode,
  RuleFace,
  RuleFact,
  ShapeCode,
} from './plan.js'
export { renderBudgetCard } from './render.js'
export type { BudgetCardInput } from './render.js'
export { commandLabel, conditionLabel, roleLabel, ruleFacts, toolLabel } from './vocab.js'
export { createWelcome, healthReasons, servesLanguage } from './onboarding.js'
export type {
  ActivityEntryFace,
  AuditFact,
  BudgetSnapshotFace,
  HealthReason,
  OnboardingDeps,
  OnboardingSettings,
  WelcomeFacts,
} from './onboarding.js'
export type { LimitSource } from './profile-note.js'
export type {
  BudgetApplied,
  BudgetDeps,
  BudgetOutcome,
  BudgetPreview,
  BudgetRejected,
  BudgetSnapshot,
  BudgetUnverified,
  ConfigEditorFace,
  LimitProvenance,
  ProfileEntryFace,
  TenantBudgetFace,
} from './budget.js'

/** Stable plugin name used by loader diagnostics. */
/** 陪伴型的心跳状态（跨重启：今天开过几次口、上次他有没有接）。 */
const COMPANION_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'companion.json')
/**
 * 她的“里子”住哪儿：欲望、关系、日记、痕迹。
 *
 * 和 `companion.json` 分开放，是因为它们性质不同：那个是“分寸”（今天开过几次口），
 * 这个是“过日子”（饿到几分、写过什么）。混一个文件里，改坏一边就全丢。
 */
/**
 * **屋里此刻多少度。**
 *
 * 三层：节气寒意 → 外面温度 → 进屋挡住一部分 → 炭盆与衣裳往上加。
 * 这一项喂给 `tickBody`，皮温才会真的跟着走——否则"冷了"只是一句台词。
 *
 * @param root - 陪伴型根目录。
 * @param name - 谁。
 * @param now - 现在。
 * @returns 屋里的大致温度（℃）。
 */
async function ambientFor(root: string, name: string, now: number): Promise<number> {
  const sky = skyOf(now)
  const home = await readHome(root, name, now).catch(() => undefined)
  return ambientOf(sky, (home?.heatUntil ?? 0) > now, (home?.coat ?? 0) as 0 | 1 | 2,
    home?.windowPaper ?? 1)
}

const COMPANION_LIFE_ROOT = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'companions')
/** §53 稗官的志馆：手册·判例·日报·时代表都在顶层 `world/`（跟陪伴型的 `companions/world/` 分开）。 */
const BAIGUAN_WORLD_ROOT = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'world')

/** 履历：只记数得出来的事（办成/返工/被拦/改过）。放在最前面，装配时就要用。 */
const RESUMES_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'resumes.json')

export const name = 'ui-copilot'

/**
 * `webServer` serves the routes, `connection` authenticates the browser, `llm`
 * runs the model call. Missing any of the three means this slice cannot work, so
 * the plugin stays pending rather than half-running.
 */
export const inject = ['webServer', 'connection', 'llm']

/** Plugin configuration. */
export interface Config {
  /** Mount the routes. */
  enabled: boolean
  /** LLM provider route id, e.g. `deepseek-official`. */
  provider: string
  /**
   * Model id. `deepseek-chat` is passed through to the wire — the harness only
   * requires a catalog entry for GUI selection, not for host calls.
   */
  model: string
  /** Hard ceiling on one intent call. */
  timeoutMs: number
  /** Log one line per call. */
  logEveryCall: boolean
  /** Prefix of every stdout line. */
  prefix: string
  /** Profile entry id that owns the tenant budget configuration. */
  budgetEntryId: string
  /** Roles allowed to apply a policy or budget write. */
  writeRoles: string[]
  /** How many policy backups to keep, newest first at `<file>.bak`. */
  backupKeep: number
  /** Largest policy document the manual editor will open, in characters. */
  editorMaxChars: number
  /** How long a configuration reload may take before the answer is "unverified". */
  reloadTimeoutMs: number
  /** Poll interval while waiting for that reload. */
  reloadPollMs: number
  /**
   * 存储连接（2026-12-16 加）：chroma / embed / neo4j / pg 的地址与凭据。
   *
   * 为什么加：它们原来只认 `~/.dsh/ui-copilot/{neo4j,pg}.env`（路径按 homedir() 写死）
   * 和环境变量 —— host 与数据库不在同一台机器（或容器里没这个 home）就断。
   * 留空 = 没配，回退到环境变量再回退到那个文件（向后兼容，行为不变）。
   */
  stores: {
    chromaUrl: string
    embedUrl: string
    embedModel: string
    neo4jHttp: string
    neo4jUser: string
    neo4jPassword: string
    neo4jNs: string
    pgHost: string
    pgPort: string
    pgUser: string
    pgPassword: string
    pgDatabase: string
  }
  /**
   * Recall tunables (see `recall.ts` and §37).
   *
   * Every value is a starting point chosen for a shopkeeper: episodes fade in days,
   * a standing preference in months, a fact in years. Shorten `preferenceHalfLifeDays`
   * and the shopkeeper becomes forgetful — the one failure this memory exists to
   * prevent.
   */
  recall: {
    utteranceHalfLifeDays: number
    episodeHalfLifeDays: number
    preferenceHalfLifeDays: number
    factHalfLifeDays: number
    beliefHalfLifeDays: number
    relationHalfLifeDays: number
    worldHalfLifeDays: number
    similarityGate: number
    importanceBoost: number
    limit: number
  }
  /**
   * Initiative tunables (see `initiative.ts` and §37).
   *
   * `threshold` is how easily he opens his mouth; `cooldownHours` is the floor between
   * two unprompted turns; `dismissCooldownHours` is how long a "later" buys silence.
   */
  initiative: {
    threshold: number
    cooldownHours: number
    threadCap: number
    absenceFullDays: number
    staleDays: number
    dismissCooldownHours: number
    dismissPenalty: number
    dismissWindowDays: number
  }
  /** How long the welcome screen may reuse a budget reading. */
  welcomeBudgetTtlMs: number
  /** Per-card deadline on the welcome screen; a slow card degrades alone. */
  welcomeCardTimeoutMs: number
}

export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true),
  provider: Schema.string().default('deepseek-official'),
  /**
   * 为什么要改这个 id：`deepseek-chat` 是旧目录里的名字，它不声明图像输入，
   * 于是 `read_image` 的路由门会直接拒——看上去就像"这台机器不会看图"。
   * `deepseek-flash`（DeepSeek-V4.1-Flash）在 provider 的模型目录里明确声明
   * `inputModalities: ["text", "image"]`，眼睛是现成的，之前是我们自己没选它。
   */
  model: Schema.string().default('deepseek-flash'),
  timeoutMs: Schema.number().min(1_000).max(120_000).default(30_000),
  logEveryCall: Schema.boolean().default(true),
  prefix: Schema.string().default('[ui-copilot]'),
  budgetEntryId: Schema.string().default('tenant-budget'),
  writeRoles: Schema.array(Schema.string()).default(['admin']),
  backupKeep: Schema.number().min(1).max(20).default(5),
  editorMaxChars: Schema.number().min(1_000).max(2_000_000).default(256_000),
  reloadTimeoutMs: Schema.number().min(500).max(60_000).default(5_000),
  reloadPollMs: Schema.number().min(10).max(2_000).default(100),
  welcomeBudgetTtlMs: Schema.number().min(0).max(300_000).default(30_000),
  welcomeCardTimeoutMs: Schema.number().min(100).max(10_000).default(800),
  /**
   * How long a binding may outlive its session before a reaper may touch it.
   *
   * `0` = **off** (the default): nothing is reaped on a schedule, because "how long is
   * long enough" is a deployment's decision, not ours. The endpoint exists; the clock
   * does not.
   */
  reapTtlDays: Schema.number().min(0).default(0),
  /** 存储连接：空串 = 没配 → 回退 env / ~/.dsh 下的 *.env（行为不变）。 */
  stores: Schema.object({
    chromaUrl: Schema.string().default(''),
    embedUrl: Schema.string().default(''),
    embedModel: Schema.string().default(''),
    neo4jHttp: Schema.string().default(''),
    neo4jUser: Schema.string().default(''),
    neo4jPassword: Schema.string().default(''),
    neo4jNs: Schema.string().default(''),
    pgHost: Schema.string().default(''),
    pgPort: Schema.string().default(''),
    pgUser: Schema.string().default(''),
    pgPassword: Schema.string().default(''),
    pgDatabase: Schema.string().default(''),
  }).default({}),
  /**
   * Recall tunables. Every number is a starting value, not a truth — see §37 for what
   * each one means in business terms and what breaks when it is shortened.
   */
  recall: Schema.object({
    utteranceHalfLifeDays: Schema.number().min(0.01).max(3_650).default(3650),
    episodeHalfLifeDays: Schema.number().min(0.01).max(3_650).default(7),
    preferenceHalfLifeDays: Schema.number().min(0.01).max(3_650).default(90),
    factHalfLifeDays: Schema.number().min(0.01).max(3_650).default(365),
    beliefHalfLifeDays: Schema.number().min(0.01).max(3_650).default(180),
    relationHalfLifeDays: Schema.number().min(0.01).max(3_650).default(365),
    worldHalfLifeDays: Schema.number().min(0.01).max(3_650).default(730),
    similarityGate: Schema.number().min(0).max(1).default(0.55),
    importanceBoost: Schema.number().min(0).max(5).default(0.5),
    limit: Schema.number().min(1).max(50).default(5),
  }).default({}),
  /** Initiative tunables: when the shopkeeper may open his mouth unprompted. */
  initiative: Schema.object({
    threshold: Schema.number().min(0).max(1).default(0.55),
    cooldownHours: Schema.number().min(0).max(720).default(24),
    threadCap: Schema.number().min(1).max(20).default(3),
    absenceFullDays: Schema.number().min(0.1).max(365).default(7),
    staleDays: Schema.number().min(1).max(3_650).default(14),
    dismissCooldownHours: Schema.number().min(0).max(720).default(72),
    dismissPenalty: Schema.number().min(0).max(1).default(0.4),
    dismissWindowDays: Schema.number().min(1).max(365).default(30),
  }).default({}),
})

/** Caller context, kept small on purpose. */
interface CallerContext {
  readonly panelId?: string | undefined
  readonly sessionId?: string | undefined
  /** Environment facts prepended to the user message. */
  readonly context?: string | undefined
}

/**
 * `/copilot/expert/say` 的 body 上限。
 *
 * 别处 32KB 够用（都是短句）；这条路要过一张图。
 * 前端会把图压到长边 1600 的 JPEG（几十万字节），12MB 是给"没压缩、直传"留的余量。
 */
const SAY_BODY_LIMIT = 12 * 1024 * 1024

/**
 * 她这一轮读到的上下文上限（字）。
 *
 * 2026-11-26 实地量出来的：21418 字、28 段，**而且没有上限**——所以谁都能往里加。
 * 按 `docs/上下文工程.md` 第四条（预算即注意力），先定一个数，
 * 让"超了"这件事**在日志里响一声**，而不是悄悄变长。
 *
 * 18000 是现在的量往上留一点：先不逼着自己砍，但从此有一个数在那儿。
 */
const PROMPT_BUDGET_CHARS = 18000

/** 她站在哪儿，看的就是哪家的货。屋子、楼道、街这些地方不是铺子，返回空串。 */
const shopIdOf = (place: string): string => (place === 'room' || place === 'corridor' || place === 'lobby'
  || place === 'street' || place === 'ferry' ? '' : place)

/** Read a JSON request body with a hard size cap. */
async function readJson(req: IncomingMessage, limitBytes = 32 * 1024): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buffer.length
    if (size > limitBytes) throw new Error(`request body exceeds ${limitBytes} bytes`)
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

/** Read an optional service by name; absent services mean "feature unavailable". */
function optionalService<T>(ctx: Context, key: string): T | undefined {
  const getter = (ctx as unknown as { get?: (name: string) => unknown }).get
  if (typeof getter !== 'function') return undefined
  try {
    return getter.call(ctx, key) as T | undefined
  } catch {
    return undefined
  }
}

/** Write one JSON response. */
function sendJson(res: ServerResponse, status: number, body: unknown): void {  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  })
  res.end(text)
}

/**
 * Mount the read-only and budget routes; the policy writer is registered below.
 * @param ctx - plugin context; route registrations are effects of this fiber.
 * @param config - validated configuration.
 */
/**
 * Resolve a configuration object through this plugin's own schema.
 *
 * `ctx.plugin(plugin, config)` hands the object over **as written** — it does not
 * apply schema defaults or check required fields. Production goes through Loader,
 * which resolves first; direct mounts (tests, scripts, other hosts) do not. So the
 * plugin resolves again itself, which makes both paths behave the same and turns
 * a missing required field into a mount failure instead of a plugin that quietly
 * registers no routes.
 * @param raw - configuration as the caller passed it; may be partial.
 * @returns the fully resolved configuration.
 * @throws when the object cannot satisfy the schema.
 */
export function resolveConfig(raw: Partial<Config> | undefined): Config {
  try {
    return (Config as unknown as (value: unknown) => Config)(raw ?? {})
  } catch (error) {
    throw new Error(`ui-copilot: invalid configuration — ${String(error).slice(0, 300)}`)
  }
}

/**
 * How long a policy file may take to be replaced, and how many backups are kept.
 *
 * The backup slots are rotated by rename, newest at `<file>.bak` and older ones
 * at `.bak.1` … `.bak.<keep-1>`, so `restore('<file>.bak')` always means "the
 * state before the most recent write".
 * @param path - the policy file.
 * @param text - the contents to keep.
 * @param keep - how many backups to retain in total.
 * @returns the backup path that now holds `text`.
 */
async function writeBackup(path: string, text: string, keep: number): Promise<string> {
  const newest = `${path}.bak`
  const moveIfPresent = async (from: string, to: string): Promise<void> => {
    // A missing slot is the normal case for the first few writes.
    await rename(from, to).catch(() => {})
  }
  for (let slot = keep - 2; slot >= 1; slot -= 1) await moveIfPresent(`${newest}.${slot}`, `${newest}.${slot + 1}`)
  // With a single slot there is no history to shift into: the one backup is
  // overwritten, which is exactly what "keep 1" asked for.
  if (keep > 1) await moveIfPresent(newest, `${newest}.1`)
  await writeFile(newest, text, { mode: 0o600 })
  return newest
}

/**
 * Replace a file atomically: temp file in the same directory, `fsync`, `rename`.
 *
 * Same discipline as config-editor and the budget annotator. The directory fsync
 * is what makes the *rename* durable, not just the bytes; it is skipped where the
 * platform refuses to open a directory (Windows), because there the rename itself
 * is the durability boundary.
 * @param target - absolute path.
 * @param text - new contents.
 * @returns the number of bytes written.
 */
async function writeAtomic(target: string, text: string): Promise<number> {
  const info = await stat(target)
  const temp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.copilot.tmp`
  const handle = await open(temp, 'w', info.mode & 0o777)
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  try {
    const directory = await open(dirname(target), 'r')
    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  } catch {
    // Directory fsync is not available everywhere; the rename still happened.
  }
  return Buffer.byteLength(text)
}

/**
 * Mount the plugin.
 *
 * The incoming `config` may be incomplete — see {@link resolveConfig}` — and
 * every read below uses the resolved copy.
 * @param ctx - plugin context.
 * @param config - configuration as passed by the loader or a direct mount.
 */
export function apply(ctx: Context, rawConfig: Config): void {
  const config = resolveConfig(rawConfig)
  if (!config.enabled) return
  // 存储连接从 profile config 下发（2026-12-16）：空串 = 没配 → 回退 env / ~/.dsh 文件。
  configureGraphStores({
    chromaUrl: config.stores.chromaUrl,
    embedUrl: config.stores.embedUrl,
    embedModel: config.stores.embedModel,
    http: config.stores.neo4jHttp,
    user: config.stores.neo4jUser,
    password: config.stores.neo4jPassword,
    ns: config.stores.neo4jNs,
  })
  configureWritingStores({
    pg: { PGHOST: config.stores.pgHost, PGPORT: config.stores.pgPort, PGUSER: config.stores.pgUser,
          PGPASSWORD: config.stores.pgPassword, PGDATABASE: config.stores.pgDatabase },
    neo4j: { NEO4J_HTTP: config.stores.neo4jHttp, NEO4J_USER: config.stores.neo4jUser,
             NEO4J_PASSWORD: config.stores.neo4jPassword, NEO4J_NS: config.stores.neo4jNs },
  })
  /**
   * 图记忆从 `memoryProviders` 取（R2 第四步，2026-12-16）：
   * 挂了 `mem-graph` 插件就用它的 `graph` 图面；没挂就回退本地库（行为不变）。
   * 每次调用现取，免得挂载顺序把链接断在这里。
   */
  attachGraphHub(() => optionalService<{ get(name: string): unknown }>(ctx, 'memoryProviders'))
  /** 运行时模型通道（2026-12-15 16:30）：可随时改 provider/model，不必重启。 */
  const currentModel = (): { provider: string; model: string } => {
    const o = readRuntimeModelSync()
    return { provider: o?.provider ?? config.provider, model: o?.model ?? config.model }
  }

  /**
   * One-shot fault injection for the write path, from the host's environment.
   *
   * The rollback branch cannot be reached in a working deployment, and an
   * unreachable rollback is an unproven rollback. `COPILOT_APPLY_FAULT=…` makes
   * exactly the next policy write fail on purpose (never set from a request,
   * never persisted, announced on stdout at mount).
   */
  let pendingFault: 'reload-timeout' | 'verify-mismatch' | undefined = (() => {
    const raw = process.env.COPILOT_APPLY_FAULT
    if (raw !== 'reload-timeout' && raw !== 'verify-mismatch') return undefined
    console.warn(`${config.prefix} COPILOT_APPLY_FAULT=${raw}: the next policy write will fail on purpose (demo/test only)`)
    return raw
  })()

  /**
   * The tenant a Session belongs to, as `trace-context` resolves it.
   *
   * One implementation for the welcome screen and the audit record: two lookups
   * would let the screen filter by one tenant while the write was stamped with
   * another, and the event would then be invisible on the very card that is
   * supposed to show it. `undefined` means "unknown", never "some default".
   */
  const tenantOf = (sessionId: string | undefined): string | undefined => {
    if (sessionId === undefined) return undefined
    const trace = optionalService<{
      byId?: (id: string) => { readonly tenantId?: string } | undefined
      ofSessionId?: (id: string) => { readonly tenantId?: string } | undefined
    }>(ctx, 'traceContext')
    const found = trace?.byId?.(sessionId) ?? trace?.ofSessionId?.(sessionId)
    return found?.tenantId
  }

  /**
   * **专家自己的租户。**
   *
   * 踩过（2026-11-23 凌晨）：同一个妲己在两种入口下往两个记忆空间里长——
   * `dept-a|owner` 485 条、`default|owner` 143 条，"说话调子"被劈成两半。
   * 根因是好几处各自 `tenantOf(sessionId) ?? 'default'`：
   * 会话不在内存里（重启后、测试端点）就掉 default。
   *
   * 顺序：显式给的 handle > 会话号能查到 > **档案里写的** > default。
   * 档案里那个是权威的——她一直被造在某个租户下，不该因为入口不同就换身。
   */
  const tenantOfExpert = (
    expert: { readonly sessionId?: string; readonly tenantId?: string } | undefined,
    handle?: string,
  ): string =>
    tenantOf(handle)
    ?? tenantOf(expert?.sessionId)
    ?? (typeof expert?.tenantId === 'string' && expert.tenantId !== '' ? expert.tenantId : 'default')

  /** Take the pending fault, if any; a fault is used once. */
  const takeFault = (): 'reload-timeout' | 'verify-mismatch' | undefined => {
    const fault = pendingFault
    pendingFault = undefined
    return fault
  }

  /**
   * The rules document as text, for the "看底层配置" disclosure.
   *
   * Cached for the same 30 s as the budget reading: this is a file read on a
   * screen that can be repainted often, and a policy file changes rarely. A
   * read failure is `undefined` — the disclosure then says it could not read it
   * rather than showing a stale or empty document.
   */
  let policySourceCache: { at: number; value: { path?: string; text: string } | undefined } | undefined

  /** Call the model and return its raw text. */
  const complete = async (utterance: string, context: CallerContext, signal: AbortSignal): Promise<string> => {
    const userText = [
      context.context === undefined ? '' : context.context,
      `用户说：${utterance}`,
      context.panelId === undefined ? '' : `（当前页面：${context.panelId}）`,
    ].filter(Boolean).join('\n')

    try {
      let text = ''
      for await (const chunk of ctx.llm.stream({
        provider: currentModel().provider,
        model: currentModel().model,
        messages: [
          { role: 'system', content: [{ type: 'text', text: SYSTEM_PROMPT }] },
          { role: 'user', content: [{ type: 'text', text: userText }] },
        ],
        signal,
      } as never)) {
        const typed = chunk as { type?: string; text?: string; reason?: { kind?: string; failure?: unknown } }
        if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
        if (typed.type === 'finish' && typed.reason?.kind === 'error') {
          throw new Error(`model failed: ${JSON.stringify(typed.reason.failure).slice(0, 200)}`)
        }
      }
      return text
    } catch (error) {
      throw error
    }
  }

  /**
   * 把 agent 抓回来的图片给老板看。
   *
   * agent 的沙箱只能写自己的工作区，所以约定一个位置：`<工作区>/shots/<文件名>`。
   * 这条路由只做三件事：认人（cookie/会话）、认路（不许穿越、只认单层文件名）、
   * 认类型（只发图片字节）。它不生成图，也不替模型说话——图是 agent 自己抓的。
   */
  const shotRoots = new Set<string>()
  const rememberShotRoot = (cwd: string): void => {
    if (cwd !== '') shotRoots.add(cwd)
  }
  const offShot = ctx.webServer.register({
    kind: 'prefix',
    path: '/copilot/shot',
    handler: (req, res) => {
      const pathname = (req.url ?? '').split('?')[0] ?? ''
      let name = ''
      try {
        name = decodeURIComponent(pathname.slice('/copilot/shot'.length).replace(/^\/+/, ''))
      } catch {
        sendJson(res, 400, { ok: false, error: 'bad-name' })
        return
      }
      /** 单层文件名，且必须以字母数字开头：`..`、子目录、隐藏文件一律不认。 */
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
        sendJson(res, 400, { ok: false, error: 'bad-name' })
        return
      }
      const roots = [workspaceCwd(), process.cwd(), ...shotRoots].filter(root => root !== '')
      const ext = name.toLowerCase().split('.').pop() ?? ''
      const type = ext === 'png' ? 'image/png'
        : ext === 'webp' ? 'image/webp'
          : ext === 'gif' ? 'image/gif'
            : ext === 'svg' ? 'image/svg+xml'
              : 'image/jpeg'
      const tryNext = (index: number): void => {
        const root = roots[index]
        if (root === undefined) {
          sendJson(res, 404, { ok: false, error: 'not-found' })
          return
        }
        void readFile(join(root, 'shots', name)).then(bytes => {
          res.writeHead(200, {
            'Content-Type': type,
            'Cache-Control': 'private, max-age=3600',
            'Content-Length': bytes.byteLength,
          })
          res.end(bytes)
        }).catch(() => tryNext(index + 1))
      }
      tryNext(0)
    },
  })

  const offHealth = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/health',
    handler: (_req, res) => {
      sendJson(res, 200, {
        ok: true,
        provider: currentModel().provider,
        model: currentModel().model,
        // A policy write exists now, and it is the only thing this plugin writes.
        allowWrite: 'policy',
        routes: ['/copilot/health', '/copilot/intent', '/copilot/plan', '/copilot/plan/choose', '/copilot/apply', '/copilot/budget/apply'],
      })
    },
  })

  const offIntent = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/intent',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }

      let body: { utterance?: unknown; context?: CallerContext }
      try {
        body = await readJson(req) as { utterance?: unknown; context?: CallerContext }
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }

      const utterance = typeof body.utterance === 'string' ? body.utterance.trim() : ''
      if (utterance === '' || utterance.length > 500) {
        sendJson(res, 400, { ok: false, error: 'utterance-required' })
        return
      }

      const started = Date.now()
      const controller = new AbortController()
      // `res`' `close` fires when the socket goes away before the response ends.
      // (Listening on `req` looks natural but is wrong: after the body is read,
      // its stream is already finished, so the event never reflects a disconnect.)
      res.once('close', () => {
        if (!res.writableEnded) controller.abort()
      })

      const result: EngineResult = await runIntent(
        utterance,
        {
          complete: async (input, signal) => complete(input.utterance, { panelId: input.panelId ?? undefined }, signal),
          timeoutMs: config.timeoutMs,
          signal: controller.signal,
        },
        body.context?.panelId,
      )

      if (result.status === 499) {
        // The client is gone; writing a response would only log a broken pipe.
        console.log(`${config.prefix} client cancelled after ${Date.now() - started} ms`)
        return
      }
      if (result.status === 200) {
        const intent = result.body.intent as { action: string; role?: string; tools?: string[]; confidence?: number }
        if (config.logEveryCall) {
          console.log(
            `${config.prefix} intent action=${intent.action} role=${intent.role ?? '-'} `
            + `tools=${(intent.tools ?? []).join(',') || '-'} confidence=${intent.confidence} `
            + `elapsedMs=${Date.now() - started}`,
          )
        }
        sendJson(res, 200, { ...result.body, elapsedMs: Date.now() - started })
        return
      }
      console.error(`${config.prefix} intent ${result.body.error as string}: ${String(result.body.detail ?? '')}`)
      sendJson(res, result.status, result.body)

    },
  })

  /**
   * Budget writes: the first route in this plugin that changes anything.
   *
   * Three gateways stand in front of it, in this order — authenticated browser
   * (`authorizeIndex`), a role allowed to write (`authorizeWriter`, answered by
   * rbac-guard), and then the module's own refusals (no ledger, sharded
   * deployment, no config editor). A 200 from here means the reload was
   * observed; 202 means the file changed but nothing proved it took effect.
   */
  const offBudget = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/budget/apply',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }

      let body: { total?: unknown; sessionId?: unknown; undo?: unknown; source?: unknown; intent?: { undo?: unknown; source?: unknown } }
      try {
        body = await readJson(req) as typeof body
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }

      const auth = authorizeWriter(
        optionalService<RoleLookup>(ctx, 'rbacGuard'),
        { writeRoles: config.writeRoles },
        typeof body.sessionId === 'string' ? body.sessionId : undefined,
      )
      if (!auth.ok) {
        console.error(`${config.prefix} budget refused: ${auth.code}`)
        sendJson(res, auth.status, { ok: false, error: auth.code, detail: auth.detail })
        return
      }

      const total = typeof body.total === 'number' ? body.total : Number.NaN
      const started = Date.now()

      /**
       * The profile patch this deployment's budget lives in.
       *
       * Taken from config-editor rather than guessed: it is the only component
       * that knows which file is authoritative for the running profile.
       */
      const documentPath = (): string | undefined => {
        const editor = optionalService<{ documentPath?: unknown }>(ctx, 'configEditor')
        return typeof editor?.documentPath === 'string' ? editor.documentPath : undefined
      }

      /**
       * Keep the replaced `!!js` expression as a comment on the line.
       *
       * Two reads, not one: the second read is the concurrency check. If anyone
       * (HMR, another admin) rewrote the patch between our read and our rename,
       * the note is dropped rather than written over their change.
       */
      const provenance: LimitProvenance = {
        async read() {
          const path = documentPath()
          if (path === undefined) return undefined
          return findLimitSource(await readFile(path, 'utf8'), config.budgetEntryId)?.source
        },
        async annotate(note) {
          const path = documentPath()
          if (path === undefined) return 'skipped'
          const before = await readFile(path, 'utf8')
          const next = annotateLimit(before, config.budgetEntryId, note)
          if (next === undefined || next === before) return 'skipped'
          if (await readFile(path, 'utf8') !== before) return 'skipped'
          // Same write discipline as config-editor: temp file, then rename, so a
          // reader never sees half a document.
          const temp = `${path}.${process.pid}.copilot.tmp`
          await writeFile(temp, next, { mode: 0o600 })
          await rename(temp, path)
          return 'attached'
        },
      }

      const deps: BudgetDeps = {
        tenantBudget: () => optionalService<TenantBudgetFace>(ctx, 'tenantBudget'),
        configEditor: () => optionalService<ConfigEditorFace>(ctx, 'configEditor'),
        entryId: config.budgetEntryId,
        reloadTimeoutMs: config.reloadTimeoutMs,
        pollMs: config.reloadPollMs,
        source: 'copilot',
        now: () => Date.now(),
        sleep: ms => new Promise<void>(resolve => {
          const timer = setTimeout(resolve, ms)
          timer.unref?.()
        }),
        provenance,
        env: () => process.env.DSH_TENANT_TOKENS,
      }

      const outcome = await applyTenantTotal(total, deps)
      // A changed cap must not keep showing yesterday's numbers on the first screen.
      if (outcome.kind === 'applied') welcome.invalidate()

      /**
       * The record an auditor starts from: who moved the ceiling, from what to what.
       *
       * `unverified` is recorded too, with `verified: false`: the file did change, and
       * an audit trail that dropped the uncertain writes would be exactly the trail
       * that cannot explain a surprise. Best effort on the bus, never on the write.
       */
      let audited = false
      if (outcome.kind === 'applied' || outcome.kind === 'unverified') {
        const previous = outcome.kind === 'applied' ? outcome.preview.previousTotal : undefined
        audited = emitBudgetWrite(
          optionalService<AuditBusFace>(ctx, 'auditBus'),
          {
            sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
            role: auth.role,
            roleDescription: optionalService<RbacRulesFace & { rules?(): RbacRulesFace }>(ctx, 'rbacGuard')
              ?.rules?.().roleDescriptions?.[auth.role],
            /**
             * Two spellings, one meaning: the budget screen sends `undo` at the top
             * level, while `/copilot/apply` reads `intent.undo`. Accepting both keeps a
             * caller from silently recording an undo as a fresh write.
             */
            undo: body.undo === true || body.intent?.undo === true,
            ...previous === undefined || previous === total ? {} : { before: previous },
            after: total,
            verified: outcome.kind === 'applied',
            source: (body.source ?? body.intent?.source) === 'manual' ? 'manual' : 'plan',
            file: documentPath() ?? '',
            ...outcome.kind === 'applied' ? { reloadMs: outcome.reloadedInMs } : {},
            tenantId: tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined),
          },
          Date.now(),
        )
      }
      console.log(
        `${config.prefix} budget by=${auth.role} total=${total} → ${outcome.kind}`
        + `${outcome.kind === 'applied' ? ` limit=${outcome.observedShardLimit} willRejectAll=${outcome.willRejectAll} reloadMs=${outcome.reloadedInMs}` : ''}`
        + ` elapsedMs=${Date.now() - started} audited=${audited}`,
      )
      sendJson(res, outcome.status, outcome)
    },
  })

  /**
   * Planning: turn one utterance (or a pre-parsed intent) into a card.
   *
   * Read-only: planning never writes. Verdicts come from `rbac-guard`'s own
   * evaluator, so "who would be blocked" cannot drift from what enforcement
   * actually does.
   */
  const offPlan = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/plan',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }

      const guard = optionalService<{
        rules(): RbacRulesFace
        evaluate?(document: RbacRulesFace | undefined, input: {
          role: string | undefined
          toolName: string
          args: unknown
        }): { kind: 'allow' | 'ask' | 'deny' }
      }>(ctx, 'rbacGuard')
      if (guard === undefined || typeof guard.evaluate !== 'function') {
        sendJson(res, 503, {
          ok: false,
          error: 'plan-unavailable',
          detail: 'rbac-guard (with evaluate) is not mounted; cannot say who would be affected',
        })
        return
      }

      let body: { utterance?: unknown; intent?: unknown }
      try {
        body = await readJson(req) as { utterance?: unknown; intent?: unknown }
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }

      /**
       * The vocabulary the model must name things with.
       *
       * Facts, not prose: role ids exactly as the document spells them, their
       * business names when declared, and the tools in use. Without this the model
       * invents a role from the user's wording and every plan is refused.
       */
      const activeRules = guard.rules()
      const roleLines = Object.entries(activeRules.roles ?? {}).map(([id, list]) => {
        const description = activeRules.roleDescriptions?.[id]
        return `  - id: ${id}${description === undefined ? '' : `（${description}）`}，${list.length} 条规矩`
      })
      const tools = new Set<string>()
      for (const list of Object.values(activeRules.roles ?? {})) {
        for (const rule of list) if (!rule.tool.includes('*') && !rule.tool.includes('?')) tools.add(rule.tool)
      }
      const environment = [
        '当前部署的事实（回答时只能使用这里的 id，不要自己造）：',
        '身份：',
        ...roleLines,
        `工具名：${[...tools].join('、') || '（还没有任何规则）'}`,
        `默认设置：${activeRules.defaultDecision ?? 'deny'}`,
      ].join('\n')

      let intent: PlanIntent
      if (typeof body.intent === 'object' && body.intent !== null) {
        intent = body.intent as PlanIntent
      } else {
        const utterance = typeof body.utterance === 'string' ? body.utterance.trim() : ''
        const engine = await runIntent(utterance, {
          complete: async (input, signal) => complete(input.utterance, {
            panelId: input.panelId ?? undefined,
            context: input.context,
          }, signal),
          timeoutMs: config.timeoutMs,
          context: environment,
        })
        if (engine.status !== 200) {
          sendJson(res, engine.status, engine.body)
          return
        }
        intent = engine.body.intent as PlanIntent
      }

      const evaluate = guard.evaluate.bind(guard)
      const plan = planFromIntent(intent, {
        rules: guard.rules(),
        evaluate: (document, input) => evaluate(document, input),
      })

      // Facts only: the client renders the diff, the impact table, and every word.
      // `intent` comes back so a candidate pick can send the same one, instead of
      // asking the model a second time (and getting a different answer).
      console.log(`${config.prefix} plan action=${intent.action} → ${plan.kind}`)
      sendJson(res, 200, { ok: true, intent, plan })
    },
  })

  /**
   * The welcome screen: greeting, four cards, first look.
   *
   * Read-only: the screen reports what is, and offers no button that changes it.
   * Chinese only:
   * an `en` request gets `enabled: false` instead of a half-translated screen,
   * because a向导 that switches language mid-sentence is worse than no向导.
   */
  const policySource = (): { path?: string; text: string } | undefined => {
    const guard = optionalService<{ rulesPath?(): string }>(ctx, 'rbacGuard')
    if (guard?.rulesPath === undefined) return undefined
    if (policySourceCache !== undefined && Date.now() - policySourceCache.at < config.welcomeBudgetTtlMs) {
      return policySourceCache.value
    }
    let value: { path?: string; text: string } | undefined
    try {
      const path = guard.rulesPath()
      // A policy file is a few KB; refuse anything absurd rather than streaming a
      // mistaken path into the browser.
      const text = readFileSync(path, 'utf8')
      value = text.length > 64_000 ? { path, text: `${text.slice(0, 64_000)}\n# …（已截断）` } : { path, text }
    } catch {
      value = undefined
    }
    policySourceCache = { at: Date.now(), value }
    return value
  }

  const welcome = createWelcome({
    rules: () => {
      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      if (guard === undefined) throw new Error('rbac-guard is not mounted')
      return guard.rules()
    },
    policySource,
    // Resolved per call, not captured once: a budget write reloads that plugin, and a
    // captured handle keeps answering with the *old* instance's numbers — the water
    // line would then lag behind the write that just succeeded.
    budget: {
      snapshot: async () =>
        optionalService<{ snapshot(): Promise<BudgetSnapshotFace | undefined> }>(ctx, 'tenantBudget')?.snapshot(),
    },
    // The screen feed lives in kafka-audit-bridge: bounded, memory-only, and
    // deliberately not the audit trail. Absent when that plugin is not mounted.
    audit: (() => {
      const bus = optionalService<{ recent?: (limit?: number) => readonly ActivityEntryFace[] | undefined }>(ctx, 'auditBus')
      return bus?.recent === undefined ? undefined : (limit: number) => bus.recent?.(limit)
    })(),
    tenantOf,
    now: () => Date.now(),
  }, {
    budgetTtlMs: config.welcomeBudgetTtlMs,
    cardTimeoutMs: config.welcomeCardTimeoutMs,
  })

  /**
   * The shopkeeper's memory now runs on a **provider**, not on the palace tables.
   *
   * `mem-sqlite` by default: exact records, half-life ageing, durable. The palace keeps
   * only what a `MemoryProvider` cannot express — the commitment state machine — because
   * "what I remember" and "what I owe you" are different things (see §40).
   */
  /**
   * Where a shipped agent's session belongs.
   *
   * Taken from the acting session's own workspace when we can read it, so the new agent
   * lands next to the person who created it; `process.cwd()` is the honest fallback.
   */
  const workspaceCwd = (): string => {
    const store = optionalService<{ get?(id: string): { readonly header?: { readonly cwd?: string } } | undefined }>(ctx, 'sessions')
    const acting = typeof lastActingSession === 'string' ? store?.get?.(lastActingSession) : undefined
    const cwd = acting?.header?.cwd
    return typeof cwd === 'string' && cwd !== '' ? cwd : process.cwd()
  }
  /** Set by the routes that know who is acting, read by `workspaceCwd`. */
  let lastActingSession: string | undefined

  const SHOPKEEPER_PROVIDER = 'mem-sqlite'
  /**
   * Read the shopkeeper's facts back out of provider records.
   *
   * Mapping, and why: an address is a **fact** ("this is what he is called"), a topic
   * is a **preference** ("this is what he keeps looking at"). Both survive a restart
   * because the provider is durable; the palace keeps only commitments.
   */
  const readProviderFacts = async (
    provider: MemoryProviderLike,
    tenant: string,
    handle: string,
  ): Promise<{ address?: string; manner?: string; interests: { topic: string; weight: number; lastAt: number }[] }> => {
    const records = await provider.snapshot().catch(() => [])
    const mine = records.filter(row => row.id.startsWith(`${tenant}:${handle}:`))
    let address: string | undefined
    let manner: string | undefined
    const interests: { topic: string; weight: number; lastAt: number }[] = []
    for (const row of mine.sort((left, right) => left.at - right.at)) {
      if (row.kind === 'fact' && row.text.startsWith(ADDRESS_PREFIX)) address = row.text.slice(ADDRESS_PREFIX.length)
      else if (row.kind === 'fact' && row.text.startsWith(MANNER_PREFIX)) manner = row.text.slice(MANNER_PREFIX.length)
      else if (row.kind === 'preference') interests.push({ topic: row.text, weight: 1, lastAt: row.at })
    }
    return {
      ...address === undefined ? {} : { address },
      ...manner === undefined ? {} : { manner },
      interests,
    }
  }

  const shopkeeperProvider = () => optionalService<{
    get(name: string): MemoryProviderLike | undefined
    list(): ProviderManifest[]
  }>(ctx, 'memoryProviders')?.get(SHOPKEEPER_PROVIDER)

  /**
   * **联想记忆**（`mem-neural`）。
   *
   * 它就是从旧项目 `neural_memory.py` 借过来的那套：随机投影的 GRU 指纹 + 余弦
   * + 时间衰减（半衰期可调）。它的清单里写着 `associative: true, durable: false`，
   * 注释也说得很清楚："这是给陪伴型用的，不是掌柜的默认"。
   *
   * 之前一直只用 mem-sqlite（精确），这条联想的路一直闲着——所以"上次那个事"
   * 这种说不清的回忆，她只能靠猜。
   */
  const associativeProvider = () => optionalService<{
    get(name: string): MemoryProviderLike | undefined
  }>(ctx, 'memoryProviders')?.get('mem-neural')

  /**
   * 同一句话，两个库都写。
   *
   * 精确的（sqlite）留给"他叫什么/做什么"；联想的（neural）留给"上次那个事"。
   * 两边的衰减规则不一样：sqlite 是半衰期、neural 是滑杆——**忘得快慢是产品决定**。
   */
  const rememberBoth = async (record: {
    readonly id: string
    readonly tenantId: string
    readonly userHandle: string
    readonly entityId: string
    readonly kind: string
    readonly text: string
    readonly at: number
    readonly importance: number
  }, role: 'user' | 'assistant' = 'user'): Promise<void> => {
    /** 精确库（sqlite）：两边的话都记——"他说过什么""我说过什么"都要对得上。 */
    await shopkeeperProvider()?.remember(record as never).catch(() => undefined)
    /**
     * **联想库（neural）只喂她自己的回复。**
     *
     * 它的 `hidden` 是"对话推进到哪了"的状态指纹（`remember` 里先 `gruStep` 再存向量），
     * 所以喂什么进去，它就在追踪什么。喂用户的话，它记的是"他在说什么"；
     * **只喂她的话，它记的才是"我说话的样子"**——句长、口气、绕不绕、软不软。
     *
     * 这是它跟 Chroma 唯一不重复的地方：Chroma 查"我说过什么"，
     * 它查"**我以前这个调子时，是怎么说的**"。
     */
    if (role === 'assistant') {
      await associativeProvider()?.remember(record as never).catch(() => undefined)
    }
  }

  /**
   * **拿几段她"以前这个调子时"说的话。**
   *
   * 为什么需要：`mem-neural` 里那 486 条记忆，记的**不是内容，是口气**——
   * 句有多长、叹在哪、绕不绕、软不软。它的 recall 用当前 GRU 隐状态当探针，
   * 问的是"顺着我现在这个调子，我以前是怎么说的"。
   *
   * 踩过：它之前**只写不读**——486 条攒了一整晚，一次都没被问过。
   * 于是她的语气每轮都从 examples.md 重新起头，跟昨天对不上。
   *
   * 三条边界：
   * 1. **只给她的原话**（喂进去的就是 assistant），不是"他怎么说"；
   * 2. **不让她照抄**——提示词里写明这是"你自己的口气"，抄了就成复读；
   * 3. **截断到 60 字**：给的是腔调，不是台词。
   *
   * @param entityId - 谁。
   * @param text - 他刚说的这句（当探针用）。
   * @param tenantId - 哪个租户。
   * @param userHandle - 谁在说。
   * @returns 2-3 行，或者空串。
   */
  const voiceSamples = async (
    entityId: string, text: string, tenantId: string, userHandle: string,
  ): Promise<string> => {
    const provider = associativeProvider()
    if (provider === undefined) return ''
    const hits = await provider.recall({
      tenantId, userHandle, text, now: Date.now(), limit: 4, entityId,
    }).catch(() => [] as readonly { text: string }[])
    if (hits.length === 0) return ''
    /**
     * **只给前二十个字。**
     *
     * 踩过（2026-11-23 下午，第一次接上的时候）：给完整原话，
     * 她的回复**逐字照抄**——
     *   给："（接过来，没急着喝）先搁着。……烫的东西，我得等一等。"
     *   她："（接过来，没急着喝）先搁着。……烫的东西，我得等一等。"
     * 一模一样。模型看到自己的旧句子，最省力的路径就是重复它。
     *
     * 截到二十个字：够她想起"我那时候是这个起手式"，
     * 不够她整句搬过来。**给腔调的影子，不给台词。**
     */
    /**
     * **同一句起手，只给一次。**
     *
     * 2026-11-28 19:0x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"。
     * 查提示词，罪魁之一是这一段：
     *
     *   【你以前这个调子的起手】
     *   - 粥。已经下锅了。你上回说给我一句准话，还…
     *   - 粥。已经下锅了。你上回说给我一句准话，还没给。这回别绕…
     *
     * **同一句话的两份**，并排摆着，告诉她"你以前就是这么起手的"。
     * 于是她又这么说一遍，说完又被存进去——一个自我加固的环。
     *
     * 人不会这样：她的口头禅是"哟""得"，不是"你欠我一句准话"。
     * 前八个字一样的只留最早那一条。
     */
    const seen = new Set<string>()
    const rows = hits
      .map(row => String(row.text).trim().replace(/^<!--[\s\S]*?-->\s*/g, '').replace(/\n+/g, ' '))
      .filter(row => row.length >= 6)
      .filter(row => {
        const head = row.slice(0, 8)
        if (seen.has(head)) return false
        seen.add(head)
        return true
      })
      .slice(0, 3)
      .map(row => `- ${row.slice(0, 20)}…`)
    if (rows.length === 0) return ''
    return [
      '【你以前这个调子的**起手**（只是让你想起自己怎么开口，别接下去、别改写它）】',
      ...rows,
    ].join('\n')
  }

  /** Record helpers: an address is a fact, a topic is a preference. */
  const ADDRESS_PREFIX = '称呼 '
  const MANNER_PREFIX = '脾气 '
  const idOf = (tenant: string, handle: string, kind: string, text: string): string =>
    `${tenant}:${handle}:${kind}:${text}`

  interface MemoryProviderLike {
    remember(record: {
      id: string; tenantId: string; userHandle: string; kind: 'episode' | 'preference' | 'fact'
      /** 归属实体：不传就落到兜底实体，所以调用方必须显式给。 */
      entityId?: string
      text: string; at: number; importance: number
      /** 出自哪句原话（两段记忆的溯源链接）。 */
      sourceEventId?: string
    }): Promise<void>
    recall(query: {
      tenantId: string; userHandle: string; text: string; now: number; limit?: number
      /** 只查这个实体的记忆（体检的串台探针要用）。 */
      entityId?: string
    }): Promise<readonly { text: string }[]>
    /** 删一条记录（体检清种子用）。 */
    remove?(id: string, scope: { tenantId: string; userHandle: string }): Promise<boolean>
    forget(tenantId: string, userHandle: string): Promise<number>
    snapshot(): Promise<readonly {
      id: string; kind: string; text: string; at: number
      /** 下面几项在诚实实现里都有；结构声明放宽，避免为一个字段改所有适配器。 */
      tenantId?: string; userHandle?: string; entityId?: string
      importance?: number; archivedAt?: number
    }[]>
    /**
     * 原话与溯源。**可选**：引擎不存原话时就是 `undefined`，调用方必须如实提示，
     * 不许假装"查到了一句"。
     */
    provenance?: {
      recordRaw(event: {
        tenantId: string; userHandle: string; entityId: string
        text: string; at: number; role: 'user' | 'assistant' | 'system'
        emotion?: unknown
      }): Promise<string>
      readRaw(id: string): Promise<unknown>
      recentRaw(filter: { tenantId: string; userHandle: string; entityId: string }, limit?: number): Promise<readonly unknown[]>
      provenanceOf(memoryId: string): Promise<unknown>
      revoke(memoryId: string, scope: { tenantId: string; userHandle: string }): Promise<boolean>
    }
  }

  /**
   * The assembly line's two questions: what engines are mounted, and may this job
   * have that one.
   *
   * The guard is **not** a disabled button: the route returns the refusal, and the
   * client only renders it. A UI that can be talked into attaching an associative
   * engine to an audit job is a UI with a hole in it.
   */
  /**
   * 记忆精度要求：**跟着"干什么的"走**，不再跟"岗位"走。
   *
   * 原来有三个岗位（财务审计/代码红队/陪伴助理），它们唯一的作用就是
   * 给记忆引擎定精度——不决定能力、边界、武功，也不决定上下文怎么装。
   * 那就是一个字面上的职业标签。而"他是干什么的"已经表达了同一件事，
   * 所以岗位整个删掉，精度直接由它推。
   */
  const precisionFor = (purpose: string | undefined): 'exact' | 'associative-either' =>
    purpose === 'companion' ? 'associative-either' : 'exact'

  /**
   * Ship one expert: the session, the agent, the persona, the whitelist.
   *
   * The armour is read as **facts** before the agent exists: no rbac role → refuse
   * (an expert nobody decided permissions for is exactly what this factory must not
   * ship); no ledger or no bus → still assembled, but reported as off, and the caller
   * draws it off.
   */
  /**
   * 只读探针：拿真实的装配路径量一次装甲，不写 registry、不写策略文件。
   * 它存在的唯一理由是"不许自称装上了"——visible 与 guard 都是从这里读出来的，
   * 不是从配置里推断的。
   */
  const offArmorProbe = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/__probe/armor',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { tools?: unknown; roleId?: unknown; name?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const tools = Array.isArray(body.tools) ? body.tools.filter((item): item is string => typeof item === 'string') : []
      const roleId = typeof body.roleId === 'string' && body.roleId !== '' ? body.roleId : 'viewer'
      const name = typeof body.name === 'string' && body.name !== '' ? body.name : '探针专家'
      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      const roleExists = guard?.rules().roles?.[roleId] !== undefined
      const agents = optionalService<{ create(options: { sessionId: string }): Promise<{ agent: { ctx: never } }> }>(ctx, 'agents')
      if (agents === undefined) { sendJson(res, 503, { ok: false, error: 'harness-unavailable' }); return }
      if (!roleExists) { sendJson(res, 409, { ok: false, error: 'role-not-found', roleId }); return }
      try {
        const built = await assembleExpert(
          { agents } as unknown as Parameters<typeof assembleExpert>[0],
          { name, persona: '探针用，不说话。', tools, roleId },
          { rbacRole: roleId, budgetMounted: optionalService<unknown>(ctx, 'tenantBudget') !== undefined, auditMounted: optionalService<unknown>(ctx, 'auditBus') !== undefined },
          undefined,
          undefined,
          hostAgentForTools,
        )
        sendJson(res, 200, { ok: true, expert: name, allowed: tools, probe: built.probe })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: 'probe-failed', detail: String((error as Error)?.message ?? error).slice(0, 300) })
      }
    },
  })


  /**
   * 只读探针：让一个专家真的跑一轮，只为验"投递 → 回合 → 文本回收"这条链。
   * 不碰工具、不碰面板，也不写 registry。
   */
  const offAgentTurnProbe = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/__probe/turn',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { expertId?: unknown; text?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const expertId = typeof body.expertId === 'string' ? body.expertId : ''
      const text = typeof body.text === 'string' && body.text !== '' ? body.text : '收到请回复“收到”'
      const rows = await readRegistry()
      const row = rows.find(item => item.name === expertId) ?? rows.find(item => item.sessionId === expertId)
      if (row === undefined) { sendJson(res, 404, { ok: false, error: 'expert-not-found' }); return }

      interface AgentFace {
        readonly id: string
        followup(message: unknown): void
        whenIdle(): Promise<void>
        readonly ctx: { inject(deps: readonly string[], apply: (scope: never) => void): unknown }
      }
      interface AgentsFace {
        resume(options: {
          resumeSessionId: string
          /** 没有它，回合会以 "has no provider/model" 立刻结束——探针第一版就是这么空手的。 */
          agentOptions?: { provider: string; model: string }
          setup?: (agentCtx: unknown) => void
        }): Promise<{ agent: AgentFace }>
        create(options: {
          sessionId: string
          agentOptions?: { provider: string; model: string }
          setup?: (agentCtx: unknown) => void
        }): Promise<{ agent: AgentFace }>
      }
      const agents = optionalService<AgentsFace>(ctx, 'agents')
      if (agents === undefined) { sendJson(res, 503, { ok: false, error: 'harness-unavailable' }); return }

      const steps: string[] = []
      const captured: { seq: string; role: string; text: string }[] = []
      /** Event types observed on the bus, for diagnosis only. */
      const seen: string[] = []
      const errors: string[] = []
      let agent: AgentFace | undefined
      let sessionId = row.sessionId

      /**
       * 装甲挂在这里，不是拿到句柄之后。
       * `CreateAgentOptions.setup` 的所有注册（scoped tools、prompt section、
       * restrict()、guard）都在 `agent/created` 与第一次 prompt 组装之前完成
       * （`packages/core/agent/src/index.ts:95-112`）。这是唯一没有裸奔窗口的位置。
       */
      const armourInSetup = (agentCtx: unknown): void => {
        {
          const scope = agentCtx as never
          const s = scope as unknown as {
            systemPrompt: { section(section: { name: string; order: number; text: string }): () => void; getSectionOrder(name: string): number }
            tools: {
              restrict(filter: { allow: readonly string[] }): () => void
              guard(guard: (execution: { readonly name: string }) => string | undefined): () => void
            }
          }
          s.systemPrompt.section({
            name: `factory:expert:${row.name}`,
            order: s.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),
            text: `你正在扮演「${row.name}」。用第一人称说话，一两句就够。`,
          })
          const allow = row.tools
          /**
           * 授予照 `grantTools` 的两拨逻辑：内置工具（web_search…）不能写进 allow，
           * 只能从宿主会话取定义、在本地 scope 注册副本。
           */
          if (allow.length > 0) {
            const handed = grantTools(s, allow, hostAgentForTools)
            steps.push(`hands:${handed.allowed.length}+${handed.builtin.length}${handed.missing.length > 0 ? ` missing:${handed.missing.join(',')}` : ''}`)
          }
          const handedAll = new Set(allow)
          s.tools.guard(execution => handedAll.has(execution.name) ? undefined : `专家「${row.name}」没有 ${execution.name} 的权限`)
          steps.push(`armour-applied:${row.name}`)
        }
      }

      try {
        agent = (await agents.resume({
          resumeSessionId: row.sessionId,
          agentOptions: { provider: currentModel().provider, model: currentModel().model },
          setup: armourInSetup as never,
        })).agent
        steps.push('resumed')
      } catch (error) {
        steps.push(`resume-failed:${String((error as Error)?.message ?? error).slice(0, 160)}`)
      }
      if (agent === undefined) {
        sessionId = `session-mozhi-turn-${Date.now().toString(36)}`
        try {
          agent = (await agents.create({
            sessionId,
            agentOptions: { provider: currentModel().provider, model: currentModel().model },
            setup: armourInSetup as never,
          })).agent
          steps.push('created')
        } catch (error) {
          sendJson(res, 500, { ok: false, error: 'create-failed', steps, detail: String((error as Error)?.message ?? error).slice(0, 300) })
          return
        }
      }

      /** 会话事件不在本插件的 Events 声明里，用结构类型接；拿不到就是没人监听，不猜。 */
      const bus = ctx as unknown as { on(event: string, listener: (...args: never[]) => void): () => void }
      const offEvent = bus.on('session/event', (session: { header?: { id?: string }; id?: string }, event: { type?: string; data?: unknown }) => {
        const id = session.header?.id ?? session.id
        // 诊断：先看这条总线上到底有哪些事件，再谈过滤。
        if (seen.length < 40) seen.push(`${String(id)}:${String(event.type)}`)
        if (id !== sessionId) return
        if (event.type !== 'assistant/message') return
        const data = event.data as { message?: { content?: readonly { type?: string; text?: string }[] }; content?: readonly { type?: string; text?: string }[] } | undefined
        const blocks = data?.message?.content ?? data?.content ?? []
        const said = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('')
        captured.push({ seq: 'assistant/message', role: 'assistant', text: said })
      })

      const bus2 = ctx as unknown as { on(event: string, listener: (...args: never[]) => void): () => void }
      const offError = bus2.on('agent/error', (payload: { agent?: { id?: string }; error?: unknown }) => {
        if (String(payload?.agent?.id) !== sessionId) return
        errors.push(String((payload?.error as Error)?.message ?? payload?.error ?? 'unknown'))
      })

      let messageShape = ''
      let idle = 'not-reached'
      try {
        const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
        messageShape = `id=${message.id} role=${message.role} source=${message.source.kind} blocks=${message.content.length}`
        agent.followup(message)
        steps.push('followup-accepted')
        await agent.whenIdle()
        idle = 'returned'
      } catch (error) {
        steps.push(`turn-failed:${String((error as Error)?.message ?? error).slice(0, 300)}`)
      } finally {
        try { offEvent(); offError() } catch { /* dispose is best-effort */ }
      }

      sendJson(res, 200, {
        ok: captured.length > 0,
        expert: row.name,
        sessionId,
        agentId: agent.id,
        messageShape,
        steps,
        whenIdle: idle,
        captured,
        seenEvents: seen,
        errors,
      })
    },
  })


  /**
   * 诊断（M57，只读）：模型到底收到了哪些工具。
   *
   * 两个视角各打一行：
   * - `agent/created`：agent 已存在，`definitions(agent)` 是 setup 之后该 agent 的视图；
   * - `session/event: request/header`：真正送进模型的那一次请求里的 tools schema。
   * 两行一比，就知道中间有没有第三层在过滤。
   */
  const toolFace = (): { definitions(scope?: unknown): readonly { readonly name: string }[] } | undefined =>
    optionalService<{ definitions(scope?: unknown): readonly { readonly name: string }[] }>(ctx, 'tools')
  const namesOf = (value: unknown): string[] => {
    if (!Array.isArray(value)) return []
    const out: string[] = []
    for (const item of value) {
      const entry = item as { name?: unknown; function?: { name?: unknown } }
      const name = typeof entry?.name === 'string' ? entry.name : typeof entry?.function?.name === 'string' ? entry.function.name : undefined
      if (name !== undefined) out.push(name)
    }
    return out
  }
  const busForProbe = ctx as unknown as { on(event: string, listener: (...args: never[]) => void): () => void }
  const offCreatedProbe = busForProbe.on('agent/created', (payload: { agent?: unknown }) => {
    try {
      const seen = toolDefs(toolFace(), payload?.agent).map(definition => definition.name) ?? []
      console.log(`${config.prefix} probe.agent-created tools=${JSON.stringify(seen)}`)
    } catch (error) {
      console.log(`${config.prefix} probe.agent-created failed=${String((error as Error)?.message ?? error)}`)
    }
  })
  const offHeaderProbe = busForProbe.on('session/event', (session: { header?: { id?: string }; id?: string }, event: { type?: string; data?: unknown }) => {
    if (event.type !== 'request/header') return
    try {
      const data = event.data as { header?: Record<string, unknown> } | undefined
      const header = data?.header ?? {}
      const keys = Object.keys(header)
      // 先把结构看清楚：工具 schema 在哪个键下面
      const found: string[] = []
      for (const key of keys) {
        const value = header[key]
        if (Array.isArray(value)) found.push(`${key}:array(${value.length})`)
        else if (value !== null && typeof value === 'object') found.push(`${key}:object{${Object.keys(value as object).join(',')}}`)
        else found.push(`${key}:${typeof value}`)
      }
      const direct = namesOf((header as { tools?: unknown }).tools)
      console.log(`${config.prefix} probe.request-header session=${String(session.header?.id ?? session.id)} shape=${JSON.stringify(found)} tools=${JSON.stringify(direct)}`)
    } catch (error) {
      console.log(`${config.prefix} probe.request-header failed=${String((error as Error)?.message ?? error)}`)
    }
  })


  /**
   * 只读探针（M59）：不经过模型，直接走一次工具管线。
   * 唯一目的：证明 tool-audit 到底有没有在写日志。
   */
  const offToolPipeProbe = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/__probe/tool',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const tools = optionalService<{
        execute(input: unknown): Promise<{ results?: readonly { isError?: boolean; error?: unknown }[] }>
      }>(ctx, 'tools')
      if (tools === undefined) { sendJson(res, 503, { ok: false, error: 'tools-unavailable' }); return }
      try {
        const controller = new AbortController()
        const out = await tools.execute({
          calls: [{ type: 'tool-call', callId: 'probe-m59', name: 'working_directory', arguments: {} }],
          signal: controller.signal,
        })
        sendJson(res, 200, { ok: true, results: (out.results ?? []).map(item => ({ isError: item.isError === true })) })
      } catch (error) {
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error).slice(0, 300) })
      }
    },
  })



  /**
   * 探针闸门：所有只读/测量入口只在非生产环境注册。
   * 之前它们只过 authorizeIndex（登录态），且 llm/stream 探针每个请求都尝试写温度——
   * 宿主一旦允许扩展，就会静默改写全站请求参数。这是必须关掉的口子。
   */
  // 法无授权不可为：默认关闭，必须显式 DSH_PROBES=on 才注册。
  const probesEnabled = process.env.DSH_PROBES === 'on' && process.env.NODE_ENV !== 'production'

  /**
   * V2 冻结探针：只往请求对象上写一个属性，看它是否被冻结。
   * 抛 TypeError = options 冻结，温度只能走 PR；不抛 = 中间件今天就能改温度。
   */
  const busFreeze = ctx as unknown as { on(event: string, listener: (...args: never[]) => void): () => void }
  /**
   * **探针只许看，不许动。**
   *
   * 踩过（2026-11-21 18:44）：这里原来真的往请求参数上写 `options.temperature = 0.7`，
   * 只为测"这个对象能不能写"。结果可写的那几次**真把她的 temperature 钉成了 0.7**——
   * 而她的温度本来是按情绪算的（`persona.ts:211`：0.25..1.2）。
   * 同一段对话里两次请求一个被改一个没改（`extensible` 时有时无），
   * 等于把实验条件中途换掉了：她自己前后语气的差异，分不清是情绪还是探针。
   *
   * 诊断可以影响速度，不能影响输入。所以改成**纯读**：只报告当前值和可写性。
   */
  const offFreezeProbe = probesEnabled ? busFreeze.on('llm/stream', (options: Record<string, unknown>, next: () => unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(options, 'temperature')
    const writable = descriptor === undefined
      ? (Object.isExtensible(options) ? 'absent+open' : 'absent+sealed')
      : descriptor.writable === false ? 'read-only' : 'writable'
    console.log(`${config.prefix} probe.llm-opts extensible=${Object.isExtensible(options)} temperature=${String(options.temperature)} writable=${writable}`)
    return next()
  }) : () => {}

  /** 诊断：任何 agent 错误都打出来，别让"empty reply"吞掉原因。 */
  const offAgentError = busFreeze.on('agent/error', (payload: { agent?: { id?: string }; error?: unknown }) => {
    console.log(`${config.prefix} agent.error agent=${String(payload?.agent?.id)} detail=${String((payload?.error as Error)?.message ?? payload?.error).slice(0, 240)}`)
  })

  /** 人格状态只读探针：看得到每个 agent 的疲急与将要使用的 maxTokens。 */
  const offPersonaState = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/persona/state',
    handler: async (_req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      sendJson(res, 200, {
        ok: true,
        personas: persona.personaSnapshot().map(row => ({
          agentId: row.agentId,
          tiredness: Number(row.state.bio.tiredness.toFixed(3)),
          fatigue: Number(row.state.bio.fatigue.toFixed(3)),
          pad: row.state.pad,
          params: persona.generationParams(row.state),
        })),
      })
    },
  })

  /**
   * 身体只读口：给面板看，也给将来接真机时标定用。
   *
   * 这里返回的是**身体的原样**（含激素张力、私有读数、没藏住的部分），
   * 不做任何美化。验收要看的是"她是不是真的在变"，不是好看。
   */
  /**
   * 手动逼她自己动一次（验收用，只在 probes 打开时可用）。
   *
   * 和反思那个口子同理：tick 默认半小时一次，验收一条"她出得了门吗"
   * 不该等半小时。这里只提前叫醒同一段 `selfAct`，不改它的任何判据。
   */
  const offActNow = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/companion/act',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      try {
        const done = await selfAct(name, '手动触发（验收）', 'self', true)
        sendJson(res, 200, { ok: true, name, acted: done })
      } catch (error) {
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error).slice(0, 120) })
      }
    },
  })

  /**
   * 手动让她想一次（验收用，只在 probes 打开时可用）。
   *
   * 为什么需要：反思默认一小时一次、还得攒够三件有分量的事，
   * 验收时要等一小时才能看到"欠账进没进素材"。这个口子只做一件事——
   * 把同一段 `reflectNow` 提前叫醒，不改变它的任何判据。
   */
  const offReflectNow = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/companion/reflect',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      try {
        const count = await reflectNow(name, '手动触发（验收）')
        sendJson(res, 200, { ok: true, name, count })
      } catch (error) {
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error).slice(0, 120) })
      }
    },
  })

  const offBodyState = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/body',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('expert') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'expert-required' }); return }
      const now = Date.now()
      const state = tickBody(await readBody(COMPANION_LIFE_ROOT, name, now), now)
      sendJson(res, 200, {
        ok: true,
        expert: name,
        updatedAt: state.updatedAt,
        physiology: state.physiology,
        hormones: state.hormones,
        pose: state.pose,
        clothing: state.clothing,
        refractoryUntil: state.refractoryUntil,
        lastOrgasmAt: state.lastOrgasmAt,
        reading: bodyReadingOf(state),
        observable: snapshotOf(state),
        satisfaction: satisfactionOf(state),
      })
    },
  })

  /** 测量用：把困意钉死（value=null 解除）。只为验证长度变化，不改产品默认。 */
  const offPersonaTired = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/persona/tiredness',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { value?: unknown; forceMaxTokens?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const raw = body.value
      const value = raw === null ? null : typeof raw === 'number' ? raw : Number.NaN
      if (value !== null && Number.isNaN(value)) { sendJson(res, 400, { ok: false, error: 'value-required' }); return }
      const forced = body.forceMaxTokens
      persona.setForcedMaxTokens(typeof forced === 'number' ? forced : null)
      persona.setDefaultTiredness(value)
      console.log(`${config.prefix} persona.tiredness override=${String(value)}`)
      // 立即重算已不可能（agent/request 每步现算），所以如实说"下一回合生效"。
      sendJson(res, 200, { ok: true, value, effective: 'next-turn', personas: persona.personaSnapshot().map(row => ({ agentId: row.agentId, tiredness: row.state.bio.tiredness })) })
    },
  })


  /**
   * 记忆召回（唯一一条链）：迁移 → 取 PAD → 3× 粗筛 → 终筛 → parts 断言。
   *
   * PAD 只来自真实状态（`peekPersona`）；查不到就用基线并如实标 `padSource: 'baseline'`，
   * 此时 `parts.affect` 必为 0。**这里不 stimulate**——那是测试逻辑。
   */
  const offMemoryRecall = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/recall',
    handler: async (req, res) => {
      // POST 用 JSON；GET 用查询参数（兼容旧的 ?q=&user=&sessionId=）。
      const url = new URL(req.url ?? '/', 'http://localhost')
      let body: {
        text?: unknown; limit?: unknown; agentId?: unknown; userHandle?: unknown; tenantId?: unknown
        /** 谁的记忆；缺省掌柜（历史默认），新调用方必须显式传——漏了就是跨人串台。 */
        entityId?: unknown
      }
      if (req.method === 'GET') {
        body = {
          text: url.searchParams.get('q') ?? '',
          userHandle: url.searchParams.get('user') ?? undefined,
          tenantId: tenantOf(url.searchParams.get('sessionId') ?? undefined) ?? undefined,
          limit: Number(url.searchParams.get('limit') ?? '') || undefined,
        }
      } else if (req.method === 'POST') {
        try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      } else {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') { sendJson(res, 400, { ok: false, error: 'text-required' }); return }
      /**
       * `userHandle` 必填，**没有默认用户**。
       *
       * 记忆是隐私数据：不传就"默认查某个人"是不可接受的——
       * 而且两个分支若各自默认（guest / zhang），同一份代码的行为会随部署环境变化。
       * 租户可以有默认（部署级），用户不行（数据归属）。
       */
      const userHandle = typeof body.userHandle === 'string' ? body.userHandle.trim() : ''
      if (userHandle === '') { sendJson(res, 400, { ok: false, error: 'user-required' }); return }
      const provider = shopkeeperProvider()
      if (provider === undefined) {
        // 没有 provider 就退回宫殿表——功能不丢，但**不再有第二条同路径路由**。
        const tables = await openPalace()
        if (tables === undefined) { sendJson(res, 503, { ok: false, error: 'memory-unavailable', detail: 'storageDomain is not mounted' }); return }
        const tenant = typeof body.tenantId === 'string' && body.tenantId !== '' ? body.tenantId : 'default'
        const results = await palaceRecall(tables, tenant, userHandle, text)
        sendJson(res, 200, { ok: true, provider: null, fallback: 'palace', padSource: 'baseline', coarseCount: results.length, results })
        return
      }
      const agentId = typeof body.agentId === 'string' ? body.agentId : ''
      // 只读窥视：查不到就 baseline，绝不顺手给这个 agent 种一条人格。
      const pad = persona.peekPersona(agentId)?.pad
      try {
        const result = await runRecallFlow({
          provider: provider as unknown as Parameters<typeof runRecallFlow>[0]['provider'],
          query: {
            tenantId: typeof body.tenantId === 'string' && body.tenantId !== '' ? body.tenantId : 'default',
            userHandle,
            /**
             * 谁的记忆。缺省是掌柜（历史调用方的默认），但**必须显式传**：
             * 漏了就等于"每个人都去查掌柜的记忆"，那是跨人串台。
             */
            entityId: typeof body.entityId === 'string' && body.entityId !== '' ? body.entityId : 'shopkeeper',
            text,
          },
          pad,
          now: Date.now(),
          limit: typeof body.limit === 'number' ? body.limit : 10,
        })
        console.log(`${config.prefix} memory.recall hits=${result.hits.length} coarse=${result.coarseCount} pad=${result.padSource}`)
        sendJson(res, 200, {
          ok: true,
          provider: SHOPKEEPER_PROVIDER,
          padSource: result.padSource,
          coarseCount: result.coarseCount,
          // `results` 与 `hits` 同内容：前者沿旧契约，后者是新名字。
          results: result.hits.map(hit => ({
            id: hit.id,
            kind: hit.kind,
            text: hit.text,
            at: hit.at,
            similarity: hit.similarity,
            score: hit.score,
            parts: hit.parts,
          })),
          hits: result.hits.map(hit => ({ id: hit.id, score: hit.score, parts: hit.parts })),
        })
      } catch (error) {
        console.log(`${config.prefix} memory.recall failed: ${String((error as Error)?.message ?? error)}`)
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * 原话层：老板说过的原句。
   *
   * 与 `/memory/recall` 分开是刻意的：召回问的是"我现在该想起什么"，
   * 这里是"我到底说过什么"。**后者没有摘要、没有打分、没有挑选**——
   * 一旦这里也开始"提炼"，就没有任何地方能查回原话了。
   */
  /**
   * 审计 / 复盘导出（issue #3）：`GET /copilot/audit/export?format=csv|json&limit=50`。
   * 只导 `auditBus.recent()` 的白名单字段（谁 / 何时 / 什么类型 / 结果 / 工具 / 来源 / 租户）；
   * 没挂 `auditBus` 就回空表（不编）。
   */
  const offAuditExport = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/audit/export',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json'
      const rawLimit = Number(url.searchParams.get('limit') ?? '')
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 50
      const bus = optionalService<{ recent?: (limit?: number) => readonly ActivityEntryFace[] | undefined }>(ctx, 'auditBus')
      const entries = bus?.recent?.(limit) ?? []
      const body = auditExport(entries, format)
      res.writeHead(200, {
        'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.${format}"`,
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      })
      res.end(body)
    },
  })
  ctx.effect(() => () => offAuditExport())

  const offRawList = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/raw',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const userHandle = (url.searchParams.get('user') ?? '').trim()
      if (userHandle === '') { sendJson(res, 400, { ok: false, error: 'user-required' }); return }
      const provider = shopkeeperProvider()
      if (provider?.provenance === undefined) {
        sendJson(res, 200, { ok: true, supported: false, detail: '这个记忆引擎不保存原话，只能读到结论' })
        return
      }
      const entityId = url.searchParams.get('entityId') ?? 'shopkeeper'
      const tenantId = tenantOf(url.searchParams.get('sessionId') ?? undefined) ?? 'default'
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? '') || 20))
      const events = await provider.provenance.recentRaw({ tenantId, userHandle, entityId }, limit)
      sendJson(res, 200, { ok: true, supported: true, entityId, tenantId, count: events.length, events })
    },
  })

  /**
   * 溯源：这条结论出自哪句话。
   *
   * 查不到就明说 `found: false`（可能是老记忆、或引擎不存原话）——
   * 绝不拿"最像的一条"冒名顶替，那是最难查的一种错。
   */
  const offProvenance = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/provenance',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const id = (url.searchParams.get('id') ?? '').trim()
      if (id === '') { sendJson(res, 400, { ok: false, error: 'id-required' }); return }
      const provider = shopkeeperProvider()
      if (provider?.provenance === undefined) {
        sendJson(res, 200, { ok: true, supported: false, found: false, detail: '这个记忆引擎不保存原话' })
        return
      }
      const event = await provider.provenance.provenanceOf(id)
      sendJson(res, 200, {
        ok: true, supported: true, id, found: event !== undefined,
        ...event === undefined ? {} : { event },
      })
    },
  })

  /**
   * 撤销一条提炼（结论走，原话留）。
   *
   * 与 `/memory/deposit` 里的"忘掉"不同：那是老板要求忘掉一件事，
   * 这是"这条结论提炼错了"。混成一个入口，就会出现"改一条错结论顺手烧掉原话"。
   */
  const offRevoke = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/revoke',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; user?: unknown; sessionId?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const userHandle = typeof body.user === 'string' ? body.user.trim() : ''
      if (id === '' || userHandle === '') { sendJson(res, 400, { ok: false, error: 'id-and-user-required' }); return }
      const provider = shopkeeperProvider()
      if (provider?.provenance === undefined) {
        sendJson(res, 200, { ok: true, supported: false, revoked: false })
        return
      }
      const tenantId = tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined) ?? 'default'
      const revoked = await provider.provenance.revoke(id, { tenantId, userHandle })
      console.log(`${config.prefix} memory.revoke id=${id} revoked=${String(revoked)}`)
      sendJson(res, 200, { ok: true, supported: true, revoked })
    },
  })


  /**
   * 让主会话里的 agent 也带上人格（V3 的"最后一米"）。
   *
   * 为什么挂在 `agent/created`：宿主自己造主会话的 agent，我们不参与它的创建；
   * 事件里拿到的是已经注册好的 agent，用它的 scoped ctx 挂 section 与 `agent/request`，
   * 效果与专家身上的完全一致（同一份 `attachPersona`）。
   *
   * 只影响**生成参数与提示词**，不碰工具、不碰权限、不碰会话。
   */
  const personaAttached = new Set<string>()
  const offAttachPersona = busFreeze.on('agent/created', (payload: { agent?: { id?: string; ctx?: unknown } }) => {
    const agent = payload?.agent
    const agentId = agent?.id
    if (agent === undefined || agentId === undefined || agent.ctx === undefined) return
    if (personaAttached.has(agentId)) return
    try {
      attachPersona(agent.ctx, agent, persona, String(agentId).includes('shopkeeper') ? { maxTokensFloor: 32768 } : {})
      attachShopkeeper(agent.ctx)
      if (hostAgentForTools === undefined) hostAgentForTools = agent
      void refreshShopkeeperMemory()
      personaAttached.add(agentId)
      console.log(`${config.prefix} persona.attached agent=${agentId}`)
    } catch (error) {
      console.log(`${config.prefix} persona.attach-failed agent=${agentId} detail=${String((error as Error)?.message ?? error)}`)
    }
  })


  /**
   * 给主会话的 agent 挂上「掌柜」这个身份——**脸和嘴得是同一个东西**。
   *
   * 之前店门口挂着掌柜的脸（hero 那一栏），但主输入框里说话的还是原生的工具 agent：
   * 用户看到的是「我姓墨，管这间店」，听到的却是「我由 deepseek-flash 驱动」。
   *
   * 这里只写身份与说话方式，不写能力清单、不提模型名。
   * 记忆不在这里编造：调用方显式配置了掌柜的用户（`DSH_SHOPKEEPER_USER`）才去读宫殿档案，
   * 否则就说"我还不认识你"——不猜、不借别人的记忆。
   */
  /**
   * 一个**未被我们收窄**的宿主 agent。
   *
   * 判断"这台机器装了哪些工具"必须看它：掌柜的 agent 被 restrict 到七样，
   * 拿它的可见表去判断，就会得出"这台机器没装上网"这种错话（真踩过）。
   */
  let hostAgentForTools: unknown

  const attachShopkeeper = (agentCtx: unknown): void => {
    const scope = agentCtx as {
      systemPrompt: { section(s: { name: string; order: number; text: string | (() => string) }): () => void; getSectionOrder(n: string): number }
    }
    /**
     * **顶掉默认身份段**，不是加一层。
     *
     * 宿主的默认身份是 `harness:identity`（order -1000）：
     * "You are an AI agent powered by DeepSeek Harness." 外加模型自述。
     * 我们以前只在 order 10200 处加一段人设，结果 agent 自己说得很清楚：
     * "底子还是编码代理，只是外面套了件掌柜的衣服。"
     *
     * scoped section 同名会**遮蔽** global 段，所以这里就用它的名字重写。
     */
    scope.systemPrompt.section({
      name: 'deployment:persona-prefix',
      order: scope.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: shopkeeperIdentityText(),
    })
    scope.systemPrompt.section({
      name: 'harness:identity',
      order: scope.systemPrompt.getSectionOrder('HARNESS_IDENTITY'),
      text: () => shopkeeperIdentityText(),
    })
    /**
     * 业务上下文：主会话里的掌柜与店里的掌柜**是同一个业务包**。
     *
     * 不挂的话，两处掌柜会逐渐说两种话——老板在门口听到的和在面板里听到的不一致，
     * 比"一个不一致"更伤：他会怀疑这店里有两个人。
     */
    scope.systemPrompt.section({
      name: 'ui-copilot:business',
      order: scope.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 2,
      text: () => SHOPKEEPER_PACK.context(shopFacts),
    })
  }

  /**
   * 掌柜的身份文案：两段（identity 与 persona-prefix）共用同一份。
   *
   * 人设来自**业务包**（`packs/shopkeeper.ts`），这里只补一件业务包不该知道的事：
   * 他的记忆里有没有这位老板。平台管"记住什么"，业务管"记着之后怎么说"。
   */
  function shopkeeperIdentityText(): string {
    return [
      SHOPKEEPER_PACK.persona,
      limitsPrompt([]),
      shopkeeperMemoryText === '' ? '你还不认识这位用户，第一次见面就照实说。' : `你记得这位用户的事：${shopkeeperMemoryText}。`,
    ].join('\n')
  }

  /**
   * 掌柜记得的事：只有部署方显式指定了用户才读，不猜、不借别人的档案。
   *
   * 预先取好放在变量里，因为 systemPrompt 的 text 是同步函数；每次挂载/定时刷新。
   * 读不到就保持空串——"不认识"是诚实答案，随便编一句不是。
   */
  let shopkeeperMemoryText = ''
  const refreshShopkeeperMemory = async (): Promise<void> => {
    /**
     * **默认关闭**。
     *
     * 之前它读宫殿里的演示数据，结果掌柜开口就是"张总那边化工产线数据的事我还记着"——
     * 那是测试种子数据，不是这位老板说过的话。把演示数据当成真记忆，比没有记忆糟得多。
     *
     * 现在的规则：只有部署方显式打开 `DSH_SHOPKEEPER_MEMORY=on` 且指名用户，
     * 才去读；否则一律"还不认识你"。等真正的身份接入（V4）再谈默认开启。
     */
    const optedIn = (process.env.DSH_SHOPKEEPER_MEMORY ?? '') === 'on'
    const configured = (process.env.DSH_SHOPKEEPER_USER ?? '').trim()
    if (!optedIn || configured === '') { shopkeeperMemoryText = ''; return }
    try {
      const tables = await openPalace()
      if (tables === undefined) return
      const profile = tables.profiles.get(userKey('default', configured))
      const topics = (profile?.interests ?? []).map(item => item.topic).slice(0, 5).join('、')
      shopkeeperMemoryText = [profile?.address, topics === '' ? '' : `在关心 ${topics}`].filter(Boolean).join('；')
      console.log(`${config.prefix} shopkeeper.memory user=${configured} chars=${shopkeeperMemoryText.length}`)
    } catch (error) {
      console.log(`${config.prefix} shopkeeper.memory failed=${String((error as Error)?.message ?? error)}`)
    }
  }
  void refreshShopkeeperMemory()


  /**
   * 实体名册：左侧列表里的"人"与"团队"。
   *
   * 左侧不是会话列表——是我要跟谁说话。会话只是这些人的对话记录。
   */
  const offEntities = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entities',
    handler: async (req, res) => {
      /**
       * 名册 = 自带的角色 + **这位老板请回来的人**。
       *
       * 少了后半段，左栏有他、中间和右边都不认他（点开是空的）。
       * 只并"我请来的"：货架上还没请的人不属于我，不该出现在我的名册里。
       */
      /**
       * **归一，不然"我的人"每次都是空的。**
       *
       * 2026-12-13 00:5x。老板说"左侧我的门客下面没看到侦察兵"，查出三层：
       *
       * 一、`staff.json` 的键是宿主生成的 `guest-xxxxx`，**清缓存就换一个**，
       *    她请回来的人下次全看不见。
       * 二、记忆那层早有归一（`whoOf`：空/owner/guest-* → 赵甲），门客这层没有。
       * 三、**这一段还自己直接读 `all[user]`**，连 `readStaff` 都没走——
       *    我把 `readStaff` 归一了，这里照样是空的。
       *
       * 三处一起修：这里先用 `whoOf` 归到人，再读；`readStaff/writeStaff` 也已归一。
       * 空 user 也走归一（空 → 赵甲），**不再是"没有 user 就没有门客"**。
       */
      const user = whoOf(new URL(req.url ?? '/', 'http://local').searchParams.get('user') ?? '')
      /**
       * **留一条"谁在问名册"的痕迹。**
       *
       * 2026-12-13 00:0x。老板让我自己去找门客列表的前端，我把
       * /path/to/mozi、/home/user/旧项目、全盘的 dart/py/js/ts/html 都搜过一遍，
       * 搜 `copilot/entities`、`rightPanel`、`staff/hire`、`shopfront`、`门客`、`作坊`
       * ——**没有一个前端在调这些接口**。
       *
       * 那它一定在别处（别的目录、别的机器、或者被打包进了某个我不认识的东西）。
       * 与其继续猜，不如让它自己说话：这行日志记下 referer 和 UA，
       * 她一点门客，我就知道那个页面从哪儿来。
       */
      console.log(`${config.prefix} entities.query user=${user || '(空)'}`
        + ` referer=${String(req.headers.referer ?? '-').slice(0, 80)}`
        + ` ua=${String(req.headers['user-agent'] ?? '-').slice(0, 60)}`)
      const mine: Entity[] = []
      {
        try {
          const all = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, { entityId?: string }[]>
          const rows = Array.isArray(all[user]) ? all[user] : []
          const shelf = await readRegistry().catch(() => [] as ExpertRecord[])
          for (const row of rows) {
            const id = typeof row.entityId === 'string' ? row.entityId : ''
            if (!id.startsWith('expert:')) continue
            const name = id.slice('expert:'.length)
            const record = shelf.find(item => item.name === name)
            if (record !== undefined) mine.push(expertEntity(record))
          }
        } catch (error) {
          console.log(`${config.prefix} entities.staff-failed user=${user}: ${String(error).slice(0, 100)}`)
        }
      }
      sendJson(res, 200, { ok: true, entities: [...entityRoster(), ...mine] })
    },
  })


  /**
   * 掌柜的店里的手：指货、开单、报价。
   *
   * 工具是**全局注册**、按名册白名单授权——所以注册在这里，只有掌柜的名字里带这三样，
   * 别人（律师/团队）就不可能拿到。这也是"手是平台给的、用不用是业务定的"的落点。
   */
  /**
   * 本机沙箱起不起得来。
   *
   * 为什么要探：`bash` 这件兵器在宿主里是**在沙箱里跑的**，沙箱起不来时
   * 它会返回 `SANDBOX_UNAVAILABLE`——授权再通也白搭。实测踩过：
   * `bwrap: setting up uid map: Permission denied`（受限环境里 user namespace 被禁）。
   *
   * 探一次就缓存：这是环境事实，不是每次请求都变的东西。
   */
  let sandboxVerdict: { ok: boolean; detail: string } | undefined
  const sandboxProbe = (): { ok: boolean; detail: string } => {
    if (sandboxVerdict !== undefined) return sandboxVerdict
    const probe = spawnSync('bwrap', ['--dev-bind', '/', '/', '--', 'true'], { timeout: 3000, encoding: 'utf8' })
    if (probe.error !== undefined) {
      sandboxVerdict = { ok: false, detail: `沙箱执行器起不来：${probe.error.message.slice(0, 80)}` }
    } else if (probe.status === 0) {
      sandboxVerdict = { ok: true, detail: '沙箱可用' }
    } else {
      const why = String(probe.stderr ?? '').trim().split('\n').pop() ?? `退出码 ${String(probe.status)}`
      sandboxVerdict = { ok: false, detail: `沙箱起不来：${why.slice(0, 90)}` }
    }
    console.log(`${config.prefix} sandbox.probe ok=${String(sandboxVerdict.ok)} detail=${sandboxVerdict.detail}`)
    return sandboxVerdict
  }

  /**
   * 角色包缓存：`packs/companions/<id>/`，按 id 找。
   *
   * 为什么缓存：每次说话都读盘太碎；包是静态数据，改了就重启。
   */
  const packCache = new Map<string, Awaited<ReturnType<typeof loadPack>>>()
  /**
   * 启动时把 `packs/companions/*` 全扫一遍，建"人名 → 包"的表。
   *
   * 为什么不能在 packFor 里按目录名找：目录叫 `huangrong`，人叫「黄蓉」——
   * 直接拿中文名拼路径会 `pack-missing`（实测就是这么漏的）。
   * 扫一遍、读每个 role.json 的 name，才是"换个人只换数据"该有的样子。
   */
  const packsByName = new Map<string, Awaited<ReturnType<typeof loadPack>>>()
  void (async () => {
    try {
      const { readdir } = await import('node:fs/promises')
      const base = dirname(fileURLToPath(import.meta.url))
      const roots = [
        join(base, '..', 'packs', 'companions'),
        join(base, '..', '..', 'packs', 'companions'),
      ]
      for (const root of roots) {
        let dirs: string[] = []
        try {
          dirs = (await readdir(root, { withFileTypes: true })).filter(row => row.isDirectory()).map(row => row.name)
        } catch { continue }
        for (const dir of dirs) {
          const pack = await loadPack(join(root, dir))
          if (pack === undefined) continue
          packsByName.set(pack.role.name, pack)
          console.log(`${config.prefix} companion.pack-ready id=${pack.role.id} name=${pack.role.name}`)
        }
        if (packsByName.size > 0) break
      }
    } catch (error) {
      console.log(`${config.prefix} companion.pack-scan-failed: ${String(error).slice(0, 100)}`)
    }
  })()

  /**
   * **真实的相处段数。**
   *
   * `packPersona` 里 `turns <= 1` 会追加一句"这是你们刚开始说话，别装作很熟"。
   * 原来四条路（主对话、自主动作、追问、反思）全写死 `turns: 1`——
   * 于是她聊了一百多轮，人设末尾还挂着"别装熟"，跟关系档位里那句"你们是熟"
   * 直接打架，演出来就是忽冷忽热。
   *
   * 至少要给 2：0 段和 1 段都算"刚认识"，这是 `packPersona` 自己的语义。
   */
  const turnsOf = (life: { readonly relations?: Record<string, { readonly stretches?: number }> }): number =>
    Math.max(2, life.relations?.owner?.stretches ?? 2)

  const packFor = async (name: string): Promise<Awaited<ReturnType<typeof loadPack>>> => {
    const id = name.trim().toLowerCase()
    /** 先按"人名"查（中文名也在表里）；再退回按目录名找。 */
    const byName = packsByName.get(name.trim())
    if (byName !== undefined) return byName
    if (packCache.has(id)) return packCache.get(id)
    const base = dirname(fileURLToPath(import.meta.url))
    /**
     * 两个可能的位置：仓库里的（开发时）和安装后的（插件根下）。
     * 都找一遍，找不到就是没有——不编一个包。
     */
    const candidates = [
      join(base, '..', 'packs', 'companions', id),
      join(base, '..', '..', 'packs', 'companions', id),
    ]
    let found: Awaited<ReturnType<typeof loadPack>>
    const tried: string[] = []
    for (const dir of candidates) {
      tried.push(dir)
      try {
        found = await loadPack(dir)
      } catch (error) {
        console.log(`${config.prefix} companion.pack-error id=${id} dir=${dir}: ${String(error).slice(0, 100)}`)
        found = undefined
      }
      if (found !== undefined) break
    }
    packCache.set(id, found)
    if (found !== undefined) {
      console.log(`${config.prefix} companion.pack-loaded id=${id}`)
    } else {
      // 没有包**要说出来**：不然"她为什么不像"永远查不到
      console.log(`${config.prefix} companion.pack-missing id=${id} tried=${tried.join('|')}`)
    }
    return found
  }

  /**
   * 导入的武功（外部真手艺）。启动时读一次目录：目录里有的才算，
   * 没有就是没有——不假装我们有那门手艺。
   */
  let importedSkills: readonly { id: string; name: string; when: string; needs: readonly string[] }[] = []
  void (async () => {
    const base = dirname(fileURLToPath(import.meta.url))
    const rows = await loadImportedSkills(join(base, '..', 'skills-imported'))
    registerSkills(rows)
    importedSkills = rows.map(row => ({ id: row.id, name: row.name, when: row.when, needs: row.needs }))
    if (rows.length > 0) console.log(`${config.prefix} skills.imported n=${rows.length} ${rows.map(row => row.id).join(',')}`)
  })()

  /**
   * 岗位工具：属于"某个岗位的职责"，不是"人身上的手"。
   *
   * 看、查、读、写、跑、上网——这些是手，谁都可以有；
   * 开单、查单、报价、请人、派活、带路——这些是店里那摊事，
   * 只有站在柜台后头的人才该拿着。陪人型拿着它们，说话就会往生意上拐。
   */
  /**
   * **内核工具：陪伴型不该有。**
   *
   * 踩过（2026-11-22 晚）：日志里 `assembled.builtin-tools agent=妲己
   * builtin=read,glob,grep,web_search,read_image`——她手里有读文件、跑 grep、上网搜索。
   * 与此同时 `team_task_create`、`working_directory` 被 guard 连拒两次，
   * 一轮对话触发了 **7 次** `agent/request`：她看得见这些手，就一直伸。
   *
   * 这不只是浪费算力。**手上有什么决定她会做什么**——
   * 一个在茶馆里坐着的人，不会突然想"让我 grep 一下这个目录"。
   * 外部角色扮演没有这一层（SillyTavern 的角色只有对话），
   * 我们的角色只需要**生活的手**：self_care / look_around / write_journal / go_out / keep_word。
   *
   * 留 `web_search` 也不留：她没有手机，也没有理由联网。
   */
  const HARNESS_HANDS = new Set([
    /**
     * **只剔"碰文件系统的手"。**
     *
     * 踩过的两次，方向相反，都是因为一刀切：
     * 1. 一开始全给——她手里有 read/grep/web_search，一轮对话伸七次手、六次被拒。
     * 2. 后来全剔——连 `web_search` 也剔了。于是老板问"让她上网"，
     *    注册表里明明写了 web_search，`setup` 的 visible 里却没有。
     *    **数据说要有，代码说不能有**，这是"数据驱动"的破绽。
     *
     * 现在分开看：
     *   read / glob / grep / write / edit / bash / working_directory / task / todo
     *     → **碰的是这个工作区**。她一个陪人说话的没有工作区，不该碰。
     *   web_search / read_image
     *     → **碰的是外面的世界**。查一件事、看一张图，是她真需要的，
     *       而且给不给由注册表决定（老板可以只给部分角色）。
     */
    'read', 'glob', 'grep', 'write', 'edit', 'bash',
    'working_directory', 'task', 'todo',
  ])
  /** 她自己的手之外，一样都不给。 */
  const ownHands = (tools: readonly string[]): string[] =>
    tools.filter(tool => !HARNESS_HANDS.has(tool))

  const BUSINESS_TOOLS = new Set([
    'shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote',
    'staff_hire', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
    'entity_handoff',
  ])

  /** 履历账本：一人四个整数，不参与任何自动奖惩。 */
  const resumes = new ResumeLedger(RESUMES_PATH)

  /** 陪伴型的心跳本与定时器（每人一个，幂等）。 */
  const companions = new CompanionBook(COMPANION_PATH)
  const companionTimers = new Map<string, ReturnType<typeof setInterval>>()
  /** 上次 Chroma 对账的时间（每个实体一个，十分钟一次）。 */
  const reconcileAt = new Map<string, number>()

  /**
   * 把一个会话绑到某个角色上（写进策略文档的 `sessions:` 映射）。
   *
   * 为什么要单独一个函数：**同一份约束要绑在每一具身体上**。
   * 出货造一具、对话又现场造一具，只绑前者就等于"用的时候没规矩"——踩过两次。
   * @param sessionId - 要绑的会话。
   * @param role - 角色名（可能是出厂时按勾选生成的专属角色）。
   * @returns 绑成功没有；失败不抛，由调用方决定怎么记日志。
   */
  const bindSessionRole = async (sessionId: string, role: string): Promise<boolean> => {
    const guard = optionalService<{
      rules(): RbacRulesFace
      rulesPath(): string
      evaluate?(document: RbacRulesFace | undefined, input: {
        role: string | undefined; toolName: string; args: unknown
      }): { kind: 'allow' | 'ask' | 'deny' }
    }>(ctx, 'rbacGuard')
    if (guard?.rulesPath === undefined) return false
    const path = guard.rulesPath()
    const before = guard.rules().sessions?.[sessionId]
    if (before === role) return true
    const deps: ApplyDeps = {
      path,
      read: () => readFile(path, 'utf8'),
      backup: text => writeBackup(path, text, config.backupKeep),
      write: text => writeAtomic(path, text),
      restore: async backupPath => { await writeAtomic(path, await readFile(backupPath, 'utf8')) },
      rules: () => guard.rules(),
      evaluate: (document, input) => guard.evaluate?.(document, input) ?? { kind: 'deny' },
      reloadTimeoutMs: config.reloadTimeoutMs,
      pollMs: config.reloadPollMs,
      sleep: ms => new Promise<void>(resolve => {
        const timer = setTimeout(resolve, ms)
        timer.unref?.()
      }),
      now: () => Date.now(),
    }
    const outcome = await applyPatchesToFile([{ op: 'bind-session', sessionId, role, before }], deps)
    return outcome.kind === 'applied'
  }

  /**
   * **每只工具伸手都留一笔**（2026-12-13，脉）。
   *
   * 为什么要包一层而不是在九个注册点各加一行：九个地方就是九次机会漏一处，
   * 而漏掉的那只工具，正好可能是"反复撞墙"的那只（那天是 `browser_click`）。
   * 包在这里，以后谁再加工具，自动进事件流，不需要记得埋点。
   *
   * 只包 `execute`，不碰 parameters/output：schema 校验、渲染、错误语义
   * 全按原样走。抛错照样抛，只是先记一笔再抛。
   */
  const pulsedDefinition = (definition: unknown): unknown => {
    const spec = definition as {
      name?: unknown
      execute?: (args: unknown, exec?: unknown) => Promise<unknown>
    }
    if (typeof spec?.name !== 'string' || typeof spec.execute !== 'function') return definition
    const name = spec.name
    const run = spec.execute.bind(spec)
    /** 2026-12-15 17:48 渐进式披露：里间可选工具（workshop_* / shop_memo）打 deferLoading + 进目录，先只靠 tool_search 查得到；核心工具常驻。 */
    /**
     * 2026-12-15 20:33 修：只把**鲁班里间那批**后置（shop_memo + workshop_list/read/search/capabilities/draft/stage/commit/rollback/recipe/tune/patch/run）。
     * 之前用 `name.startsWith('workshop_')` 把司墨的写作三只手（workshop_write/settle/recall）也误标成 deferLoading + 进了目录——
     * 司墨没有 tool_search，三只手会被藏到看不见（20:32 发现）。
     */
    const DEFERRED_TOOLS = new Set<string>([
      'shop_memo',
      'workshop_list', 'workshop_read', 'workshop_search', 'workshop_capabilities', 'workshop_draft',
      'workshop_stage', 'workshop_commit', 'workshop_rollback', 'workshop_recipe', 'workshop_tune',
      'workshop_patch', 'workshop_run', 'workshop_log', 'workshop_probe', 'workshop_restart',
    ])
    const deferred = DEFERRED_TOOLS.has(name)
    if (deferred) catalogAdd(spec as { name: string; description?: string; parameters?: unknown })
    return {
      ...spec,
      ...deferred ? { deferLoading: true } : {},
      execute: async (args: unknown, exec?: unknown): Promise<unknown> => {
        const started = Date.now()
        let argPreview = ''
        try { argPreview = JSON.stringify(args ?? {}).slice(0, 300) } catch { argPreview = '' }
        pulseHere('tool.call', name + (argPreview !== '' && argPreview !== '{}' ? ' ' + argPreview.slice(0, 120) : ''), { 'gen_ai.tool.name': name, args: argPreview })
        try {
          const out = await run(args, exec)
          const ms = Date.now() - started
          pulseHere('tool.result', `${name} 回来（${String(ms)}ms）`, { 'gen_ai.tool.name': name, 'duration.ms': ms })
          return out
        } catch (error) {
          const ms = Date.now() - started
          pulseHere('tool.result', `${name} 失败：${String((error as Error)?.message ?? error).slice(0, 80)}`, {
            'gen_ai.tool.name': name, 'duration.ms': ms, 'error.type': 'tool-error',
          })
          throw error
        }
      },
    }
  }
  const rawToolsFace = optionalService<{ register(definition: unknown): () => void }>(ctx, 'tools')
  const toolsFace = rawToolsFace === undefined
    ? undefined
    : { register: (definition: unknown): (() => void) => rawToolsFace.register(pulsedDefinition(definition)) }
  /**
   * 她自己的三只手：照顾自己、记日记、翻旧日记。
   *
   * 只交给陪伴型（白名单在名册上），干活型专家不挂——一个记账的不需要“去倒杯水”。
   * `entityOf` 是唯一的身份反查：agent 的会话号会因为她换身体而变，
   * 名字不会变，所以以名册里的名字为实体 id。
   */
  /**
   * **手边有什么，取决于人在哪儿。**
   *
   * 不是"能不能上网"的开关，是身体在什么地方：在茶馆，手边只有手机，
   * 查一句、记一行可以；坐一下午翻资料、摊开稿子改，得回屋里有那张桌子。
   * 这一条比任何提示词都硬——工具不在手上，她想做也做不了。
   */
  /**
   * **随身带着的手。**
   *
   * 2026-12-13 23:0x 老板："为什么屋子里的对话，把语音，送礼这些原本都有的通道弄没了。"
   *
   * 查了：屋里说话走的是 `handsFor(..., 'pocket')`，只留这张表里的工具；
   * 而 **`give_thing` 不在表里**——她在屋里递不出东西，而私聊那条路一直可以。
   * 这不是"没做"，是**分档时漏了一件**：把手里的东西递给人，本来就是随身的事。
   */
  const POCKET_HANDS = new Set([
    'send_to', 'web_search', 'write_journal', 'act', 'come_back', 'look_around', 'memory_recall', 'read_image',
    'give_thing',
  ])
  const handsFor = (base: readonly string[], hands: 'full' | 'pocket' | undefined): string[] =>
    hands === 'pocket' ? base.filter(tool => POCKET_HANDS.has(tool)) : [...base]

  /**
   * 她**知道**这世上有什么。</br>
   *
   * 依据只有两处：她自己说出口的话、别人写给她的信。
   * 不按"她应该知道"推——一个真实的人不会知道别人柜子里有什么。
   * @param who - 谁在看。
   * @returns 可见范围（谁 + 听说过的物件 id）。
   */
  const sightOf = async (who: string): Promise<{ readonly who: string; readonly knownIds: readonly string[] }> => {
    const things = await readWorld(COMPANION_LIFE_ROOT)
    if (things.length === 0) return { who, knownIds: [] }
    const said: string[] = []
    const letters = await readInbox(COMPANION_LIFE_ROOT, who).catch(() => [])
    for (const letter of letters) {
      /** 她收到的、她发出去的，都算"过过嘴"。 */
      if (letter.from === who || letter.to === who) said.push(letter.text)
    }
    const traces = await readTrace(COMPANION_LIFE_ROOT, who, 24 * 7, Date.now())
    for (const row of traces) {
      if (row.kind === 'speak' || row.kind === 'journal') said.push(row.summary)
    }
    const blob = said.join('\n')
    /** 信息视野闸门（§44.3 P1）：物件靠「她说过 / 信里提到」——凭据是 `said`。 */
    const knownIds = things
      .filter(thing => knownBy({ kind: 'thing', thing, said: blob }, who))
      .map(thing => thing.id)
    return { who, knownIds }
  }

  const companionTools: CompanionTools | undefined = toolsFace === undefined ? undefined : registerCompanionTools(
    { tools: toolsFace },
    {
      root: () => COMPANION_LIFE_ROOT,
      /**
       * **临时登记**：我们自己的回合循环手上没有 agent id，
       * 执行工具时借用这张表一次，执行完撤掉（`run` 里 finally 撤）。
       */
      /**
       * **打听：那地方的人怎么答她。**
       *
       * 知识不经由平台灌，经由"你问谁"——书铺老板懂刻本，卖热水的不懂。
       * 见 `companion-ask.ts` 的文件头（那是我们对老板那个问题的回答）。
       */
      askAtPlace: async input => answerAtPlace({
        asked: input.asked,
        place: input.place,
        stream: options => ctx.llm.stream({
          provider: currentModel().provider,
          model: currentModel().model,
          ...(options as Record<string, unknown>),
        } as never) as never,
      }),
      aliasAgent: (agentId: string, entityId: string) => {
        if (entityId === '') agentNames.delete(agentId)
        else agentNames.set(agentId, entityId)
      },
      entityOf: async (agentId: string) => {
        if (agentId === '') return undefined
        /**
         * **先查造 agent 那一刻的登记表。**
         *
         * 这是唯一不需要猜的来源：assemble 知道自己在给谁造手。
         * 会话号反查只是兜底——它依赖 `pairSessions` 写过盘，
         * 而 `/copilot/expert/say` 那条路从来不写。
         */
        const known = agentNames.get(agentId)
        if (known !== undefined) return known
        const rows = await readRegistry().catch(() => [] as ExpertRecord[])
        /**
         * 先认主会话，再认分段会话（跟某人的、自己待着的）。
         *
         * 踩过：只认主会话号，于是自主动作那一支的 agent 手上有工具、
         * 却个个报"没认出来你是谁"——她的 self_care 一次都没真正调用过，
         * 那些"（起身去倒了碗热水）"全是话。
         */
        const own = rows.find(row => row.sessionId === agentId)
        if (own !== undefined) return own.name
        const segmented = rows.find(row =>
          Object.values((row as { pairSessions?: Record<string, string> }).pairSessions ?? {}).includes(agentId))
        return segmented?.name
      },
      /**
       * 名册上的名字：发信前要确认对方真的存在，不许发给空气。
       *
       * **不按 purpose 过滤**——这是"实体平等"的第一处落地。
       * 踩过：只把陪伴型算进名册，于是黄蓉想回欧阳克一句，报"名册里没他这个人"，
       * 只能作罢。她要跟谁说话是她的判断，平台不该替她筛人。
       */
      roster: async () => {
        const rows = await readRegistry().catch(() => [] as ExpertRecord[])
        return rows.map(row => row.name)
      },
      sightline: sightOf,
      /**
       * **她自己长的那段**（2026-11-29）：`grow_self` 工具落盘的地方。
       * 出厂那段一个字不动，只往后加。
       */
      growPersona: growPersonaFor,
      /** **翻书**（2026-11-29）：世上有的书才读得到，没有就是没有。 */
      readBook: readBookFor,
      /**
       * **她的底子（出生值）**：从角色包里读 `traits`。
       *
       * 没配就给中不溜的默认——**不是所有角色都该有九个数**，
       * 但"学得快慢"必须由她自己决定，不能是我们写死的常数。
       */
      traits: async (who: string) => {
        const pack = await packFor(who).catch(() => undefined)
        const raw = (pack?.role as { traits?: unknown } | undefined)?.traits
        if (raw === null || typeof raw !== 'object') return PLAIN_TRAITS
        const row = raw as { temperament?: unknown; ability?: unknown }
        const num = (value: unknown, fallback: number): number =>
          (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback)
        const t = (row.temperament ?? {}) as Record<string, unknown>
        const a = (row.ability ?? {}) as Record<string, unknown>
        return {
          temperament: {
            openness: num(t.openness, 0.5),
            conscientiousness: num(t.conscientiousness, 0.5),
            extraversion: num(t.extraversion, 0.5),
            agreeableness: num(t.agreeableness, 0.5),
            neuroticism: num(t.neuroticism, 0.5),
            honesty: num(t.honesty, 0.5),
          },
          ability: {
            wit: num(a.wit, 0.5),
            handiness: num(a.handiness, 0.5),
            empathy: num(a.empathy, 0.5),
          },
        }
      },
    },
  )
  /**
   * 没有工具服务就没有手——这时**不注册**，也不要假装注册了。
   * 测试里的假宿主就是这样：少一个服务，掌柜退化成"只能说话"的版本，而不是崩掉。
   */
  /**
   * 里间只读手（P1，2026-12-15 15:38）：看文档/读源码/搜源码/能力现查。
   * 注意：这些手挂在全局工具表里，只有鲁班的白名单里有它们（entities.ts）。
   */
  if (toolsFace !== undefined) {
    registerWorkshopDraftTool({ tools: toolsFace as never })
    registerWorkshopWriteTools({ tools: toolsFace as never })
    registerWorkshopRecipeTool({ tools: toolsFace as never })
    registerWorkshopTuneTool({ tools: toolsFace as never })
    registerWorkshopCodeTools({ tools: toolsFace as never })
    registerWorkshopObserveTools({ tools: toolsFace as never })
    /**
     * **搜得到的，必须是这个 scope 真能用的。**
     *
     * 目录是全局的（含写作岗的 workshop_write / workshop_settle / workshop_recall），
     * 而手面按人、按店面/里间、按自关名单过滤。不滤一遍：鲁班在里间搜到三只写作手，
     * 一伸手就是"这只手不在你身上"；店面/里间一切，这一轮还会搜到刚收起的手。
     * 认不出说话的人（没 agent / 名册里没有）就**不滤**——宁可照旧，也不误伤。
     */
    const handsForAgent = (exec: unknown): ReadonlySet<string> | undefined => {
      const id = (exec as { agent?: { id?: unknown } } | undefined)?.agent?.id
      if (typeof id !== 'string' || id === '') return undefined
      const name = agentNames.get(id)
      if (name === undefined) return undefined
      const entity = entityRoster().find(row => row.name === name || row.id === name)
      return entity === undefined ? undefined : new Set(entity.tools)
    }
    /** 渐进式工具披露入口（2026-12-15 17:48）：查后置工具目录，拿到它们的参数说明。 */
    toolsFace.register({
      name: 'tool_search',
      description: '**先用它、再伸手**：除了手上常驻的几只手，还有一批后置工具（里间查文档/源码、写规格草稿、暂存提交手艺、配方账、源码施工、短期状态等）。用一句话说你想要什么能力，它会把匹配工具的名字、用途和参数 schema 找回来。',
      parameters: {
        query: { type: 'string', required: true, description: '你需要什么能力（例如"读源码""跑测试""记短期状态""看配方账"）' },
        limit: { type: 'number', description: '最多几条（默认 6）' },
      },
      output: {
        schema: { type: 'object', additionalProperties: false, required: ['ok', 'tools', 'names'], properties: { ok: { type: 'boolean' }, names: { type: 'array', items: { type: 'string' } }, tools: { type: 'array', items: { type: 'object', additionalProperties: true } }, hint: { type: 'string' } } },
        render: (_a: unknown, v: unknown) => {
          const row = v as { tools?: readonly { name: string; description: string; parameters: unknown }[]; hint?: string }
          const tools = row.tools ?? []
          if (tools.length === 0) return [{ type: 'text', text: row.hint ?? '没有匹配的后置工具，换个说法再搜。' }]
          return [{ type: 'text', text: tools.map(t => `${t.name}：${t.description} ｜ 参数：${JSON.stringify(t.parameters)}`).join('\n').slice(0, 6000) }]
        },
      },
      async execute(args: unknown, exec?: unknown): Promise<unknown> {
        const input = (args ?? {}) as { query?: string; limit?: number }
        const limit = Math.max(1, Math.min(20, Number.isFinite(input.limit) ? Math.floor(input.limit as number) : 6))
        const hands = handsForAgent(exec)
        const reachable = (name: string): boolean => hands === undefined || hands.has(name)
        const hits = catalogSearch(String(input.query ?? ''), 50).filter(h => reachable(h.name)).slice(0, limit)
        const all = catalogNames().filter(reachable)
        return {
          ok: true,
          names: hits.map(h => h.name),
          tools: hits.map(h => ({ name: h.name, description: h.description, parameters: h.parameters })),
          ...(hits.length === 0 ? { hint: all.length === 0 ? '当前手面没有可用的后置工具。' : `没搜到。当前可用的后置工具共 ${all.length} 个：${all.join('、')}` } : {}),
        }
      },
    } as never)
    registerWorkshopTools({ tools: toolsFace as never }, {
      roots: [],
      capabilities: async () => {
        const providers = optionalService<{ list(): readonly { name?: string }[] }>(ctx, 'memoryProviders')?.list() ?? []
        const experts = await readRegistry().catch(() => [] as ExpertRecord[])
        const orders = (await readOrders().catch(() => [])).filter(row => row.status !== 'done')
        return {
          base: 'dsh-v0.3.0-rc.2',
          toolsVisible: toolDefs(toolsFace as never).map(tool => tool.name),
          memoryProviders: providers.map(p => p?.name ?? '?'),
          shelf: experts.map(row => ({ name: row.name, role: row.roleId, hands: row.tools.length })),
          pendingOrders: orders.map(row => ({ id: row.id, want: row.want, status: row.status })),
        }
      },
    })
  }

  const shopTools = toolsFace === undefined ? undefined : registerShopTools({ tools: toolsFace }, {
    listShelf: async () => (await readRegistry()).map(row => ({
      name: row.name,
      role: row.roleId,
      hands: row.tools.length,
    })),
    workshop: async () => ({
      roles: 0,
      engines: optionalService<{ list(): readonly unknown[] }>(ctx, 'memoryProviders')?.list().length ?? 0,
    }),
    findEntity: name => {
      const roster = entityRoster()
      /**
       * 名字对不上是常态：货架上叫「财务审计」，名册里叫「财务」。
       * 先精确、再双向包含（"财务审计" 包含 "财务" → 命中），
       * 都对不上就不猜——宁可指不过去，也不要指错人。
       */
      const exact = roster.find(entity => entity.name === name)
      if (exact !== undefined) return { id: exact.id, name: exact.name }
      const loose = roster.find(entity => name.includes(entity.name) || entity.name.includes(name))
      return loose === undefined ? undefined : { id: loose.id, name: loose.name }
    },
    hire: async (entityId, kind, agentId) => {
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
      const at = scope.indexOf('::')
      const who = at < 0 ? 'anon' : scope.slice(at + 2)
      const rows = await readStaff(who)
      if (rows.some(row => row.entityId === entityId)) return false
      await writeStaff(who, [...rows, { entityId, kind, since: Date.now() }])
      console.log(`${config.prefix} staff.hire-by-agent user=${who} entity=${entityId} kind=${kind}`)
      return true
    },
    /**
     * 辞人：`hire` 的反向（2026-11-29）。
     *
     * 按**显示名**匹配而不是按 id，因为门下有三种东西：
     *  1. 名册自带的（`lawyer`）→ `entityById` 能拿到名字；
     *  2. 货架上造的（`expert:欧阳克`）→ 去掉前缀就是名；
     *  3. **孤儿**：货架上已经删了、门下还挂着（`expert:妲己` 但 experts.json 里没有了）。
     * 第 3 种按 id 删不掉——工具根本拿不到它的 id，只能从老板嘴里听到名字。
     * 所以这里一律按名匹配，孤儿也能清。
     */
    dismiss: async (name, agentId) => {
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
      const at = scope.indexOf('::')
      const who = at < 0 ? 'anon' : scope.slice(at + 2)
      const rows = await readStaff(who)
      const shownOf = (id: string): string =>
        entityById(id)?.name ?? (id.startsWith('expert:') ? id.slice('expert:'.length) : id)
      // 先精确、再双向包含（与 findEntity 同一套口径：宁可说不认识，也不删错人）
      const hit = rows.find(row => shownOf(row.entityId) === name)
        ?? rows.find(row => {
          const shown = shownOf(row.entityId)
          return shown.includes(name) || name.includes(shown)
        })
      if (hit === undefined) return undefined
      const gone = shownOf(hit.entityId)
      await writeStaff(who, rows.filter(row => row.entityId !== hit.entityId))
      console.log(`${config.prefix} staff.dismiss user=${who} entity=${hit.entityId} name=${gone}`)
      return gone
    },
    speakerOf: agentId => {
      // scopeKey 就是 `实体::老板`：从它身上取说话人，单据才不会记错主
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
      const at = scope.indexOf('::')
      return at < 0 ? '' : scope.slice(at + 2)
    },
    /** 干活的是谁：scopeKey 的前半（`实体::老板`）。 */
    entityOf: agentId => {
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
      const at = scope.indexOf('::')
      return at < 0 ? '' : scope.slice(0, at)
    },
    noteFact: (entity, key) => { void resumes.bump(entity, key) },
    noteRecommendation: (name, agentId) => {
      /**
       * 推荐过谁要记住：下次别重复推同一个人。
       *
       * 按 agent 归到实体上：工具只知道自己在哪个 agent 里跑，不知道名册的 id。
       */
      // 键就是 `实体::老板`，直接拿它当 scope（工具的 agent 只属于一个 scope）
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0]
      if (scope === undefined) return
      const rows = entityRecommended.get(scope) ?? []
      if (!rows.includes(name)) rows.push(name)
      entityRecommended.set(scope, rows.slice(-6))
      console.log(`${config.prefix} shop.recommend scope=${scope} name=${name}`)
    },
  })

  /**
   * **写作线的手**（2026-11-30）。
   *
   * 与店里那几只是两条线：掌柜的手改界面，司墨的手查书。
   * 通道在这里开一次、整个进程共用；连不上就是 `ready:false`，
   * 工具会照实说"未检查"，不会用空结果冒充"没问题"。
   */
  const writingDeps: { pg: Awaited<ReturnType<typeof openPg>>; graph: ReturnType<typeof openGraph> } = {
    pg: { ready: false, why: '尚未初始化' },
    graph: { ready: false, why: '尚未初始化' },
  }
  let writingDisposed = false
  let closeWritingPg: (() => Promise<void>) | undefined
  ctx.effect(() => () => {
    writingDisposed = true
    const close = closeWritingPg
    closeWritingPg = undefined
    if (close !== undefined) void close().catch(() => undefined)
  })
  if (toolsFace !== undefined) {
    void (async () => {
      const pg = await openPg()
      if (writingDisposed) {
        if (pg.ready) await pg.close().catch(() => undefined)
        return
      }
      writingDeps.pg = pg
      if (pg.ready) closeWritingPg = pg.close
      writingDeps.graph = openGraph()
      console.log(`[ui-copilot] 司墨通道 pg=${writingDeps.pg.ready ? 'ok' : 'off'} graph=${writingDeps.graph.ready ? 'ok' : 'off'}`)
    })()
    registerWritingTools({ tools: toolsFace as never }, {
      get pg() { return writingDeps.pg },
      get graph() { return writingDeps.graph },
    } as never)
  }

  /**
   * **侦察兵的手：判一条活。**
   *
   * 2026-12-12。老板要的是一个门客——她把话贴给"侦察兵"，它给判断。
   * 但判断本身**不该花 token**：判据是写死的（见 `prospect.ts`），
   * 这里只是一只手，把规则跑一遍，模型负责转述。
   *
   * 这样做的道理跟她说的那句一样："并不是所有的动作都要调 llm。"
   * 她点门客、贴一段话，模型只花一轮，判据永远一致。
   */
  /**
   * **浏览器的手：开、读、点、填、滚。**
   *
   * 老板 12-12 22:5x："根据我给侦察兵的指令，可以登陆任何网站。"
   * 又说 23:0x："这个所谓'搜每天填表'应该可以是一个灵活的任务反馈表，
   * 也就是说不能把表定死。"
   *
   * 所以这五只手**不预设任务**：开哪个网址、点哪个字、填什么，全由它当时决定；
   * 交回来的也只有 `did`（一句话）+ `rows`（这件事的结果，键值对自己定）。
   *
   * 开网站交回「停在登录页」，搜东西交回「12 条 + 前三条标题」，
   * 读正文交回「作者、时间、摘要」——**三件事三种表**，没有一个固定 schema。
   */
  if (toolsFace !== undefined) {
    const reportShape = {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'did'],
      properties: {
        ok: { type: 'boolean', description: '做成了没有' },
        did: { type: 'string', description: '一句话说清楚干了什么（人话）' },
        at: { type: 'string', description: '现在停在哪个地址' },
        note: { type: 'string', description: '有什么该多说的（被拦了、要登录才能看全文…）' },
        why: { type: 'string', description: '没做成的话，卡在哪' },
        rows: {
          type: 'array',
          description: '这件事的结果。键名由你自己定——搜东西就写标题/作者/赞，读正文就写作者/时间/摘要。',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['key', 'value'],
            properties: { key: { type: 'string' }, value: { type: 'string' } },
          },
        },
      },
    } as const
    const textOut = (pick: string) => ({
      schema: reportShape,
      render: (_args: unknown, value: unknown) => {
        const v = value as { did?: string; rows?: { key: string; value: string }[]; note?: string; why?: string }
        const lines = [v.did ?? '']
        for (const row of v.rows ?? []) lines.push(`  ${row.key}：${row.value}`)
        if (v.note) lines.push(`（${v.note}）`)
        if (v.why) lines.push(`卡在：${v.why}`)
        return [{ type: 'text', text: `${pick}\n${lines.filter(Boolean).join('\n')}` }]
      },
    })

    toolsFace.register({
      name: 'browser_open',
      description: '打开一个网址（任何网站）。打开后可以用 browser_read 看页面上有什么。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['url'],
        properties: { url: { type: 'string', description: '完整网址，或不带 https:// 的域名' } },
      },
      output: textOut('已打开'),
      execute: async (args: unknown) => {
        const raw = String((args as { url?: unknown }).url ?? '').trim()
        if (raw === '') return { ok: false, did: '没给网址', why: 'url 是空的' }
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
        const shot = await snapshot(url)
        return {
          ok: true, did: `打开了 ${url}`, at: shot.url,
          rows: [
            { key: '标题', value: shot.title },
            { key: '登录', value: shot.loggedIn ? '已登录' : '未登录' },
          ],
          ...(shot.text.includes('安全限制') ? { note: '被风控拦了（页面上写着安全限制）' } : {}),
        }
      },
    })

    toolsFace.register({
      name: 'browser_read',
      description: '读当前页面：标题、正文、能点的链接、能填的输入框、按钮。'
        + '不确定下一步点什么、填哪个框的时候，先调它。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: textOut('读到了'),
      execute: async () => {
        const page = await readPage()
        return {
          ok: true, did: `读了 ${page.url}`, at: page.url,
          rows: [
            { key: '标题', value: page.title },
            { key: '正文', value: page.text.slice(0, 400) },
            { key: '能点的', value: page.buttons.slice(0, 8).join(' / ') || '（没找到按钮）' },
            { key: '能填的', value: page.inputs.map(i => `${i.hint || '(无提示)'}【${i.kind}】`).join(' / ') || '（没有输入框）' },
          ],
        }
      },
    })

    toolsFace.register({
      name: 'browser_click',
      description: '按文字点一下页面上的东西（链接/按钮）。文字要跟页面上写的一样。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['text'],
        properties: { text: { type: 'string', description: '要点的那个元素上的文字' } },
      },
      output: textOut('点了'),
      execute: async (args: unknown) => clickText(String((args as { text?: unknown }).text ?? '')),
    })

    toolsFace.register({
      name: 'browser_fill',
      description: '往输入框里填字。hint 写输入框的提示文字（placeholder）；对不上就填第一个输入框。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['value'],
        properties: {
          hint: { type: 'string', description: '输入框的提示文字，用来认是哪一个' },
          value: { type: 'string', description: '要填的内容' },
        },
      },
      output: textOut('填了'),
      execute: async (args: unknown) => {
        const a = args as { hint?: unknown; value?: unknown }
        return fillInput(String(a.hint ?? ''), String(a.value ?? ''))
      },
    })

    toolsFace.register({
      name: 'browser_scroll',
      description: '往下滚几屏。列表页加载更多、看长文章时用。',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: { times: { type: 'number', description: '滚几屏，默认 1' } },
      },
      output: textOut('滚了'),
      execute: async (args: unknown) => scrollPage(Number((args as { times?: unknown }).times ?? 1)),
    })

    toolsFace.register({
      name: 'browser_look',
      description: '看一眼当前页面**画面上写着什么**（截图交给会看图的模型读）。'
        + 'browser_read 读的是 DOM——碰上虚拟列表、图片卡片、canvas 渲染，DOM 里是空的；'
        + '这时候用这一只，它读的是画面。',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: {
          question: { type: 'string', description: '你想从这张图上知道什么。不传就是"把画面上能看见的内容念一遍"。' },
        },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false, required: ['ok', 'did'],
          properties: {
            ok: { type: 'boolean' },
            did: { type: 'string' },
            at: { type: 'string' },
            saw: { type: 'string', description: '画面上有什么（模型读出来的）' },
            why: { type: 'string' },
          },
        },
        render: (_args: unknown, value: unknown) => {
          const v = value as { ok?: boolean; did?: string; saw?: string; why?: string }
          const text = v.ok === false
            ? `${v.did ?? '没看成'}${v.why ? `（${v.why}）` : ''}`
            : `${v.did ?? ''}\n${v.saw ?? ''}`
          return [{ type: 'text', text }]
        },
      },
      execute: async (args: unknown) => {
        const question = String((args as { question?: unknown }).question ?? '').trim()
        let shot: Awaited<ReturnType<typeof snapshotBytes>>
        try {
          shot = await snapshotBytes()
        } catch (error) {
          return { ok: false, did: '截不到图', why: String((error as Error)?.message ?? error).slice(0, 200) }
        }
        /**
         * 图要走 attachments 服务存一下再递进去——直接塞 base64 给 llm.stream 是不收的。
         * 存不上就如实说"看不了"，别拿文字瞎猜。
         */
        const store = (ctx as { get?: (name: string) => unknown }).get?.('attachments') as
          { saveImages?: (inputs: readonly { data: Uint8Array; mediaType: string; name?: string }[]) => Promise<readonly unknown[]> } | undefined
        if (store?.saveImages === undefined) return { ok: false, did: '这台机器没有存图的服务', why: 'attachments 没挂上' }
        const saved = await store.saveImages([{ data: shot.bytes, mediaType: shot.mime, name: 'page.jpg' }]).catch(() => [])
        const attachment = saved[0]
        if (attachment === undefined) return { ok: false, did: '图存不进去', why: 'saveImages 返回空' }

        const ask = question === ''
          ? '把这张网页截图里能看见的内容念一遍：标题、列表条目、按钮、提示语。看不清就说看不清，不要猜。'
          : question
        let saw = ''
        try {
          for await (const chunk of ctx.llm.stream({
            provider: currentModel().provider,
            model: currentModel().model,
            messages: [
              { role: 'user', content: [{ type: 'text', text: ask }, { type: 'image', attachment }] },
            ],
          } as never)) {
            const typed = chunk as { type?: string; text?: string }
            if (typed.type === 'text-delta' && typeof typed.text === 'string') saw += typed.text
          }
        } catch (error) {
          return { ok: false, did: '图递进去了但模型没读出来', why: String((error as Error)?.message ?? error).slice(0, 200) }
        }
        return {
          ok: true,
          did: `看了一眼 ${shot.url}`,
          at: shot.url,
          saw: saw.trim().slice(0, 2000) || '（画面上没读出东西）',
        }
      },
    })

    /**
     * **搜一次，直接给结构化列表。**
     *
     * 2026-12-13 早上老板："我是要让我们打造的侦察兵有这个能力。为什么他现在跟个残废一样？"
     *
     * 查下来他傻在四处，全是我没给他：
     *   1. 他要自己猜平台入口（`search_result_ai` 会被弹回首页，`search_result` 才是对的）
     *   2. `browser_read` 给他 8000 字黏在一起的文本，让他自己拆标题/作者/赞
     *   3. 他不知道"被弹回首页"长什么样，所以一直傻试
     *   4. "最火的"要加排序参数，他猜不到
     *
     * 这一只把四件都收进来。**他只要说"搜什么"，剩下的不用他操心。**
     */
    toolsFace.register({
      name: 'xhs_search',
      description: '在小红书搜一次，直接返回结构化列表：标题、作者、日期、赞数、链接。'
        + '要"最火的"就传 sort=hot。**别自己拼搜索页网址**——AI 搜索页会被弹回首页，这个工具用对的那个入口。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['keyword'],
        properties: {
          keyword: { type: 'string', description: '搜什么' },
          sort: { type: 'string', description: 'hot=按赞数排（看最火的），new=最新，不传=综合' },
        },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false, required: ['ok', 'did'],
          properties: {
            ok: { type: 'boolean' },
            did: { type: 'string' },
            at: { type: 'string' },
            count: { type: 'number', description: '搜到几条' },
            note: { type: 'string', description: '有什么该多说的（被弹回首页、没加载完…）' },
            rows: {
              type: 'array',
              description: '每条笔记',
              items: {
                type: 'object', additionalProperties: false,
                required: ['key', 'value'],
                properties: { key: { type: 'string' }, value: { type: 'string' } },
              },
            },
          },
        },
        render: (_args: unknown, value: unknown) => {
          const v = value as { did?: string; count?: number; note?: string; rows?: { key: string; value: string }[] }
          const lines = [v.did ?? '']
          for (const row of v.rows ?? []) lines.push(`  ${row.key}：${row.value}`)
          if (v.note) lines.push(`（${v.note}）`)
          return [{ type: 'text', text: lines.filter(Boolean).join('\n') }]
        },
      },
      execute: async (args: unknown) => {
        const a = args as { keyword?: unknown; sort?: unknown }
        const keyword = String(a.keyword ?? '').trim()
        if (keyword === '') return { ok: false, did: '没给关键词' }
        const sortRaw = String(a.sort ?? '').trim()
        const sort = sortRaw === 'hot' ? 'hot' : sortRaw === 'new' ? 'new' : 'default'
        const out = await searchNotes(keyword, sort)
        if (out.notes.length === 0) {
          return { ok: false, did: `搜「${keyword}」没拿到列表`, at: out.url, ...(out.note === undefined ? {} : { note: out.note }) }
        }
        return {
          ok: true,
          did: `搜「${keyword}」拿到 ${String(out.notes.length)} 条${sort === 'hot' ? '（按赞数排）' : ''}`,
          at: out.url,
          count: out.notes.length,
          rows: out.notes.map((note, i) => ({
            key: `${String(i + 1)}. ${note.title}`,
            value: `${note.author || '(作者没读到)'} · ${note.when || '(日期没读到)'} · ${note.likes || '(赞数没读到)'} · ${note.href}`,
          })),
          ...(out.note === undefined ? {} : { note: out.note }),
        }
      },
    })

    toolsFace.register({
      name: 'browser_press',
      description: '按一个键。搜索框填完字要按 Enter 才有结果——很多搜索框只认回车，不认点击。'
        + '支持 Enter / Tab / Escape / Backspace / 方向键，或者单个字符。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['key'],
        properties: { key: { type: 'string', description: '键名，比如 Enter' } },
      },
      output: textOut('按了'),
      execute: async (args: unknown) => pressKey(String((args as { key?: unknown }).key ?? '')),
    })

    toolsFace.register({
      name: 'prospect_judge',
      description: '判一段（或几条）别人说的话值不值得回。纯规则，秒出。'
        + '返回每条的结论（值得回/再看看/别碰）、判据、以及"第一句该问什么"。'
        + '多条之间用单独一行 --- 分隔。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string', description: '别人说的话，原样贴进来。多条用 --- 分隔。' },
        },
      },
      /**
       * **必须返回对象，不能返回字符串。**
       *
       * 踩过（2026-12-12 23:3x）：第一版 `execute` 直接 `return lines.join()`，
       * 宿主当场拒了：
       *
       *     tool "prospect_judge" returned invalid output: "value" must be an object
       *
       * 侦察兵照实转述"工具本身返回格式有问题"——听起来像工具坏了，
       * 其实是我 schema 写的是 object、给的却是 string。
       */
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['brief', 'verdicts'],
          properties: {
            brief: { type: 'string', description: '一段话总结，给模型念的' },
            verdicts: {
              type: 'array',
              description: '每条的判定',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['verdict', 'kind', 'why', 'ask'],
                properties: {
                  verdict: { type: 'string' },
                  kind: { type: 'string' },
                  stop: { type: 'string' },
                  why: { type: 'array', items: { type: 'string' } },
                  ask: { type: 'string' },
                },
              },
            },
          },
        },
        render: (_args: unknown, value: unknown) => {
          const out = value as { brief?: unknown }
          return [{ type: 'text', text: typeof out.brief === 'string' ? out.brief : JSON.stringify(value) }]
        },
      },
      execute: async (args: unknown) => {
        const input = args as { text?: unknown }
        const text = typeof input.text === 'string' ? input.text : ''
        if (text.trim() === '') return { brief: '没有内容。', verdicts: [] }
        const items = judgeMany(text)
        if (items.length === 0) return { brief: '没切出条目。', verdicts: [] }
        void appendLeads(items).catch(() => undefined)
        const lines = items.map((one, index) => {
          const head = `${String(index + 1)}. ${one.result.mark} ${one.result.verdict}（${one.result.kindName}）`
          if (one.result.stop !== null) return `${head}\n   不碰：${one.result.stop}`
          const why = one.result.why.map(one => `   · ${one}`).join('\n')
          return `${head}\n${why}\n   第一句问：${one.result.ask}`
        })
        return {
          brief: lines.join('\n\n'),
          verdicts: items.map(one => ({
            verdict: one.result.verdict,
            kind: one.result.kindName,
            ...(one.result.stop === null ? {} : { stop: one.result.stop }),
            why: [...one.result.why],
            ask: one.result.ask,
          })),
        }
      },
    })
  }

  /**
   * 跟选中的实体说话（中间对话区）。
   *
   * 与专家通道分开：实体是**左侧名册里的人/团队**，身份用 `entityId`（稳定），
   * 会话只是它的对话记录（存 `entity-sessions.json`，换会话不换人）。
   * 人设来自名册，工具白名单也来自名册——**能力写在人身上，不写在界面里**。
   */
  const entityHandles = new Map<string, { agent: { id: string; followup(message: unknown): void; whenIdle(): Promise<void> } }>()
  /**
   * 实体的**活 agent**（不只是 id）。
   *
   * 右侧面板要问它"你手上有哪些任务"（`agentTeams.listTasks(agent)`），
   * 只存 id 就只能再查一遍、还可能查到另一个对象——那是两副牌打一局。
   */
  const entityAgents = new Map<string, unknown>()

  const hostScopeNow = (): unknown => {
    if (hostAgentForTools !== undefined) return hostAgentForTools
    const agentsFace = optionalService<{ list?(): readonly unknown[] }>(ctx, 'agents')
    const rows = agentsFace?.list?.() ?? []
    const mine = new Set([...entityAgents.values()].map(agent => String((agent as { id?: string })?.id ?? '')))
    const found = rows.find(row => !mine.has(String((row as { id?: string })?.id ?? '')))
    if (found !== undefined) hostAgentForTools = found
    /**
     * 留一行证据：为什么没找到。
     * 这不是噪音——"清单不全"时，只有这行能说清是"没有会话"还是"选错了人"。
     */
    if (found === undefined) {
      console.log(`${config.prefix} tools.no-host-agent rows=${rows.length} mine=${mine.size}`)
    }
    return hostAgentForTools
  }
  /**
   * 由 agentId 反查"实体::老板"这把钥匙。
   *
   * 动态提示词段只拿到 agentId，但关系/记忆是按人存的——所以必须有一条反查。
   * 找不到就退回 `实体::anon`（宁可少给，不要串给另一个人）。
   * @param agentId - 代理 id。
   * @returns 作用域键。
   */
  const scopeKeyForAgent = (agentId: string): string =>
    [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''

  /** 已经挂过"手"的实体（同一实体只挂一次；重启宿主会重建）。 */

  /**
   * 掌柜嘴里的那套说法 = `docs/handbook.md`（**活的 README**）。
   *
   * 为什么读文件而不是写进人设：README 会变，人设写死就会腐烂——
   * 半年后他还在讲旧架构，而且讲得特别自信。这里按 mtime 缓存：
   * 文件一改，下一轮他说的话就跟着改，不用重启、不用重新造人。
   */
  let handbook = { text: '', mtime: 0 }
  /** 灵魂文件：他是谁。手册会变，这段不许变。 */
  let soul = { text: '', mtime: 0 }
  /**
   * 读灵魂自述（`docs/soul-shopkeeper.md`）。
   *
   * 读不到就返回空串，人设侧会用兜底灵魂——**绝不允许"文件丢了就变客服"**。
   * @returns 自述正文（已去掉给开发者看的那一节）。
   */
  const readSoul = async (): Promise<string> => {
    const candidates = [
      join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'soul-shopkeeper.md'),
      join(process.cwd(), 'docs', 'soul-shopkeeper.md'),
    ]
    for (const path of candidates) {
      try {
        const info = await stat(path)
        if (soul.mtime === info.mtimeMs && soul.text !== '') return soul.text
        const raw = await readFile(path, 'utf8')
        /**
         * 只取"他自己说"的那一段：`---` 之后到"接进提示词的规矩"之前。
         * 后面那节是给写代码的人看的，不该进他的嘴。
         */
        const start = raw.indexOf('\n---\n')
        const end = raw.indexOf('## 接进提示词的规矩')
        const body = start >= 0 && end > start ? raw.slice(start + 5, end) : raw
        soul = { text: body.trim(), mtime: info.mtimeMs }
        console.log(`${config.prefix} soul.loaded chars=${String(body.trim().length)} path=${path}`)
        return soul.text
      } catch (error) {
        console.log(`${config.prefix} soul.miss path=${path} why=${String((error as Error)?.message ?? error).slice(0, 60)}`)
      }
    }
    return soul.text
  }
  const readHandbook = async (): Promise<string> => {
    /**
     * 路径从插件自己的位置推（`lib/index.js` → 仓库根 `docs/handbook.md`），
     * 不写死绝对路径：换机器、换安装目录都不用改。
     */
    /**
     * 用 `fileURLToPath` 而不是 `URL.pathname`：后者把中文目录百分号编码
     * （这个仓库就叫「墨子」），`stat` 会 ENOENT——已经踩过一次，别再踩。
     */
    const candidates = [
      join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'handbook.md'),
      join(process.cwd(), 'docs', 'handbook.md'),
    ]
    for (const path of candidates) {
      try {
        const info = await stat(path)
        if (handbook.mtime === info.mtimeMs && handbook.text !== '') return handbook.text
        const text = await readFile(path, 'utf8')
        handbook = { text, mtime: info.mtimeMs }
        console.log(`${config.prefix} handbook.loaded chars=${String(text.length)} path=${path}`)
        return text
      } catch (error) {
        // 读不到要说出来：静态资源丢了，他讲项目就会变成自由发挥
        console.log(`${config.prefix} handbook.miss path=${path} why=${String((error as Error)?.message ?? error).slice(0, 80)}`)
      }
    }
    // 读不到就返回空：他会说"这个我这儿没记着"，而不是编一份
    return handbook.text
  }

  /**
   * 业务包每轮要看的"店里实情"。
   *
   * **平台的职责到"把事实喂进来"为止**：给哪些事实、什么时候刷，是平台的事；
   * 看到事实之后怎么说话，是业务包（掌柜）的事。判断（该不该、值不值）在这之后，
   * 平台一句都不写。
   */
  let shopFacts: ShopFacts = { section: 'unknown', shelf: [], workshop: { roles: 0, engines: 0 } }

  /**
   * 每个实体这一轮"想起来的事"（召回结果，已排序）。
   *
   * 为什么按实体存：上下文段在装配提示词时被读，那时手里只有实体 id。
   * 存在这里，等于"这一轮的话已经想好了"，而不是每装配一次再查一遍库。
   */
  const entityMemories = new Map<string, readonly string[]>()
  /** 每个实体本次对话聊到第几轮（用于节奏：刚开场先别推销）。 */
  const entityTurns = new Map<string, number>()
  /** 推荐过谁（避免重复推）。 */
  const entityRecommended = new Map<string, string[]>()
  /** 说话句数（今天 / 累计），用来让他知道"我们聊过多少"。 */
  const entitySaid = new Map<string, { today: number; total: number }>()

  /**
   * 拼这一轮的业务上下文实参：店里实情 + 想起的事 + 关系节奏 + 可点清单。
   *
   * 抽出来只有一个理由：动态提示词段与只读路由**必须看到同一份世界**。
   * 各拼一份，迟早出现"接口查到的和他想到的不一样"。
   * @param entityId - 实体 id。
   * @param scope - 谁在看（`实体::老板`）；关系与记忆按人算，店里实情与谁看无关。
   * @returns 业务包要的实参。
   */
  const shopFactsFor = (entityId: string, scope = `${entityId}::anon`): ShopFacts => {
    /**
     * 单据按人过滤：**没有这一步，甲的私单会出现在乙的上下文里**（事实核验抓到过）。
     * 老单据没有 `user` 字段——只给「匿名」看，宁可少显示，也不串台。
     */
    const who = scope.includes('::') ? scope.slice(scope.indexOf('::') + 2) : 'anon'
    /**
     * **只显示有主的单，且主人就是眼前这位。**
     *
     * 早先对 `user === undefined` 的旧单做"给 anon 看"的兼容，结果实测里
     * 甲能看见乙那张"私单 XYZ"——旧数据没有主人，任何兼容都是串台。
     * 宁可让历史单看不见，也不让一个人看见另一个人的事。
     */
    const mineOrders = (shopFacts.allOrders ?? []).filter(order => order.user !== undefined && order.user === who)
    return {
    ...shopFacts,
    memories: entityMemories.get(scope) ?? [],
    rapport: {
      turn: entityTurns.get(scope) ?? 1,
      // 今天/累计说话句数：从原话层数（只数老板说的）
      today: entitySaid.get(scope)?.today ?? 0,
      total: entitySaid.get(scope)?.total ?? 0,
      recommended: entityRecommended.get(scope) ?? [],
    },
    pointers: [
      `左栏「要跟谁说话」里是名册：${entityRoster().map(entity => entity.name).join(' / ')}`,
      '右侧面板：选掌柜看商店/工厂；选团队看任务队列',
      '后厂：右侧「工厂」→「装配线」，可以把要求写成单子交给后厂',
    ],
    shortTerm: Object.entries(readMemosSync(who)).map(([key, entry]) => ({ key, summary: entry?.summary ?? '' })),
    inner: readWorkshopModeSync() === 'inner',
    recipes: readRecipesSync(10).map(row => ({
      kind: row.kind, want: row.want,
      ...row.outcome === undefined ? {} : { outcome: row.outcome },
      ...row.note === undefined ? {} : { note: row.note },
    })),
    skillCandidates: skillCandidates().map(row => ({ want: row.want, count: row.count, packs: row.packs })),
    pendingOrders: mineOrders.slice(-5).map(order => {
      const hours = Math.round(((Date.now() - order.at) / 3_600_000) * 10) / 10
      return {
        id: order.id, want: order.want, status: order.status, hours,
        // 拖过一天：把**事实**摆出来（提不提、怎么提，是它自己的事）
        ...hours >= 24 ? { overdue: true } : {},
      }
    }),
    }
  }

  /** 刷新"店里实情"：货架、能造什么、老板站在哪。失败就保持上一次（不编）。 */
  const refreshShopFacts = async (section?: 'store' | 'factory'): Promise<void> => {
    const manual = await readHandbook()
    const mine = await readSoul()
    /**
     * 在办的事：没结的单子。这是"对结果负责"的原料——
     * 老板问"那事办到哪了"，他手里得有这张纸，而不是临时编一句"我盯着呢"。
     */
    // 全部未结单（含主人）：按人过滤放到 shopFactsFor 里做，各看各的
    const allOrders = (await readOrders().catch(() => [])).filter(order => order.status !== 'done')
    const shelf = (await readRegistry().catch(() => [] as ExpertRecord[])).map(row => ({
      name: row.name, role: row.roleId, hands: row.tools.length,
    }))
    const engines = optionalService<{ list(): readonly unknown[] }>(ctx, 'memoryProviders')?.list().length ?? 0
    /**
     * 谁在干什么：各团队任务板上还没结的活。
     *
     * 这是"知道全店的事"的最后一块——只报货架和订单的是导购，
     * 能说出"软件开发团队手上还压着登录页改版"的才是掌柜。
     * 读不到（团队没开张/任务板没挂/团队模式没开）就如实空着，不编。
     */
    const board = optionalService<{ listTasks(caller: unknown): readonly { id?: unknown; title?: string; description?: string; status?: string }[] }>(ctx, 'agentTeams')
    const teams: { name: string; tasks: { title: string; status: string }[] }[] = []
    if (board !== undefined) {
      for (const [scope] of entityHandles.entries()) {
        const entityId = scope.split('::')[0] ?? ''
        const entity = entityById(entityId)
        if (entity?.kind !== 'team') continue
        const agent = entityAgents.get(scope)
        if (agent === undefined) continue
        try {
          const rows = board.listTasks(agent)
            .filter(row => row.status !== 'done' && row.status !== 'completed')
            .slice(0, 3)
            .map(row => ({ title: row.title ?? row.description ?? '', status: row.status ?? 'pending' }))
          if (rows.length > 0) teams.push({ name: entity.name, tasks: rows })
        } catch { /* 团队没开张：不写进去，也不编 */ }
      }
    }
    shopFacts = {
      section: section ?? shopFacts.section,
      shelf,
      workshop: { roles: 0, engines },
      // 手册：他讲项目时**只许讲这里有的**（改文件即改说法）
      ...manual === '' ? {} : { handbook: manual },
      // 灵魂：他是谁（改文件等于换一个人）
      ...mine === '' ? {} : { soul: mine },
      allOrders,
      teams,
    }
  }

  const handsAttached = new Set<string>()

  /**
   * 给一个实体挂上"他知道自己有几只手"这一段。
   *
   * 两件事拼在一段里，每轮重算：
   * 1. **手**：白名单翻成人话（他不是认识 `working_directory`，他认识"读写工作目录里的文件"）；
   * 2. **亏**：最近被 guard 拦下的原话——同一堵墙撞第二次，就是不长记性。
   *
   * 为什么挂在 `systemPrompt` 而不是写进人设：人设是建他时写死的，
   * 而"最近被拦过什么"每轮在变；写死就等于失忆。
   * @param entityId - 实体 id（名册里那个稳定身份）。
   * @param agent - 这个实体的活 agent（要它的 ctx）。
   */
  const attachHands = (entityId: string, agent: unknown, known?: Entity): void => {
    if (handsAttached.has(entityId)) return
    const entity = known ?? entityById(entityId)
    const face = agent as {
      readonly id?: string
      readonly ctx?: {
        inject?(deps: readonly string[], run: (scope: {
          readonly systemPrompt: {
            section(section: unknown): unknown
            getSectionOrder(name: string): number
          }
        }) => void): unknown
      }
    }
    if (entity === undefined || face.ctx?.inject === undefined || face.id === undefined) return
    const agentId = face.id
    try {
      face.ctx.inject(['systemPrompt'], scope => {
        scope.systemPrompt.section({
          name: 'ui-copilot:hands',
          // 紧挨在人设后面：先"我是谁"，再"我能做什么"
          order: scope.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 1,
          text: () => limitsPrompt(entity.tools, peekDenials(agentId)),
        })
        /**
         * 业务上下文（挂在手后面）：**平台给插槽，业务给内容**。
         *
         * 只有掌柜有业务包，别人没有——那就别挂一段空段，免得模型以为"没有上下文"
         * 是它自己的问题。以后每造一个新岗位，就在这里按 id 取它自己的包。
         */
        if (entityId === 'shopkeeper') {
          scope.systemPrompt.section({
            name: 'ui-copilot:business',
            order: scope.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 2,
            text: () => SHOPKEEPER_PACK.context(shopFactsFor(entityId, scopeKeyForAgent(agentId))),
          })
        }
        handsAttached.add(entityId)
        console.log(`${config.prefix} hands.attached entity=${entityId} agent=${agentId} tools=${entity.tools.length}`)
        /**
         * **挂了几只手，记一笔。**
         *
         * 记的是**名册那几只手**（`entity.tools`），因为它就是渲染进提示词的清单；
         * 而实际拨给 agent 的是另一份（`spec.tools`，可能多几只、也可能少几只）。
         * 两份对不上就是那天那个 bug：手 9 只、人设说 10 只。
         */
        pulseHere('hands.attached', `${entityId} 挂手 ${String(entity.tools.length)} 只（名册）`, {
          entity: memoryEntity(entityId),
          'tools.count': entity.tools.length,
          'tools.list': entity.tools.join(','),
        })
      })
    } catch (error) {
      console.log(`${config.prefix} hands.attach-failed entity=${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
    }
  }

  /**
   * 按 id 找一个人：先查自带的角色，再查**货架**。
   *
   * 为什么要有后半段：老板从作坊请回来的人不在静态名册里，
   * 左栏有他（staff 里有那一行）、点开却没有他（名册里没有这个人）。
   * 身份只能有一个入口，否则每加一类人就得多写一遍"他还认不认"。
   *
   * @param id - 实体 id（`shopkeeper` / `expert:张三` …）。
   * @returns 名册里那个形状的实体；两处都没有就是 undefined。
   */
  const resolveEntity = async (id: string): Promise<Entity | undefined> => {
    const fixed = entityById(id)
    if (fixed !== undefined) return fixed
    if (!id.startsWith('expert:')) return undefined
    const name = id.slice('expert:'.length)
    const row = (await readRegistry().catch(() => [] as ExpertRecord[])).find(item => item.name === name)
    return row === undefined ? undefined : expertEntity(row)
  }

  /**
   * 会话号只许 ASCII。
   *
   * 实测栽过：实体 id 是 `expert:验证对话甲`，直接拼进会话号得到
   * `session-entity-expert:验证对话甲-…`，模型请求当场
   * `DeepSeek Messages transport failed`——会话号会进请求头/元数据，
   * 中文和冒号在那里不是字符串，是错误。
   *
   * 做法：留可读的 ASCII 片段 + 一串按内容算的短哈希（同名不同人也撞不上）。
   * @param value - 任意实体 id。
   * @returns 只含 `a-z0-9-_` 的片段。
   */
  const asciiSlug = (value: string): string => {
    const readable = value.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24)
    let hash = 7
    for (const char of value) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
    return `${readable === '' ? 'entity' : readable}-${hash.toString(36).slice(0, 6)}`
  }

  /**
   * 从角色包里取她参与调制的那几个性格数。
   *
   * 取不到就给中性值——**不给"完美人设"当默认**：没有性格的角色包本来就是残缺的，
   * 中性基线会让她的情绪平平，这是诚实的表现，不该悄悄补成某个具体的人。
   */
  const temperOfExpert = async (entityId: string): Promise<{
    extraversion?: number | undefined
    neuroticism?: number | undefined
    agreeableness?: number | undefined
    cooldown?: number | undefined
  }> => {
    const pack = await packFor(entityId).catch(() => undefined)
    /**
     * **两套写法都要认。**
     *
     * 老包写在顶层 `temperament.big5`（妲己那批，5000 字的 role.json）；
     * 新包（王语嫣那批，跟着小传一起重做的）写在 `traits.temperament` 里，
     * 五维直接平铺。只读顶层的话，新包的人性格全是默认 0.5——
     * 她"该软的地方不软、该急的地方不急"，看着像没性格。
     */
    const flat = (pack?.role as { traits?: { temperament?: Record<string, unknown> } } | undefined)
      ?.traits?.temperament
    const numOf = (value: unknown): number | undefined =>
      (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
    const big5 = pack?.role.temperament?.big5
    const tempo = pack?.role.temperament?.tempo
    const pick = (value: number | undefined): number | undefined => (typeof value === 'number' ? value : undefined)
    const extraversion = pick(big5?.extraversion) ?? numOf(flat?.extraversion)
    const neuroticism = pick(big5?.neuroticism) ?? numOf(flat?.neuroticism)
    const agreeableness = pick(big5?.agreeableness) ?? numOf(flat?.agreeableness)
    return {
      ...extraversion === undefined ? {} : { extraversion },
      ...neuroticism === undefined ? {} : { neuroticism },
      ...agreeableness === undefined ? {} : { agreeableness },
      ...pick(tempo?.cooldown) === undefined ? {} : { cooldown: pick(tempo?.cooldown) },
    }
  }

  /**
   * 她的房间。
   *
   * 以前她的工作目录是老板的代码仓（出厂时 cwd 取的是当前目录），
   * 于是"她自己待着"那一轮去翻了 deepseek-harness 的源码，还认真看 `@ts-nocheck`——
   * 技术上没错，人味上全错：一个陪人聊天的人不会去读源码。
   * 给她一个自己的房间，她翻的东西才是她自己的东西。
   */
  const roomOf = async (entityId: string): Promise<string> => {
    const dir = join(COMPANION_LIFE_ROOT, entityId, 'room')
    await mkdir(dir, { recursive: true })
    return dir
  }

  /**
   * **来往够多了，至少算熟。**
   *
   * 踩过：欧阳克跟黄蓉通了十三封信，他的关系表里她还是"还生"——
   * 因为档位一直靠她自己写 `<!--stage:-->` 才会动，而写信时没人会写这个。
   *
   * 这里的界线要分清：
   * - `stranger → familiar`：**平台可以推**（来往够多就是熟，这是事实，不是判断）
   * - `familiar → close`：**必须她自己提**（亲近是她的看法，平台不替她说）
   * @param entityId - 谁。
   * @param who - 跟谁。
   */
  const promoteIfAcquainted = async (entityId: string, who: string): Promise<void> => {
    if (who === '' || who === 'world' || who === entityId) return
    try {
      await serialLife(`life:${entityId}`, async () => {
        const now = Date.now()
        const state = await readLife(COMPANION_LIFE_ROOT, entityId, now)
        const rel = relationOf(state, who)
        if (rel.stage !== 'stranger') return
        const edges = await readEdges(COMPANION_LIFE_ROOT)
        const edge = edgesOf(edges, entityId).find(row => otherEnd(row, entityId) === who)
        if (edge === undefined || edge.count < 3) return
        await writeLife(COMPANION_LIFE_ROOT, withRelation(state, who, {
          ...rel, stage: 'familiar', since: now, evidence: 0,
        }))
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'stage_up', summary: `还生 → 熟了：跟${who}来往 ${edge.count} 次`,
          payload: { from: 'stranger', to: 'familiar', with: who, count: edge.count },
        }).catch(() => undefined)
        console.log(`${config.prefix} companion.stage-auto entity=${entityId} with=${who} count=${edge.count}`)
      })
    } catch { /* 推不动就推不动，下一回还会来 */ }
  }

  /**
   * 队列的读写在 `companion-proactive.ts` 里。
   *
   * 搬出去不是为了整洁，是为了**能被回放测到**：这三件事原来埋在装配路径里，
   * 任何测试都碰不到，"推了一条自言自语"只能靠人眼看日志。
   * 这里只是把根目录绑上，行为一行没变。
   */
  /**
   * **醒来那一次：把记忆一次性给她。**
   *
   * 为什么用文件而不是数据库字段：这一件事只发生一次，
   * 不值得为它加一个状态位；而且老板要的是"原文封存、只喂一次"——
   * 读完就把 `awake.md` 改名成 `awake.done.md`，**物理上不可能喂第二次**。
   *
   * 注入的是**她自己的口吻**（"我记得…"），不是档案（"你的设定是…"）。
   * 抬头只有一句"那些事一下都回来了"——那是体验，不是文档标题。
   */
  const takeAwakeBlock = async (entityId: string): Promise<string> => {
    const dir = join(COMPANION_LIFE_ROOT, entityId)
    const src = join(dir, 'awake.md')
    const used = join(dir, 'awake.used')
    /**
     * **用标记，不改名。**
     *
     * 第一版是"读完把 awake.md 改名成 awake.done.md"——物理上保证只喂一次，
     * 但那晚我自己把它搞丢过两回（改名之后又往空文件里追加，原文就没了）。
     * 现在：**原文永远留着**，只写一个 `awake.used` 标记。
     * 只喂一次靠标记，不靠销毁证据。
     */
    if (await readFile(used, 'utf8').then(() => true).catch(() => false)) return ''
    const text = await readFile(src, 'utf8').catch(() => '')
    if (text.trim() === '') return ''
    await writeFile(used, String(Date.now()), 'utf8').catch(() => undefined)
    console.log(`${config.prefix} companion.awake entity=${entityId} chars=${text.trim().length}`)
    return `（那些事一下都回来了，不是一条一条，是一起回来的）\n${text.trim()}`
  }

  const readProactive = (entityId: string): Promise<Queued[]> => readProactiveAt(COMPANION_LIFE_ROOT, entityId)
  const pushProactive = (entityId: string, text: string, why: string, now: number): Promise<void> =>
    pushProactiveAt(COMPANION_LIFE_ROOT, entityId, text, why, now)

  /**
   * 她做梦。
   *
   * 三条硬规矩，缺一条这功能就变成编故事：
   * 一、**素材只能来自今天**（情绪事件、她做过的事、关系变动）——没素材就不做；
   * 二、**一天最多一回**，睡着满一个半小时才允许；
   * 三、**做完要影响第二天**：她自己会给一个 `<!--mood:...-->`，平台照小幅调情绪；
   *    她也可以在日记里读到，下次顺口提。
   * @param entityId - 她是谁。
   * @param life - 睡着那份状态。
   * @param now - 现在。
   * @returns 做没做。
   */
  const dreamOf = async (entityId: string, life: Awaited<ReturnType<typeof readLife>>, now: number): Promise<boolean> => {
    const day = lifeDay(now)
    if (life.sleep.lastDreamDay === day) return false
    if (!life.sleep.asleep) return false
    if (now - life.sleep.since < 90 * 60 * 1000) return false
    const traces = await readTrace(COMPANION_LIFE_ROOT, entityId, 24, now)
    const material = traces
      .filter(row => ['feel', 'self_act', 'stage_up', 'stage_down', 'act_done', 'probe'].includes(row.kind))
      .map(row => row.summary)
      .slice(-6)
    if (material.length === 0) {
      /** 没素材不许做梦：说"睡得沉，一夜没梦"比编一个干净。 */
      console.log(`${config.prefix} companion.dream-skip entity=${entityId} why=今天没有可梦的事`)
      return false
    }
    const pack = await packFor(entityId)
    const base = pack === undefined ? '' : packPersona(pack, { turns: 1, grown: await grownOf(pack.role.name) })
    const system = [
      base,
      '',
      `你在睡着。现在是${new Date(now).getHours()}点。`,
      '今天发生过这些事（只能从这里取，不许编新的人和事）：',
      ...material.map(row => `- ${row}`),
      '',
      '做一个梦，写出来，一百五十字以内，第一人称。',
      '梦是不连贯的：可以不讲因果，可以东西忽然换了，可以一句话没说完就跳开。别写成故事，别解释象征。',
      '末尾单独一行给一个 <!--mood:p+0.1,a-0.1-->（梦让你醒来时心里的滋味，数值在 -0.2..0.2 之间）。',
    ].join('\n')
    let text = ''
    for await (const chunk of ctx.llm.stream({
      provider: currentModel().provider,
      model: currentModel().model,
      messages: [
        { role: 'system', content: [{ type: 'text', text: system }] },
        { role: 'user', content: [{ type: 'text', text: '（做梦）' }] },
      ],
    } as never)) {
      const typed = chunk as { type?: string; text?: string }
      if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
    }
    const dream = text.trim()
    if (dream === '') return false
    const moodHit = /<!--\s*mood:([^>]*)-->/i.exec(dream)
    const body = dream.replace(/<!--\s*mood:[^>]*-->/i, '').trim()
    const take = (key: string): number => {
      const found = new RegExp(`${key}\\s*([+-]?\\d*\\.?\\d+)`, 'i').exec(moodHit?.[1] ?? '')
      const value = found === null ? 0 : Number(found[1])
      if (!Number.isFinite(value)) return 0
      return Math.max(-0.2, Math.min(0.2, value))
    }
    const at = Date.now()
    const clock = `${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`
    await appendJournal(COMPANION_LIFE_ROOT, entityId, day, clock, `[梦] ${body}`)
    await appendTrace(COMPANION_LIFE_ROOT, entityId, { at, kind: 'dream', summary: body.slice(0, 160), payload: { material: material.length } })
    const next = applyFeel(
      { ...life, sleep: { ...life.sleep, lastDreamDay: day } },
      { pleasure: take('p'), arousal: take('a'), dominance: take('d'), why: '做了个梦' },
      await temperOfExpert(entityId),
      at,
    )
    await writeLife(COMPANION_LIFE_ROOT, next)
    console.log(`${config.prefix} companion.dream entity=${entityId} chars=${body.length} material=${material.length}`)
    return true
  }

  /**
   * 她自己待着的时候，会去做点什么。
   *
   * 这是“她有自己的生活”真正落地的地方：以前她所有动作都被“老板说话”触发，
   * 所以她只会承诺“我去翻”，办不了。现在给她一段没人叫的时间——
   * **决定权在她**（用她自己的身体跑一轮，可以调搜索、可以喝水、可以写日记），
   * 平台只做三件事：什么时候给这个空档、给多少额度、事后记账。
   *
   * 闸门（都是可数的事实，不猜）：
   * - 同一天最多几次（防烧钱，默认 3）；
   * - 距上次至少隔多久（默认 30 分钟，别把日子过成刷手机）；
   * - 冷却期内不做（刚被晾着的时候，人不想“愉快地探索新事物”）；
   * - 得有个由头：某个欲望越过线，或者好奇心本来就高。
   */
  /**
   * 她想一次：把最近发生的事，变成"关于自己/关于某人"的结论。
   *
   * 为什么要有：日记记的是事实，**事实不会自己变成判断**。
   * 人会在夜里把事翻一遍，翻出一个说法来——这一层不做，她就只有经历没有长进。
   *
   * 三条约束（都在 companion-reflect 里）：
   * ① 每条结论必须带出处编号 ② 只能从给定素材里推 ③ 允许被后来的自己取代
   * @param entityId - 谁在反思。
   * @param reason - 为什么现在想（写进日志）。
   * @returns 反思了几条。
   */
  /** 欠账的说话方式：和给她的提示词保持同一套词，免得两处叫法不一样。 */
  const DEBT_LABEL: Record<string, string> = {
    hunger: '吃口东西', thirst: '喝口水', fatigue: '歇一会儿', comfort: '清静一会儿',
    curiosity: '出去看看', belonging: '有人在身边', recognition: '被人当回事', intimacy: '被人要',
  }

  /**
   * **人名归一用的名册：老板有哪几个写法，世上叫得出名字的有谁。**
   *
   * 2026-12-14 19:3x。提示词让她写 `[person:他]`，她也会写全名、写姓；
   * 还会把半句话塞进人名栏（实测一条 `[person:我自己那点没办成的]`）。
   * 这里把"可能写得对的"列出来，`resolvePerson` 拿它判。
   *
   * 名册 = 登记在册的人 + 地点上那些掌柜先生（`keeper`）。
   * 不含"我"——她自己不是别人。
   */
  const peopleAliasesOf = async (entityId: string): Promise<PeopleAliases> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
    const keepers = places
      .map(row => (typeof row.keeper === 'string' ? row.keeper : '').trim())
      .filter(name => name !== '' && name.length <= 8 && !/[，。、；：,.;:！？]/u.test(name))
    const coord = await readCoord(COMPANION_LIFE_ROOT, entityId).catch(() => ({ facts: [], updatedAt: 0 }))
    const pick = (key: string): string => coord.facts.find(row => row.key === key)?.value.trim() ?? ''
    /**
     * **用户的 id 与他的各种称呼。**
     *
     * 2026-12-14 19:29 用户："哪里有什么老板？？？？我就是个普通用户……
     * 你得给我有一个固定的 user id，其他的都是昵称，假名。"
     *
     * 所以主键是 `USER_ID`；下面列的是**她可能写下的称呼**——
     * 包括历史遗留（`老板`/`他`/旧昵称），也包括她这一个角色听过的名字
     * （她自己的 coord.json）。不同角色听到的名字可以不一样，那正是穿帮的入口。
     */
    const owner = [...new Set(
      [USER_ID, '他', '老板', OWNER_HANDLE, pick('surname'), pick('given'), pick('fullname')]
        .map(name => name.trim())
        .filter(name => name !== ''),
    )]
    const known = [...new Set([...rows.map(row => row.name), ...keepers])]
    return { owner, known }
  }

  const reflectNow = async (entityId: string, reason: string): Promise<number> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const expert = rows.find(row => row.name === entityId)
    if (expert === undefined) return 0
    const now = Date.now()
    /** 素材：最近三天的日记 + 有分量的事（feel / 做成事 / 关系变动）。 */
    const journal = await recentJournal(COMPANION_LIFE_ROOT, entityId, 3, now)
    const traces = await readTrace(COMPANION_LIFE_ROOT, entityId, 72, now)
    const weighty = traces.filter(row => ['feel', 'self_act', 'act_done', 'stage_up', 'stage_down', 'dream'].includes(row.kind))
    const materials: Material[] = []
    let index = 1
    for (const day of journal) {
      materials.push({ index: index++, at: now, text: `【${day.day} 的日记】${day.text.replace(/\s+/g, ' ').slice(0, 300)}` })
    }
    for (const row of weighty.slice(-12)) {
      const clock = new Date(row.at)
      const stamp = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      materials.push({ index: index++, at: row.at, text: `${stamp} ${row.kind}：${row.summary.slice(0, 80)}` })
    }
    /**
     * **她今天放下过什么，还欠着什么。**
     *
     * 这是"后悔"唯一正确的位置：**不在当场，在她夜里翻账的时候**。
     * 平台不写"你后悔了"，只把两件事摆出来——
     * 什么时候顺了哪一样、哪一样一直没补上。
     * 怎么称呼它（后悔、算了、还是根本不值一提），是她自己的话。
     */
    const dayTraces = traces.filter(row => now - row.at <= 24 * 3_600_000)
    /**
     * **还挂着的欠账，和当时的选择连成一条说。**
     *
     * 踩过：先写成"某时放下的、到现在没补上"，她两次都没引用——
     * 那样只是一笔台账，没有情节。人可以回想"我当时选了他、把睡搁下了"，
     * 但不会回想"有一笔未结清项"。所以把 `desire_chose` 和欠账**配成一条**：
     * 顺了哪样、放下了哪样、欠了多久。
     */
    const debtLife = await readLife(COMPANION_LIFE_ROOT, entityId, now)
    const choices = dayTraces.filter(row => row.kind === 'desire_chose')
    const chosenLabel: Record<string, string> = DEBT_LABEL
    for (const debt of (debtLife.unpaid ?? []).slice(0, 3)) {
      const hours = Math.round((now - debt.at) / 3_600_000)
      /** 找十钟内那次选择：那才是"放下了什么"的现场。 */
      const near = choices
        .filter(row => Math.abs(row.at - debt.at) <= 10 * 60_000)
        .slice(-1)[0]
      const clock = new Date(debt.at)
      const stamp = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      const pickedKey = near?.summary.match(/她顺了\s*(\w+)/)?.[1] ?? ''
      const pickedText = pickedKey === '' ? '' : `你顺了「${chosenLabel[pickedKey] ?? pickedKey}」，`
      materials.push({
        index: index++,
        at: debt.at,
        text: `${stamp} ${pickedText}把「${DEBT_LABEL[debt.key] ?? debt.key}」搁下了；`
          + `到今天这会儿还没补上（欠了 ${hours >= 1 ? `${hours} 小时` : '不到一小时'}）。`,
      })
    }
    /**
     * **人与人之间的债，进反思素材**（P4，2026-12-16，设计 §44.3）。
     *
     * 现在 `now.debt` 只是"此刻看见"——她知道自己欠着谁，夜里翻账却想不起来。
     * 这里把「你欠着的 / 欠着你的」摆进素材，**写什么由她自己写**：
     * 平台只说账，不写"该还了""先还谁"（基座 §14 只摆处境，不给策略）。
     * 只取她自己的账（`debtMaterial` 走 `debtsOf`）；owner 写成「他」；
     * 没有欠账就是空串，不占位。
     */
    {
      const debtRows = await readDebts(COMPANION_LIFE_ROOT).catch(() => [])
      const debtText = debtMaterial(debtRows, entityId, now)
      if (debtText !== '') materials.push({ index: index++, at: now, text: debtText })
    }
    /**
     * **她自己身上怎么变的。**
     *
     * 2026-11-25 20:40 看她的反思发现的：
     *
     * > 一个人守着屋子，饿呀渴呀全想不起来，非得……
     * > 有人先问一句冷暖 → **我才想起自己饿着**
     *
     * 这句是**她自己写的**（平台没给她这个结论），可它跟"她是成人"是反的。
     * 根子在这份素材里：原先只摆"他说了什么、你做了什么"，
     * **一行都没摆"你身上怎么变的"**——她只能从他嘴里推出自己饿。
     *
     * 现在把今天越线的那几头摆进来，**用她自己的说法**（"饿，肚子空着"），
     * 不用平台术语（"desire_cross: hunger 0.72"）。
     */
    for (const row of dayTraces.filter(row => row.kind === 'desire_cross').slice(-4)) {
      const payload = row.payload as { key?: string; value?: number } | undefined
      const key = payload?.key ?? ''
      const value = typeof payload?.value === 'number' ? payload.value : 0
      if (key === '') continue
      const clock = new Date(row.at)
      const sentence = desireSentence(key as Parameters<typeof desireSentence>[0], value, DESIRES[key as keyof typeof DESIRES])
      if (sentence === '') continue
      materials.push({
        index: index++,
        at: row.at,
        text: `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} **你自己身上**：${sentence}。`,
      })
    }

    /**
     * **她自己收住的那几句，和猜错的那几回。**
     *
     * 这两样是"后悔"能长出来的地方——不是"我欠自己一顿饭"，
     * 是"我当时把话收住了"和"我看错了这个人"。
     * 平台只摆原话和数字，**不写"你在回避"**：那是她的判断。
     */
    for (const row of dayTraces.filter(row => row.kind === 'swallowed').slice(-3)) {
      const clock = new Date(row.at)
      materials.push({
        index: index++,
        at: row.at,
        text: `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} **你自己收了一句**：${row.summary.slice(0, 70)}`,
      })
    }
    for (const row of dayTraces.filter(row => row.kind === 'expect_miss').slice(-3)) {
      const clock = new Date(row.at)
      materials.push({
        index: index++,
        at: row.at,
        text: `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} **你猜错了**：${row.summary.slice(0, 70)}`,
      })
    }
    /**
     * 把"越界了但当场没定性"的事单独拎出来。
     *
     * 这是"半推半就"在工程上唯一的正确位置：**当场分不清，事后自己看**。
     * 平台不替她定"这是冒犯还是调情"，只把这件事摆到她面前，让她现在给它一个说法。
     */
    const ambiguous = traces
      .filter(row => row.kind === 'feel' && typeof (row.payload as { line?: number } | undefined)?.line === 'number'
        && ((row.payload as { line?: number }).line ?? 0) >= 0.3)
      .slice(-3)
    for (const row of ambiguous) {
      const clock = new Date(row.at)
      materials.push({
        index: index++,
        at: row.at,
        text: `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} **越界了但当时没定性**：${row.summary.slice(0, 90)}`,
      })
    }
    /**
     * **她把门关上了，可那一轮没记下自己什么感受**。
     *
     * 这是"嘴上守、心里不记账"那条老毛病的唯一可查证据：她说了一句
     * "别往那上头想""打住""我不接"，却没写 feel——当场那些滋味就丢了，
     * 之后她只会记得自己"守住了"，不记得守的时候疼不疼。
     *
     * 平台不替她定性（那是她的事），只把她自己说过的那句话摆回来。
     * 挑句用少量精确句式，是**给线索**，不是判断——最后说它算不算冒犯，仍是她自己。
     */
    /**
     * **她最近往外跑的地方**——只给次数，不给结论。
     *
     * "老往同一个地方跑"是目标长出来的唯一可靠证据；平台只把这条数摆出来，
     * "我大概是想干点什么"必须她自己说。派下去的目标只是剧本。
     */
    const outings = traces.filter(row => row.kind === 'act_done' && /^出门去/.test(row.summary))
    const tripCount = new Map<string, number>()
    for (const row of outings) {
      const hit = /^出门去(.+?)（/.exec(row.summary)
      const place = (hit?.[1] ?? '').trim()
      if (place === '') continue
      tripCount.set(place, (tripCount.get(place) ?? 0) + 1)
    }
    const tripBlock = tripCount.size === 0
      ? ''
      : ['', '【你最近往外跑的地方（只记次数）】',
        ...[...tripCount.entries()].sort((left, right) => right[1] - left[1])
          .map(([place, times]) => `- ${place}：${times} 次`)].join('\n')
    const hhmm = (at: number): string => {
      const clock = new Date(at)
      return `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
    }
    const feelAts = traces.filter(row => row.kind === 'feel').map(row => row.at)
    const closedQuietly = traces
      .filter(row => row.kind === 'speak' && /(别往那上头想|别往那想|打住|这话搁下|搁回|我不接|不替人收|不用你说)/.test(row.summary))
      .filter(row => !feelAts.some(at => Math.abs(at - row.at) < 10 * 60_000))
      .slice(-2)
    for (const row of closedQuietly) {
      materials.push({
        index: index++,
        at: row.at,
        text: `${hhmm(row.at)} **你这几句把门关上了，可那一轮你什么都没记下**（原话）：${row.summary.slice(0, 90)}`,
      })
    }
    /**
     * **§50 世界对账：这一阵有这几处对不上。**
     *
     * 只进反思素材（`materials`），**不进她的提示词正文**（§16.5：暗的只进切脉）。
     * 平台只摆证据卡（她说的 vs 账上 / 缺的），不判对错、不写「你错了」。
     * 近 24 小时、最多 3 条原文。
     */
    {
      const doubtLine = doubtMaterial(traces, now)
      if (doubtLine !== '') materials.push({ index: index++, at: now, text: doubtLine })
    }
    if (materials.length === 0) {
      console.log(`${config.prefix} companion.reflect-skip entity=${entityId} why=没素材`)
      return 0
    }
    const pack = await packFor(entityId)
    const life = await readLife(COMPANION_LIFE_ROOT, entityId, now)
    const persona = pack !== undefined
      ? packPersona(pack, { turns: turnsOf(life), drift: life.drift, patterns: life.patterns, grown: await grownOf(pack.role.name) })
      : `你是${expert.name}。${expert.persona}`
    /** 她已经看出过的规律：别让她每次反思都把同一条重写一遍（措辞一换，去重就失效）。 */
    /**
     * **"换个说法"也算重复——这一条原来没写清。**
     *
     * 2026-11-29 15:1x 老板："怎么感觉说话前言不搭后语。"
     * 查她的提示词：十二条规律里至少七条是同一个意思：
     *   "身上叫了 → 先记一条，记完就当办过了"
     *   "身上叫了 → 先定一个几点几分动身，坐着等它到"
     *   "身上一叫 → 先定一个几点几分动身……"
     * 这里原本只写了"别重复写"，模型的理解是"字面不同就不算重复"。
     *
     * 现在把判据说死：**同一个处境、同一个反应，就算同一件事**，措辞换了也一样。
     * 真的没有新东西，就不写——反思不是任务，是碰上了才写。
     */
    const knownPatterns = life.patterns.length === 0
      ? ''
      : [
        '',
        '【你以前已经看出过这些】',
        ...life.patterns.map(row => `- ${row.when} → ${row.then}`),
        '',
        '**这里头有的，就是你已经看出来的。** 别再写一遍——',
        '**换个说法也算重复**：同一个处境、同一个反应，措辞不同还是同一件事。',
        '（"身上叫了 → 记一条"和"身上一叫 → 定个钟点"，是同一件事，不是你新看出来的。）',
        '真没有新的，就写 [nothing]——反思不是交作业，是碰上了才写。',
      ].join('\n')
    /**
     * **她的历史（h）——反思的原料。**
     *
     * 2026-11-27 23:12 老板："历史是自己被抛时自带的，至于价值观这是需要她们
     * 自己根据自己的历史逐渐总结出来的……h=h+D(日记)，c=f(h)。"
     *
     * 这一段原来根本不在。`backstory.md` 从没被 `loadPack` 读过——
     * 她们的历史是死的，那"从历史里总结"就无从谈起。
     *
     * 只给**头尾**，中间标明"记得不全"：一条 4-5K 的自传每拍全塞进去，
     * 那是把她们变成背简历的人；**记忆本来就是磨损的**。
     */
    const historyBlock = (() => {
      const raw = (pack?.history ?? '').replace(/^#.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
      if (raw === '') return ''
      const head = raw.slice(0, 700)
      const tail = raw.length > 1100 ? raw.slice(-380) : ''
      return [
        '',
        '【你记得的事（你从哪儿来）】',
        head,
        ...(tail === '' ? [] : ['', '（中间那些事你记得不全——想得起来多少算多少。）', '', tail]),
      ].join('\n')
    })()
    /**
     * **h = h + D：日记是历史的追加。**
     *
     * 2026-11-27 23:27 老板："接。"（指"日记要接进反思的素材"）
     *
     * `backstory.md` 是被抛时自带的那一段，之后发生的事只有两个去处：
     * 平台记的 trace（事）、她自己写的日记（她怎么记这件事）。
     * **后者才是她的 h**——同一件事，她怎么记，就是她怎么活的。
     *
     * 只取最近三天：更早的已经沉到记忆里了，不必每拍翻一遍。
     */
    const journalBlock = await (async (): Promise<string> => {
      const rows = await recentJournal(COMPANION_LIFE_ROOT, entityId, 3, now).catch(() => [])
      if (rows.length === 0) return ''
      return [
        '',
        '【你最近写下的（你自己记的，不是别人替你记的）】',
        ...rows.map(row => `${row.day}\n${row.text.slice(0, 400)}`),
      ].join('\n')
    })()
    const system = [
      persona,
      historyBlock,
      journalBlock,
      '',
      '【你现在要做的事】',
      '把下面这些事翻一遍，想出几条结论来。不是记流水，是**你从中看出了什么**。',
      /**
       * 素材拼好之后打一行：出问题时能立刻看出"没进素材"还是"进了她没引用"。
       * 这两件事性质完全不同——前者是平台的锅，后者是她自己的选择。
       */
      (() => {
        const owed = materials.filter(row => row.text.includes('还欠着'))
        if (owed.length > 0) {
          console.log(`${config.prefix} reflect.material entity=${entityId}`
            + ` total=${materials.length} owed=${owed.map(row => '#' + row.index).join(',')}`
            + ` text=${owed.map(row => row.text.slice(0, 30)).join(' | ')}`)
        }
        return materialPrompt(materials)
      })(),
      tripBlock,
      knownPatterns,
      '',
      /**
       * **先想他，再想自己。**
       *
       * 踩过：她连着两次反思只写 self/pattern/aim，一条 `[person]` 都没有——
       * 于是"她心里怎么看我"那张表一直是空的。她反思得很认真，只是**没往那个方向想**。
       * 这不是逼她说好话：可以是"他今天没踩线"，也可以是"他又来了"。
       */
      /**
       * **"先想他"改成"先想一个人"。**
       *
       * 2026-12-14 18:5x 老板："我很期待她们有了自己的朋友……她们就不孤单了。"
       * 原来的引导只盯着"他"：她连着两次反思只写 self/pattern/aim，
       * 一条 `[person]` 都没有——不是她不想别人，是**没人问她别人**。
       *
       * 现在把口子开着：他、别的人都行。**点不点名、写谁，是她的事**；
       * 平台只把"可以想人"这件事放到她眼前。
       */
      '**先想一个人**：这几天谁让你改观、或者让你更防着？'
        + '是他，是别的人，都行——写 [person:他]，或者 [person:那个人的名字]（名字照名册上写全）。'
        + '这是你心里那张表最要紧的一栏。没有就跳过，别硬凑。',
      '写法（一行一条，最多三条，宁少勿多）：',
      '[self] 关于你自己的一条结论，后面用 [编号] 标出你是从哪几条事里想出来的',
      '[person:某人的名字] 关于那个人的一条结论，同样标编号；'
        + '**后面必须跟一个 <!--regard:+0.3--> 或 <!--regard:-0.4-->**'
        + '（你对这个人的看法：正=值得给他明白话，负=得留一手）。'
        + '不写这个，这条结论就没法进你心里那张表——光有话说、没有分量，等于白想。',
      '[world] 关于世事的一条结论（可以不用）',
      /**
       * **三观：她自己写的那三条。**
       *
       * 2026-11-27 23:24 老板："提示词里不应该把整个历史塞进去，
       * 而是应该用 llm 通过反思来把整个变动的历史反思成一个核心三观。"
       *
       * 所以这里是唯一的地方：**她把自己这些年、从那段历史里，压成三句。**
       * 平台不写一个字；写完就进她下次的提示词（`creedPrompt`），
       * 而且**会一直跟着她**——改了就是她改的。
       */
      '【这三条是你的三观——不是今天的想法，是你回头看这些年愿意认下的话】',
      '[creed:world] 世界是怎么回事（一句话，你自己的话）[编号][编号][编号]',
      '[creed:value] 什么更要紧（一句话）[编号][编号][编号]',
      '[creed:life] 人该怎么活（一句话）[编号][编号][编号]',
      '（三观要慢：每一条**至少三条事**撑着才许写；以前写过的、觉得还成立就照抄一遍，'
        + '觉得不对了再改——**改一句就是换了一条活法，别天天改**。）',
      '[pattern] 你发现自己"一到某种场面就这样"：写成「情境 → 你的反应」，'
        + '前头情境短、后头反应具体（例：被质疑本事 → 先反问凭什么，不先自辩）。'
        + '**必须至少两条事撑着**，一条事不算规律。',
      '关于某个人那条，还可以再带三样（有就写，没有就别硬凑）：',
      '  <!--trust:+0.3--> 你信他到几分（正 = 他的话你基本当真，负 = 得打个折）——'
        + '这跟"你怎么看他"不是一回事：人可以不错，但话不一定算数。',
      '  <!--guard:他总拿话试我软不软--> 你防他什么（一句话，具体到事）。',
      '  <!--debt:他给过我一罐白毫--> 你欠着什么、或者他欠你什么（一句话，具体到东西或事）。',
      '**办成了的，单独写一行** `[aimdone] 那件事的原话`（照抄你当初写的那句，或者写下你办成的是哪一件）。'
        + '办成一件，那一件就不再催你了——**不写，它会一直挂在那儿，天天问你**。',
      '[aim] 你想做成的一件事——不是"我想变好"这种，要具体到明天开始做：'
        + '"想把茶馆里听来的人写成几段"、"想弄明白那本河工志书里说的堤是怎么修的"。'
        + '**必须至少两条事撑着**（老往哪儿跑、你留下的东西都在说同一件事），一条事儿不算。'
        + '最多写一条，没有就别写——很多人一辈子也没想清楚要做什么，这很正常。',
      '关于某个人那条后面，还可以再加一个 <!--meta:+0.4--> 或 <!--meta:-0.3-->：'
        + '（你猜他这会儿怎么看你：正=他觉得你还行，负=他觉得你不怎么样）',
      '',
      '规矩：',
      '- 结论要像人话，别写成总结报告；一句话说完。',
      '- **只能从上面这些事里推**，别引入没发生过的人和事。没有出处的话，宁可一条不写。',
      '- 标着"越界了但当时没定性"的那几件，你现在回头看，给它一个说法：是当真冒犯了，还是你当时只是害羞、其实受用；也可能两者都有。',
      '- 标着"你把门关上了、可那一轮什么都没记下"的，你也一并想想：那一下是真被碰到了，还是你只是嘴上硬、其实没往心里去。两个答案都行，别硬挑一个体面的。',
      '- 说不清就说不清，别硬给一个体面的答案。',
      '- 如果这些事在你心里还没沉淀出什么，就只回一句 [nothing]。',
    ].join('\n')
    /**
     * 反思的输入是她这几天的材料（`materials`），输出是规律、三观、她对他的看法。
     *
     * 两者都进切脉（`meta.call`）：**输入就是病因**——材料里只有提水、淘米、按锅盖，
     * 三观就只能长成"水舀了还会满"。只存输出，看得见症状，看不见病。
     *
     * 注意这段的锚点是那句 user（"把这几天的翻一遍"）：
     * 里面**只换模型调用**，`materials` 的构造一个字没动——
     * 我第一次改这里用"let text 开头"当锚点，正好撞上做梦那次调用，
     * 把整段 `materials` 和 `reflectNow` 的头一起吃掉了（靠 HEAD 才挖回来）。
     */
    const text = await metaCall({
      label: '反思',
      actor: entityId,
      system,
      user: '（把这几天的翻一遍，想清楚）',
    })
    if (text.includes('[nothing]')) {
      await appendTrace(COMPANION_LIFE_ROOT, entityId, { at: now, kind: 'journal', summary: `想过，没想出什么（${reason}）` })
      console.log(`${config.prefix} companion.reflect-nothing entity=${entityId} material=${materials.length}`)
      return 0
    }
    /**
     * **她写下的称呼要归一到人**（2026-12-14 19:3x）。
     *
     * 不归一的话：`[person:他]` 落成 target='他'，而读的时候问的是 `'老板'`——
     * 对不上，她写下的结论一条也回不到眼前；`[person:赵甲]`、`[person:赵]`
     * 还会各开一条关系，把"她怎么看老板"拆成三份。
     */
    const aliases = await peopleAliasesOf(entityId).catch(() => ({ owner: [], known: [] } as PeopleAliases))
    const parsed = parseReflections(text, materials.length, now, aliases)
    for (const row of parsed) {
      if (row.kind === 'person' && row.target === undefined) {
        console.log(`${config.prefix} reflect.person-unknown entity=${entityId} raw=${(row.targetRaw ?? '').slice(0, 20)} text=${row.text.slice(0, 30)}`)
      }
    }
    if (parsed.length === 0) {
      console.log(`${config.prefix} companion.reflect-empty entity=${entityId} raw=${text.slice(0, 80)}`)
      return 0
    }
    for (const row of parsed) await appendReflection(COMPANION_LIFE_ROOT, entityId, row)
    /**
     * 关于某人的结论，**写回"我怎么看他"**——不只是嘴上说说。
     * 看法会影响：追不追他、能不能跟他"亲近"、要不要留一手。
     */
    const personRows = parsed.filter(row => row.kind === 'person' && row.target !== undefined)
    if (personRows.length > 0) {
      /** 读—改—写整段排队：不然自主动作跑完拿旧数据一落盘，这里刚写的关系就没了。 */
      await serialLife(`life:${entityId}`, async () => {
      let state = await readLife(COMPANION_LIFE_ROOT, entityId, now)
      for (const row of personRows) {
        /** 归一到 id：新行已经是 `USER_ID`；老行可能写成"他/老板/赵甲/赵"。 */
        const targetClean = (row.target ?? '').trim()
        const who = targetClean === OWNER || aliases.owner.includes(targetClean) ? OWNER : targetClean
        /**
         * 一条结论写回**整张印象**：看法、猜他怎么看我、信不信他、防什么、欠什么。
         * 一次写完，免得五条轴各写各的、彼此对不上。
         */
        state = noteImpression(state, who, {
          regard: row.regard,
          meta: row.meta,
          trust: row.trust,
          guard: row.guard,
          debt: row.debt,
        })
        const nowImpression = relationOf(state, who)
        console.log(`${config.prefix} companion.impression entity=${entityId} who=${who} regard=${(nowImpression.regard ?? 0).toFixed(2)} trust=${(nowImpression.trust ?? 0).toFixed(2)} guard=${(nowImpression.guard ?? '').slice(0, 20)}`)
        /** 结论原话仍然留档（她以后凭什么这么看他，查得到）。 */
        state = noteRegard(state, who, row.regard ?? 0, row.text)
        /**
         * **结论同时变成一条信念**——它会自迭代。
         *
         * 同一人身上出现新结论 → 旧的下架（`active=false`，留着可查）、新的上架，
         * 并记一条事件说明"她什么时候、因为什么改了主意"。
         * 把握（confidence）取她自报的 `trust`；没写就用看法（regard）的绝对值。
         */
        const beliefConfidence = Math.max(0.2, Math.min(1,
          Math.abs(typeof row.trust === 'number' ? row.trust : (row.regard ?? 0)) * 0.9 + 0.2))
        void noteBelief(entityId, who, row.text, beliefConfidence, row.at).catch(() => undefined)
      }
      await writeLife(COMPANION_LIFE_ROOT, state)
      })
    }
    /**
     * **她对世事的结论，也进图。**
     *
     * [world] 以前只躺在反思本里（翻不到就等于没有）；
     * 进图之后它跟人、跟事连在一起，能被"回忆起"。
     */
    const worldRows = parsed.filter(row => row.kind === 'world')
    for (const row of worldRows) {
      void noteWorld(entityId, row.text, 'rule', row.at).catch(() => undefined)
    }
    /**
     * **她自己认下的"想做成的事"**。
     *
     * 平台一个字不改，只负责存与注入；最多三条，旧的自然靠后。
     */
    /**
     * **办成了的那一件，要销掉。**
     *
     * 2026-11-27 16:2x 拿新基座（§13.3）审出来：`aims` 只增不销，
     * 三条满了互相挤，做成了也没记号——那句"想给自己弄一碗热的东西吃"
     * 会一直挂在她眼前，哪怕她当天就办成了。
     *
     * 只认她自己说的：她在反思里写一行 `[aimdone] 那件事`，就去销。
     * 平台不替她判"这算不算做成了"（基座第一格）。
     */
    const aimDoneSaid = [...text.matchAll(/^\s*\[aimdone\]\s*(.+)$/gm)].map(match => (match[1] ?? '').trim())
    if (aimDoneSaid.length > 0) {
      let doneState = await readLife(COMPANION_LIFE_ROOT, entityId, now)
      for (const said of aimDoneSaid) {
        const before = doneState
        doneState = markAimDone(doneState, said, now)
        if (doneState === before) {
          console.log(`${config.prefix} companion.aimdone-miss entity=${entityId} said=${said.slice(0, 40)}`)
        } else {
          console.log(`${config.prefix} companion.aimdone entity=${entityId} said=${said.slice(0, 40)}`)
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'journal', summary: `办成了一件想做的事：${said.slice(0, 60)}`,
          }).catch(() => undefined)
        }
      }
      await writeLife(COMPANION_LIFE_ROOT, doneState)
    }
    const aimRows = parsed.filter(row => row.kind === 'aim' && typeof row.aim === 'string' && row.aim !== '')
    if (aimRows.length > 0) {
      let state = await readLife(COMPANION_LIFE_ROOT, entityId, now)
      for (const row of aimRows) {
        state = withAim(state, row.aim!, row.at)
        console.log(`${config.prefix} companion.aim entity=${entityId} text=${row.aim!.slice(0, 40)}`)
      }
      await writeLife(COMPANION_LIFE_ROOT, state)
      /**
       * **她自己认下的事，也要有人去做。**
       *
       * 2026-11-27 20:1x 按基座 §3 查出来的空：她的 aims 只进提示词，不进线程。
       * 于是"想给自己弄一碗热的东西吃"挂在那儿一整天，**没有人动手**——
       * 操心三重里缺的正是"先行于自身"（将来）。
       *
       * 现在：这条 aim 认下来的时候，就把它交给她自己的线程（`companionTick`）。
       * 什么时候去做由 `dueOfAim` 定：**白天一个时辰后，夜里认下的第二天早上**——
       * 不给她一个半夜三点去米铺的时刻。
       *
       * 做成了也不替她销账（`markAimDone` 只由她自己说），
       * 平台只负责把"这件事做没做成"摆回她眼前。
       */
      const bookNow: Task[] = [...await readTasks(COMPANION_LIFE_ROOT, entityId).catch(() => [] as readonly Task[])]
      for (const row of aimRows) {
        const aimText = row.aim!.slice(0, 120)
        if (bookNow.some(task => task.aimText === aimText)) continue
        const judged = await judgeIntent(aimText).catch(() => undefined)
        const spec = judged === undefined ? undefined : actionOf(judged)
        if (spec === undefined) {
          console.log(`${config.prefix} companion.aim-task entity=${entityId} id=NONE text=${aimText.slice(0, 24)}`)
          continue
        }
        const base = newTask(spec, row.at, aimText, nextId(bookNow))
        const task: Task = { ...base, dueAt: dueOfAim(row.at), aimText }
        await writeTasks(COMPANION_LIFE_ROOT, entityId, [...bookNow, task]).catch(() => undefined)
        bookNow.push(task)
        console.log(`${config.prefix} companion.aim-task entity=${entityId} id=${task.id}`
          + ` kind=${spec.id} due=${new Date(task.dueAt).toLocaleString('zh-CN')}`)
      }
    }
    /**
     * **她的三观（creed）——她自己写的三句。**
     *
     * 2026-11-27 23:24 —— 这条通道原来**根本不存在**：`creed` 只有读、没有写，
     * 所以她那一格永远是空的。现在她反思时自己写，写完就进下一轮提示词。
     */
    const creedRows = parsed.filter(row => row.kind === 'creed' && row.creed !== undefined)
    if (creedRows.length > 0) {
      const old = await readCreed(COMPANION_LIFE_ROOT, entityId).catch(() => undefined)
      const base = old ?? { lines: [] }
      const lines = [...base.lines]
      for (const row of creedRows) {
        const { key, text } = row.creed!
        const at = lines.findIndex(line => line.key === key)
        if (at >= 0) {
          if (lines[at]!.text === text) continue
          lines[at] = { ...lines[at]!, text, at: row.at, hits: 0, drift: 0 }
          console.log(`${config.prefix} companion.creed-update entity=${entityId} key=${key} text=${text.slice(0, 30)}`)
        } else {
          lines.push({ key, text, at: row.at, hits: 0, drift: 0 })
          console.log(`${config.prefix} companion.creed-add entity=${entityId} key=${key} text=${text.slice(0, 30)}`)
        }
      }
      await writeCreed(COMPANION_LIFE_ROOT, entityId, { ...base, lines }).catch(() => undefined)
    }
    /**
     * **她看出来的"我老是这样"**：写进里子，下一轮开始就进提示词。
     * 这不是平台给她安的标签，是她自己从两件以上的事里看出来的。
     */
    const patternRows = parsed.filter(row => row.kind === 'pattern' && row.when !== undefined && row.then !== undefined)
    if (patternRows.length > 0) {
      let state = await readLife(COMPANION_LIFE_ROOT, entityId, now)
      for (const row of patternRows) {
        state = withPattern(state, { when: row.when!, then: row.then!, at: row.at, cited: row.cited })
        console.log(`${config.prefix} companion.pattern entity=${entityId} when=${row.when!.slice(0, 30)} then=${row.then!.slice(0, 30)}`)
      }
      await writeLife(COMPANION_LIFE_ROOT, state)
    }
    /** 关于某个人的新结论，把同一人的旧结论标成"被取代"——她可以改主意，但旧的留着。 */
    const previous = await readReflections(COMPANION_LIFE_ROOT, entityId)
    for (const row of parsed.filter(item => item.kind === 'person')) {
      const superseded = previous.filter(old => old.kind === 'person' && old.target === row.target && old.supersededBy === undefined)
      if (superseded.length === 0) continue
      await rewriteReflections(COMPANION_LIFE_ROOT, entityId, (await readReflections(COMPANION_LIFE_ROOT, entityId))
        .map(old => (superseded.includes(old) ? { ...old, supersededBy: row.at } : old)))
    }
    await appendTrace(COMPANION_LIFE_ROOT, entityId, {
      at: now, kind: 'journal',
      summary: `反思 ${parsed.length} 条：${parsed.map(row => row.text.slice(0, 20)).join('；')}`,
      payload: { reason, count: parsed.length },
    })
    console.log(`${config.prefix} companion.reflect entity=${entityId} n=${parsed.length} why=${reason} material=${materials.length}`)
    return parsed.length
  }


  /**
   * 某一段谈话的会话号。
   *
   * 一个会话 = 一条对话历史。跟老板的、跟某人的、自己待着的，各自一条，互不污染。
   * 踩过：只用一条历史，她把欧阳克说的茶接在老板问的"书"后面——**串的不是记忆，是上下文**。
   * @param entityId - 谁。
   * @param pair - `owner` / 某人名字 / `self`。
   */
  const pairSessionOf = async (entityId: string, pair: string): Promise<string> => {
    try {
      const rows = JSON.parse(await readFile(REGISTRY_PATH, 'utf8')) as { name?: string; pairSessions?: Record<string, string> }[]
      const row = Array.isArray(rows) ? rows.find(item => item.name === entityId) : undefined
      const stored = row?.pairSessions?.[pair]
      if (typeof stored === 'string' && stored !== '') return stored
    } catch {
      /* 名册还没建：按新会话走 */
    }
    const slug = (text: string): string => text.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 12) || 'x'
    return `session-pair-${slug(entityId)}-${slug(pair)}-${Date.now().toString(36)}`
  }

  /** 把"这段谈话用了哪个会话"记回名册。 */
  const rememberPairSession = async (entityId: string, pair: string, sessionId: string): Promise<void> => {
    try {
      const rows = JSON.parse(await readFile(REGISTRY_PATH, 'utf8')) as { name?: string; pairSessions?: Record<string, string> }[]
      if (!Array.isArray(rows)) return
      const next = rows.map(row => (row.name === entityId
        ? { ...row, pairSessions: { ...(row.pairSessions ?? {}), [pair]: sessionId } }
        : row))
      await writeFile(REGISTRY_PATH, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    } catch (error) {
      console.log(`${config.prefix} pair-session-remember-failed entity=${entityId} pair=${pair} detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
    }
  }

  /**
   * **她来往过的人——只把账翻出来，不替她认朋友。**
   *
   * 2026-12-14 17:34 老板："我很期待她们有了自己的朋友，这样她们就不孤单了……
   * 这一点，将来我从对话中应该能体验出来。"同一句里还有："你别忘记你是局外人。"
   *
   * 所以这里做的只有一件：把 `world/edges.json` 里跟她有关的几行，
   * 配上名录上的档案（性别/岁数/手艺/旁人怎么叫她），交给 `buildSelf`。
   * **亲疏、算不算朋友、要不要去找她，一个字都不写**——那些是她的。
   *
   * @param self - 谁。
   * @param limit - 最多几个（按最近一次排）。
   * @returns `rows` 是最近的前几条；`total` 是账上实际有来往的总人数（不含老板）。
   *   两个一起给，提示词才能说清"窗口外还有几位"，而不是让她把窗口当全图。
   */
  /**
   * **这一刻的世界里谁在哪儿**（第四步 · 陌生人）。
   *
   * 外客不写进 `presence.json`——他们的去处由 `world/guests.json` 说话；
   * 读的时候并进来，所有"屋里还有谁"的路才看得到他们。
   */
  const presenceWithGuestsAt = async (now: number): Promise<{ readonly presence: Record<string, Presence>; readonly guests: readonly Guest[] }> => {
    const raw = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({} as Record<string, Presence>))
    const seeded = await ensureGuests(COMPANION_LIFE_ROOT, now).catch(() => [] as Guest[])
    /** 外客自己走动（按 plan；到点走、排下一趟再来）——读之前先推一步。 */
    const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
    const labelOf = (id: string): string => places.find(row => row.id === id)?.name ?? id
    const guests = await advanceGuests(COMPANION_LIFE_ROOT, now, labelOf).catch(() => seeded)
    return { presence: withGuestPresence(raw, guests, now), guests }
  }

  /** 名字 → 档案（角色包优先；没有包就查外客账；都没有就是 undefined——不编）。 */
  const memberForName = async (name: string, guests: readonly Guest[]): Promise<Member | undefined> => {
    const guest = guests.find(row => row.name === name.trim())
    if (guest !== undefined) return guestMember(guest)
    return memberOf(name).catch(() => undefined)
  }

  /**
   * **碰上了就算初识**（第四步 · 陌生人）：把当下同处的人跟外客碰一面（幂等）。
   * 不调模型、不改别人的位置，只记客观的边 + 她心里那一份"还生"档。
   */
  const meetGuestsHere = async (now: number, people: readonly string[]): Promise<void> => {
    const seeded = await ensureGuests(COMPANION_LIFE_ROOT, now).catch(() => [] as Guest[])
    const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
    const labelOf = (id: string): string => places.find(row => row.id === id)?.name ?? id
    const guests = await advanceGuests(COMPANION_LIFE_ROOT, now, labelOf).catch(() => seeded)
    if (guests.length === 0) return
    const met = await meetGuests(COMPANION_LIFE_ROOT, guests, people, now).catch(() => [])
    for (const row of met) {
      if (!row.first) continue
      console.log(`${config.prefix} guest.meet guest=${row.guest} who=${row.who}`)
    }
  }

  const acquaintancesOf = async (self: string, limit = 4): Promise<{ readonly rows: Acquaintance[]; readonly total: number }> => {
    const rows = await readEdges(COMPANION_LIFE_ROOT).catch(() => [] as Awaited<ReturnType<typeof readEdges>>)
    const guests = await ensureGuests(COMPANION_LIFE_ROOT, Date.now()).catch(() => [] as Guest[])
    /**
     * **她自己的那一半也要带上**：跟这个人走到哪一步、她自己想明白了什么。
     *
     * 平台这一侧只有账（几回、谁先开口）；档位与看法在她自己的 `life.json` 里，
     * 由她来往够多、反思写下而产生。**两边不合并写，只是并排摆**——
     * 合并了就再也分不清"事实"和"我的看法"。
     */
    const life = await readLife(COMPANION_LIFE_ROOT, self, Date.now()).catch(() => undefined)
    const all = edgesOf(rows, self).filter(edge => otherEnd(edge, self) !== OWNER)
    const out: Acquaintance[] = []
    for (const row of all.slice(0, limit)) {
      const name = otherEnd(row, self)
      const member = await memberForName(name, guests)
      const rel = life?.relations?.[name]
      out.push({
        member: member ?? blankMember(name),
        firstAt: row.firstAt,
        lastAt: row.lastAt,
        count: row.count,
        letters: row.letters,
        talks: row.talks,
        lastFrom: row.lastFrom,
        ...(rel?.stage === undefined ? {} : { stage: rel.stage }),
        ...(typeof rel?.note === 'string' && rel.note !== '' ? { note: rel.note } : {}),
        ...(typeof rel?.regard === 'number' ? { regard: rel.regard } : {}),
      })
    }
    return { rows: out, total: all.length }
  }

  /**
   * @param entityId - 谁。
   * @param reason - 为什么动（进日志，事后能查是她自己起意还是被什么催的）。
   * @param pair - 在哪个上下文里动：`self` 自己待着 / 某人。
   * @param force - 跳过当日额度（"该从外面回来了"这类**不由她攒额度**的事）。
   * @param options - 自定义那句提醒、以及要不要把她说的话交给面板（回头补话时用）。
   */
  const selfAct = async (
    entityId: string,
    reason: string,
    pair = 'self',
    force = false,
    options: {
      readonly message?: string
      readonly toProactive?: boolean
      /** 她怎么称呼他（从她上一句里认出来的）；不传就只认"你""您"。 */
      readonly address?: readonly string[]
    } = {},
  ): Promise<boolean> => {
    /**
     * **这一轮她心里那点事。**
     *
     * `reason` 是平台给的由头（身上压迫、心里空、世界敲了一下…），
     * 它一直只进日志、不进提示词——于是她"想动"却不知道为什么想动。
     * 这里把它翻成人话递给她；平台自己的记号（（世界：notice）这种）剔掉。
     */
    const feelings = reason
      .replace(/（(世界|act)[^）]*）/gu, '')
      .replace(/（压迫 [0-9.]+）/gu, '')
      .trim()
    /**
     * 醒来先看一眼信箱：**没有人来叫，他自己也该知道有人找过**。
     * 这是"实体平等"的第二处落地——以前信只能在他跟老板说话时才被看到，
     * 等于"她回了他，可他永远不知道"，那封信就白写了。
     */
    /**
     * 只取**这一段谈话相关**的信。
     * `self` 是自己待着——不看不该看的；跟某人私聊——只他那些。
     * 不然她又会把 A 的话讲到 B 的场合里。
     */
    const lettersIn = await readInbox(COMPANION_LIFE_ROOT, entityId)
    const peerLetters = pair === 'self' ? [] : lettersIn.filter(row => row.from === pair)
    /** **路上的还不算"收到"**（2026-12-14 18:1x：一封信要走一趟路）。 */
    const pendingLetters = peerLetters.filter(row => row.readAt === 0 && isDelivered(row, Date.now()))
    const letterBlockIn = peerLetters.length === 0 ? '' : inboxPrompt(peerLetters, Date.now())
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const expert = rows.find(row => row.name === entityId)
    /**
     * **不再只认陪伴型**：干活型实体也会收到信，也得能醒来看一眼。
     * 谁"该闲得发慌去翻东西"由调用方决定（见 tick 里的 isCompanion），不在这里卡死。
     */
    if (expert === undefined) return false
    const now = Date.now()
    const cap = Number(process.env.DSH_COMPANION_ACT_CAP ?? '') || 6
    const gapMs = Number(process.env.DSH_COMPANION_ACT_MS ?? '') || 20 * 60 * 1000
    /**
     * 额度闸只管"自己待着"那一类。
     *
     * **处理来信不能占这个额度**——踩过：她今天三次自主动作用完，别人来的信就永远不处理，
     * 那封信躺在信箱里一直到明天。人不会因为"今天玩够了"就不看信。
     * 来信这条路另算：同一人 10 分钟内不重复处理就够了（防刷）。
     */
    /**
     * **饿到顶格的人不排队。**
     *
     * 2026-11-27 12:4x 老板："你要对齐基座，把动力因搞清楚。"
     *
     * 动力因就断在这儿：她的"饿"是真的（hunger 1.00），
     * 可"饿 → 动手"只有一条窄路——`selfAct`，一天六次、两次隔二十分钟。
     * 而她一小时前刚用掉一次（出门去食摊），于是只能等。
     * 另一条路是"说话"，宽、立刻有回应，于是饿就消耗在话里了（勒温：替代满足）。
     *
     * 额度是防刷的工程措施，不是分；但**真的需要不该排队**。
     * 饿、渴到 0.95 以上，就是"不办不行"，不受次数与间隔限制——
     * 这不是奖励她，是不许一道防刷的闸决定她吃不上饭。
     */
    const lifeForUrge = await readLife(COMPANION_LIFE_ROOT, entityId, now)
    const urgent = (lifeForUrge.desires.hunger ?? 0) >= 0.95 || (lifeForUrge.desires.thirst ?? 0) >= 0.95
    if (pair === 'self' && !force && !urgent) {
      const traces = await readTrace(COMPANION_LIFE_ROOT, entityId, 24, now)
      const did = traces.filter(row => row.kind === 'self_act')
      if (did.length >= cap) return false
      const last = did.length === 0 ? 0 : did[did.length - 1]!.at
      if (now - last < gapMs) return false
    } else if (pair !== 'self') {
      const traces = await readTrace(COMPANION_LIFE_ROOT, entityId, 1, now)
      const recentPeer = traces.filter(row => row.kind === 'self_act' && row.summary.includes(`（${pair}`))
      const last = recentPeer.length === 0 ? 0 : recentPeer[recentPeer.length - 1]!.at
      if (now - last < 10 * 60 * 1000) return false
    }

    const pack = await packFor(expert.name)
    const life = await readLife(COMPANION_LIFE_ROOT, entityId, now)
    /**
     * **她一个人待着的时候，用的还是同一份"她是谁"**（2026-12-13 18:0x）。
     *
     * 老板："独处那条最要紧——她一天里大部分时间是自己待着，
     * 如果那段时间用的是另一套人格，那统一就只统一了一半。"
     *
     * 以前这里是第三套拼装（`packPersona` 只给人设，`persona` 只给名字），
     * 于是她独处时没有"他是谁"、没有关系、没有记忆、没有未做完的事——
     * 一个人在屋里闲着，跟跟人说话的她不是同一个人。
     *
     * 现在：陪伴型走 `buildSelf`（与屋里同一份实现）；干活型照旧，只给名字和自我介绍
     * （**别给干活型套陪人人设**——一个记账的突然用黄蓉的调子说话，比不说话更糟）。
     */
    let persona = ''
    if (expert.purpose === 'companion') {
      await ensureCommonEvent(COMPANION_LIFE_ROOT, now).catch(() => undefined)
      const selfDataHere = await loadSelfData(COMPANION_LIFE_ROOT, entityId, now)
      for (const failure of selfDataHere.failed) {
        console.log(`${config.prefix} selfdata.fail entity=${entityId} account=${failure.account} file=${failure.file} ${failure.detail}`)
      }
      const placeId = await ownerPlace().catch(() => '')
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const placeName = places.find(row => row.id === placeId)?.name ?? '屋里'
      /**
       * **他叫什么，得是他自己告诉她的。**
       *
       * 2026-12-14 19:29 用户："哪里有什么老板？？？？我就是个普通用户……
       * 同一个 user id，在黄蓉那里可能声称叫张三，王语嫣那里声称叫李四，
       * 如果有一天三个人碰到一起，穿帮了，这才好玩。"
       *
       * 所以平台**不再往提示词里塞一个统一的名字**。她只想得起"他亲口对我说的"
       * （自己的 coord.json）；没听过就是没听过——先叫「他」。
       */
      const coordHere = coordPrompt(selfDataHere.coord) === ''
        ? '【他是谁】\n- 你还没听他说过自己叫什么。\n- 名字是他自己告诉你的；他没说，你就先叫「他」。'
        : coordPrompt(selfDataHere.coord)
      const knownPage = await acquaintancesOf(entityId)
      persona = selfText(buildSelf({
        name: entityId,
        now,
        mode: 'solo',
        place: { id: placeId, name: placeName },
        present: [],
        /** 认得的人：账给她，找不找、算不算朋友，是她的事。 */
        acquaintances: knownPage.rows,
        acquaintancesTotal: knownPage.total,
        heard: '',
        coordText: coordHere,
        officerBlock: '',
        nowBlock: '',
      }, selfDataHere))
    } else {
      persona = pack !== undefined
        ? packPersona(pack, { turns: turnsOf(life), grown: await grownOf(pack.role.name) })
        : `你是${expert.name}。${expert.persona}`
    }
    /**
     * **里子这段要按"跟谁"来说。**
     *
     * 踩过：这一处一直用默认值（对老板），于是欧阳克在给黄蓉写信时，
     * 他的"你此刻"里还写着"你们已经熟了""你猜他这会儿怎么看你"——
     * 那个"他"是老板，不是黄蓉。串的那个人不对。
     *
     * `self`（自己待着）没有对象，就不摆关系那一段。
     */
    const counterpart = pair === 'self' ? '' : pair
    /**
     * **她认识的人，和"屋里空"这件事。**
     *
     * 以前自己待着的时候，提示词里只有"你此刻"，谁都不在。
     * 结果欧阳克给黄蓉写过 13 封信，之后再没写过——不是不想，是**没人让他想起她**。
     * 这里只报事实：有谁跟她有过往来、最近一次多久前、她这会儿是不是想找人。
     * **不推荐给谁写**，那只她定。
     *
     * 2026-12-14 17:34 之后：陪伴型这一段已经进了 `buildSelf`（`past.acquaintances`），
     * **这里不再拼第二遍**——同一个人在同一个提示词里出现两次，她会当成两个人。
     * 干活型没有 `buildSelf`，仍旧在这里补一句。
     */
    const edgeRows = await readEdges(COMPANION_LIFE_ROOT).catch(() => [] as Awaited<ReturnType<typeof readEdges>>)
    const known = edgesOf(edgeRows, entityId).filter(row => otherEnd(row, entityId) !== OWNER).slice(0, 4)
    const lonely = (life.desires.belonging ?? 0) >= DESIRES.belonging.threshold
      || (life.desires.recognition ?? 0) >= DESIRES.recognition.threshold
      || (life.desires.intimacy ?? 0) >= DESIRES.intimacy.threshold
    const peopleBlock = expert.purpose === 'companion' || known.length === 0
      ? ''
      : [
        lonely ? '【屋里空】' : '【你还认得的人】',
        ...known.map(row => `- ${otherEnd(row, entityId)}：${edgeLine(row, now).replace(/^[^：]*：/, '')}`),
        lonely
          ? '心里空、想找个人说话的时候，你可以给他写一封（send_to）；写不写、写给谁，你定。'
          : '',
      ].filter(part => part !== '').join('\n')
    if (known.length > 0) {
      console.log(`${config.prefix} companion.people entity=${entityId} lonely=${lonely}`
        + ` known=${known.map(row => otherEnd(row, entityId)).join(',')}`)
    }
    {
      /** 自主动作的实际提示词落地，供核人称（三条支线与主对话不是同一套拼装）。 */
      /**
       * **她一个人待着的时候，也得看见自己答应过的事。**
       *
       * 2026-11-26 19:35 查李师师那次：她答应了"回去就照镜子"，
       * `promises` 里真的记了一条（机制是通的），
       * 可她一个人待着（self_act）时，提示词只有 `persona + 你此刻`——
       * **承诺只在她跟人说话时才出现**。
       *
       * 于是该去办的那一刻，她看不见自己要办什么。
       * 这不是她懒，是"要办的事"在那一刻不在场（勒温：没有在场的意向，没有张力）。
       */
      const selfPromises = await readPromises(COMPANION_LIFE_ROOT, entityId).catch(() => [])
      const selfPromiseBlock = promisePrompt(selfPromises, now)
      const body = `${persona}\n\n【你此刻】\n${selfStateText(life, now, counterpart)}`
        + (selfPromiseBlock === '' ? '' : `\n\n${selfPromiseBlock}`)
      void (async () => {
        try {
          const { writeFile, mkdir } = await import('node:fs/promises')
          await mkdir('/tmp/mozhi-prompts', { recursive: true })
          await writeFile(`/tmp/mozhi-prompts/${entityId}-selfact.txt`, body, 'utf8')
        } catch { /* 不影响 */ }
      })()
    }
    const spec = {
      name: expert.name,
      persona: `${persona}\n\n【你此刻】\n${selfStateText(life, now, counterpart)}`
        + (peopleBlock === '' ? '' : `\n\n${peopleBlock}`)
        + (letterBlockIn === '' ? '' : `\n\n${letterBlockIn}`),
      tools: handsFor(
        /**
         * **`read_image` 也得给。**
         *
         * 2026-11-25 23:07 实测：他递了一张纸进去，她答"看画的那只手不在我这儿"——
         * 查日志，`visible` 里确实没有 `read_image`。
         * 而代码注释里明明写着"read_image 是她真需要的，而且给不给由注册表决定"。
         * **注释说要有，代码没给。** 跟下面 `memory_recall` 是同一类漏。
         *
         * 它跟"碰文件系统的手"不是一回事：那几只碰的是这个工作区，
         * 而 `read_image` 碰的是递到她眼前的一张纸。
         */
        [...new Set([...ownHands(expert.tools).filter(tool => !BUSINESS_TOOLS.has(tool)), 'memory_recall', 'read_image'])],
        await (async (): Promise<'full' | 'pocket'> => {
          /**
           * **写作岗位不受"她人在哪儿"管——她一直坐在案前。**
           *
           * 踩过（2026-12-05）：司墨要提一批修改，两只手（`chapter_read`、`proposal_list`）
           * 全回"这只手现在不在你身上"。查日志：
           *   `setup expert=司墨 visible=["memory_recall"]`
           * 31 只写作工具被筛成 1 只。
           *
           * 根因是下面这段——它是**陪伴型**的规则：人出门了，手边只剩口袋里的东西
           * （`POCKET_HANDS` = send_to / act / look_around / memory_recall…）。
           * 写作岗位没有"出门"这回事：`chapter_read` 不是随身带的，
           * 是她案头那本册子。可它照样被 `hands === 'pocket'` 筛掉了。
           *
           * 判据用 `purpose`，跟 14313 行那条路一致：
           * 只有陪伴型有"出门"这回事；别的岗位一直 `full`。
           */
          if (expert.purpose !== 'companion') return 'full'
          /** 她人在外面，手边只有口袋里的东西——跟自己待着时一样，得按地方来。 */
          const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
          if (isHome(all, entityId, Date.now())) return 'full'
          const here = presenceOf(all, entityId, Date.now())
          const places = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
          return findPlace(places, here.place)?.hands ?? 'pocket'
        })(),
      ),
      visible: ownHands(expert.visible ?? []).filter(tool => !BUSINESS_TOOLS.has(tool)),
      roleId: expert.roleId,
    }

    try {
      /**
       * 这一段谈话用它自己的会话：`self` 有自己的一份，跟某人的私聊也各有一份。
       * 老板那条路仍然用名册里的主会话（见 expert/say）——两者互不污染。
       */
      const pairSession = pair === 'owner' ? expert.sessionId : await pairSessionOf(entityId, pair)
      const resolved = await ensureExpert(
        { agents: optionalService<{ create(options: never): Promise<never>; resume(options: never): Promise<never> }>(ctx, 'agents') } as unknown as Parameters<typeof ensureExpert>[0],
        spec,
        {
          rbacRole: expert.roleId,
          budgetMounted: optionalService<unknown>(ctx, 'tenantBudget') !== undefined,
          auditMounted: optionalService<unknown>(ctx, 'auditBus') !== undefined,
        },
        pairSession,
        { provider: currentModel().provider, model: currentModel().model },
        hostAgentForTools,
        await roomOf(entityId),
        pair,
      )
      /**
       * **self 也要记。**
       *
       * 踩过：只有跟某人的私聊才写 `pairSessions`，独处那条每次新建会话——
       * 于是她"自己待着"没有连续的历史，而且她那只手（self_care / write_journal）
       * 靠会话号反查身份，查不到就全报"没认出来你是谁"。
       * 也就是说：她写着"去倒了碗热水"，其实根本没调成——工具是被身份卡死的。
       */
      if (pair !== 'owner' && resolved.sessionId !== pairSession) {
        await rememberPairSession(entityId, pair, resolved.sessionId)
      }
      const agentId = resolved.handle.agent.id
      /**
       * **这里不能回写 `sessionId`。**
       *
       * 踩过（十分钟内就炸了）：自主动作再造身体时，把"这一段谈话的会话号"
       * 写进了名册的**主会话字段**，于是老板再说话，平台去 resume 一个
       * 正被私聊占着的身体 → `session is already owned by an active write handle`，
       * 面板上连续两次"这句没送到"。
       * 分段会话只写 pairSessions（见上面 rememberPairSession），主会话号由 expert/say 管。
       */
      const said: string[] = []
      const acted: string[] = []
      /**
       * **在 agent 自己的 scope 里监听**（2026-11-29 查实，今天最要紧的一处）。
       *
       * 原来是 `ctx.on(...)`——插件根上下文。看起来对，其实**一条都收不到**。
       * 证据在 DSH 自己身上：`packages/core/agent-loop/src/agent.ts:364`
       *   `this.ctx.on('session/event', ...)`
       * —— 它监听的是 **agent 自己的 `this.ctx`**（`this.ctx = this.scope.ctx`，:148）；
       * 而 `agentEvents(loopCtx, this)` 发事件时，scope 也是那个 agent。
       *
       * cordis 的 scoped event 不往父级冒：**在根上听，听不到子 scope 里的事**。
       * 所以 `session/event`（她说了什么）、`tools/result`（她动了什么手）、
       * `agent/error`（她跑挂了）——**三样全丢了**，
       * 日志上就只剩下 `said=0 acted=0`，跟"她不想动"一模一样。
       */
      const busFace = resolved.handle.agent.ctx as unknown as { on(event: string, listener: (...args: never[]) => void): () => void }
      /**
       * **agent 里抛的错，`kick` 会吞掉**（2026-11-29 查实）。
       *
       * `packages/core/agent-loop/src/agent.ts:268` 的 `kick()`：
       *   `catch (_error) { /* Reported failures are contained at the driver boundary *\/ }`
       * —— 错误只在 `agent/error` 事件里报一次，别处看不见。
       *
       * 所以我们只订阅 `session/event` 和 `tools/result` 的时候，
       * **她跑挂了跟"她没说话"在日志上长得一模一样**（都是 said=0 acted=0）。
       * 这条订阅就是为了把这两件事分开。
       */
      const offAgentError = busFace.on('agent/error', (payload: { error?: unknown }) => {
        const err = payload?.error as { message?: string } | undefined
        console.log(`${config.prefix} companion.agent-error entity=${entityId} agent=${agentId}`
          + ` detail=${String(err?.message ?? payload?.error ?? 'unknown').slice(0, 200)}`)
      })
      /**
       * **这一条是判生死的**（2026-11-29）。
       *
       * `agent/status` 在每次 phase 变化时发（`agent.ts:166`）。
       * 如果它一次都不来，说明 **agent 压根没被唤醒** ——
       * 那问题在 `followup`/`wakeDriver`，不在模型。
       * 如果它来了（比如 `running`），说明 agent 跑了、只是没说话 ——
       * 那问题在上下文或模型。
       */
      let sawStatus = 0
      const offStatus = busFace.on('agent/status', (payload: { status?: unknown }) => {
        sawStatus += 1
        console.log(`${config.prefix} companion.agent-status entity=${entityId} status=${String(payload?.status)} n=${sawStatus}`)
      })
      const offMessage = busFace.on('session/event', (session: { header?: { id?: string }; id?: string }, event: { type?: string; data?: unknown }) => {
        if ((session.header?.id ?? session.id) !== agentId || event.type !== 'assistant/message') return
        const data = event.data as { message?: { content?: readonly { type?: string; text?: string }[] }; content?: readonly { type?: string; text?: string }[] } | undefined
        const blocks = data?.message?.content ?? data?.content ?? []
        const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('').trim()
        if (text !== '') said.push(text)
      })
      const offTool = busFace.on('tools/result', (exec: { agent?: { id?: string }; name?: string }, result: { isError?: boolean }) => {
        if (String(exec.agent?.id) !== agentId) return
        /** 只有真的动过手才算“做过事”——被拒的不算，省得记成“她努力过”。 */
        if (result.isError !== true) acted.push(String(exec.name))
      })
      try {
        /**
         * **她这一轮走自己的循环，不走 harness 的 agent**（2026-11-29 修）。
         *
         * 这是今天最重要的一处改动，理由不是"图省事"，是**对照出来的**：
         *
         *   老板跟她说话（`/copilot/entity/say`）走的是 `runCompanionTurn`
         *   —— 那条路一直是好的（`own-loop entity=... said=57`）。
         *   她自己待着（这里）走的是 `ensureExpert` + `followup`
         *   —— 从今天 15:00 起，`said=0 acted=0`，agent 跑一轮（status running→idle）
         *      但 session 里零条对话，也没有 agent/error。
         *
         *   同一个人、同一个模型、同一套工具，**差别只在走哪条循环**。
         *   所以把这条也换成能工作的那条。**不是我新造一个，是搬现成的。**
         *
         * 走这条路**不绕过任何护栏**：工具仍然经过 `companionTools.run`
         * （白名单在 `schemaOf(handsLeft)` 里定），记忆仍然落库，
         * trace 仍然由工具自己写。
         */
        const handsLeft = handsFor(
          [...new Set([...ownHands(expert.tools).filter(tool => !BUSINESS_TOOLS.has(tool)), 'memory_recall', 'read_image'])],
          'pocket',
        )
        const loop = await runCompanionTurn({
          system: spec.persona,
          /**
           * **"你为什么想动"必须进提示词。**
           *
           * 2026-12-14 15:4x 查出来的：`reason` 一直只写进日志和 trace，
           * 她读到的是同一句"没人叫你，想干点什么就去干"——
           * **她从来不知道自己为什么想动**，只能从数字里猜。
           *
           * 老板 14:15："主动想说话……还是满足自己内心的欲望。这是主动性的本质。"
           * 那"欲望过线"这件事就得摆在她眼前：是身上叫了，还是心里空，还是答应了的事到期。
           * 几个由头一起给（不排优先级），**她自己权衡**。
           */
          user: options.message
            ?? ('（没人叫你。你自己待着，手上有空。'
              + (feelings === '' ? '' : `这会儿你心里有这点事：${feelings}。`)
              + '想干点什么就去干——翻翻自己的东西、找点新鲜的、喝口水都行；'
              + '也可以出门（go_out）去藏书楼、茶馆、市集坐一阵——'
              + '**心里空的时候，去有人的地方坐一会儿，比在屋里坐着强**；'
              + '不想动就回一句“不干什么”。'
              + '真做了什么，用 write_journal 记一行到日记里，别只在嘴上说。）'),
          tools: companionTools?.schemaOf(handsLeft) ?? [],
          stream: options2 => ctx.llm.stream({
            provider: currentModel().provider,
            model: currentModel().model,
            ...(options2 as Record<string, unknown>),
          } as never) as never,
          runTool: async (name, args) => companionTools === undefined
            ? { ok: false, line: '（她这会儿没有手。）' }
            : companionTools.run(name, args, expert.name),
          maxSteps: 6,
        })
        if (loop.text !== '') said.push(loop.text)
        for (const step of loop.steps) {
          /** 做成了才算"动过手"；没做成的不算。见 `entity/say` 同一段。 */
          if (step.ok) acted.push(step.tool)
          else console.log(`${config.prefix} self-loop-step entity=${entityId} tool=${step.tool} why=${step.line.slice(0, 40)}`)
        }
        console.log(`${config.prefix} self-own-loop entity=${entityId} why=${reason}`
          + ` rounds=${loop.rounds} steps=${loop.steps.length}`
          + ` in=${loop.usage.inputTokens} out=${loop.usage.outputTokens} said=${loop.text.length}`)
      } finally {
        offMessage()
        offTool()
        offAgentError()
        offStatus()
      }
      /** 看过了就算读过；回不回由他自己定（回的那条在 send_to 里落盘）。 */
      if (pendingLetters.length > 0) {
        /** 只标这一段谈话里的那些，不碰别人的信。 */
        const seen = new Set(pendingLetters.map(row => row.id))
        await writeInbox(COMPANION_LIFE_ROOT, entityId,
          lettersIn.map(row => (seen.has(row.id) ? { ...row, readAt: Date.now() } : row))).catch(() => undefined)
      }
      /**
       * `<!--to:…-->` 是她的自报：**这句是给谁的**。
       *
       * 动作标记可以不写、独白可以偏偏长得像话，所以让她自己标一句最省事；
       * 平台只负责把标记收走——它绝不能漏到她的话里。
       */
      const utterance = said.join('\n').trim()
      const summary = parseTo(said.join(' ').trim()).text.slice(0, 200)
      const hands = [...new Set(acted)]
      /**
       * 补话这一支**不用动手**：她只要把那半句说出来就够了。
       * 判"没动手"的规矩是为"自己找事做"立的，别拿它卡住"把话说完"。
       *
       * 但"说出来"不等于"说给他听"：这一支原先直接把 `summary` 推进队列，
       * 于是妲己在茶馆站着看人卖字画，把「还坐着呢。……我在这儿站了一炷香了。」
       * 推到了他面板上。现在同样过一遍"是不是对他说的话"。
       */
      if (hands.length === 0 && options.toProactive === true && summary !== '') {
        const picked = pickProactive([utterance], { address: options.address })
        if (picked === null) {
          const why = parseTo(utterance).to === 'self'
            ? '她自己标了：这是心里话'
            : checkAddressedToHim(utterance, { address: options.address }).why
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: Date.now(), kind: 'probe', summary: `不补：${summary.slice(0, 60)}`, payload: { reason, pair, decided: 'silent', why },
          })
          console.log(`${config.prefix} companion.late-reply-dropped entity=${entityId} why=${reason} detail=${why}`)
          return false
        }
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: Date.now(), kind: 'probe', summary: `补话：${picked.text.slice(0, 60)}`, payload: { reason, pair },
        })
        await pushProactive(entityId, picked.text.slice(0, 300), reason, Date.now()).catch(() => undefined)
        console.log(`${config.prefix} companion.late-reply entity=${entityId} why=${reason} chars=${picked.text.length}`)
        return true
      }
      if (hands.length === 0) {
        await appendTrace(COMPANION_LIFE_ROOT, entityId, { at: Date.now(), kind: 'self_act', summary: `没动手：${summary === '' ? '（无话）' : summary}`, payload: { reason, acted: [] } })
        console.log(`${config.prefix} companion.self-act entity=${entityId} acted=none why=${reason}`)
        return false
      }
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: Date.now(), kind: 'self_act',
        summary: pair === 'self' ? `动了手：${hands.join('、')}｜${summary}` : `（${pair}来信）动了手：${hands.join('、')}｜${summary}`,
        /**
         * `via` 区分这一次是**压力推的**还是**世界给的**。
         *
         * 用途：世界通路和压力通路互相刹车——同一刻两件事一起来，她会像被遥控。
         * 从 reason 里认（"（世界：notice）"这个记号是我们自己加的）。
         */
        payload: { reason, acted: hands, pair, via: reason.includes('（世界：') ? 'world' : 'inside' },
      })
      console.log(`${config.prefix} companion.self-act entity=${entityId} acted=${hands.join('+')} why=${reason} chars=${summary.length}`)
      /**
       * 回头补的那半句话要交到面板上——**不是插进会话**。
       * 会话是两个人按时间说的话，平台替她插一句就是冒充时序；
       * 队列由面板取走再显示，才算她真的说了。
       */
      if (options.toProactive === true && said.length > 0) {
        /**
         * 有话要说，也得是**对他说的**才算数（同上面那条）。
         * 动手那一路（出门、翻书、喝水）的独白一律留在日记里——他看不看得见，
         * 取决于她有没有开口叫他，而不是取决于平台把哪一段推给他。
         */
        const picked = pickProactive([utterance], { address: options.address })
        if (picked !== null) {
          await pushProactive(entityId, picked.text.slice(0, 300), reason, Date.now()).catch(() => undefined)
        } else {
          console.log(`${config.prefix} companion.proactive-dropped entity=${entityId} why=${reason} detail=${checkAddressedToHim(utterance, { address: options.address }).why}`)
        }
      }
      return true
    } catch (error) {
      console.log(`${config.prefix} companion.self-act-failed entity=${entityId} detail=${String((error as Error)?.message ?? error).slice(0, 160)}`)
      return false
    }
  }

  /**
   * **问模型，并把"问了什么、答了什么"记进切脉。**
   *
   * 老板 2026-12-13 20:10："对于元 LLM，输入输出都重要。"
   *
   * 对。元 LLM（记忆官、反思、自画像、一天收账）写下的东西会直接变成她提示词里的某一段，
   * 但过去这些调用在切脉里**一条都看不到**——原因不是没埋，是埋点只认交互上下文
   * （`pulseHere` 依赖 `pulseScope`），而后台任务根本没有那个上下文。
   *
   * 所以这里显式带 `actor`，走 `pulseMeta`：**输入（system/user）原样存，输出原样存**。
   * 体量换真相：调一次存几 KB，一天几十次，切脉还存得起；而少了输入，
   * 就永远答不出"它凭什么写下这一句"——三观长成"水舀了还会满"就是这么被漏掉的。
   *
   * @param options.label - 人话名字（记忆官 / 反思 / 自画像 / 一天收账 / 三观重算）。
   * @param options.actor - 谁（归一后的名字）。
   */
  const metaCall = async (options: {
    readonly label: string
    readonly actor: string
    readonly system: string
    readonly user: string
    readonly maxTokens?: number
  }): Promise<string> => {
    const started = Date.now()
    let out = ''
    try {
      for await (const chunk of ctx.llm.stream({
        provider: currentModel().provider,
        model: currentModel().model,
        ...options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens },
        messages: [
          { role: 'system', content: [{ type: 'text', text: options.system }] },
          { role: 'user', content: [{ type: 'text', text: options.user }] },
        ],
      } as never)) {
        const typed = chunk as { type?: string; text?: string }
        if (typed.type === 'text-delta' && typeof typed.text === 'string') out += typed.text
      }
      return out
    } finally {
      const ms = Date.now() - started
      pulseMeta({
        actor: options.actor,
        step: `${options.label}：进 ${options.system.length + options.user.length} 字 / 出 ${out.length} 字 / ${(ms / 1000).toFixed(1)}s`,
        data: {
          meta: options.label,
          system: options.system,
          user: options.user,
          out,
          'duration.ms': ms,
        },
      })
    }
  }

  /**
   * **让她从小传里认一次自己（同一个名字只跑一次）。**
   *
   * 为什么抽成函数：这段逻辑原来内联在 `/copilot/entity/say` 里，
   * 而那一路对陪伴型是 **409 直接 return**，它写在 return 之后——永远到不了。
   * 症状不是"报错"，是**她心里没有她自己**：王语嫣的 `creed.json` 里
   * `from:'backstory'` 零条，提示词从头到尾没有一句"我是谁"。
   *
   * 她真正的门口在屋里（`speakInPlace`），所以生成也挂在那儿。
   * 只跑一次：`ensureSelfImage` 自己看 `creed` 里有没有 `from:'backstory'`。
   * 失败静默——她可以暂时没有底色，但不能因此不说话。
   */
  const ensureSelfOnce = (name: string): void => {
    void (async () => {
      const dir = await packDirOf(name).catch(() => '')
      if (dir === '') return
      await ensureSelfImage({
        root: COMPANION_LIFE_ROOT,
        name,
        packDir: dir,
        at: Date.now(),
        generate: (system, user) => metaCall({ label: '自画像', actor: name, system, user }),
      })
    })().catch((error: unknown) => {
      console.log(`${config.prefix} selfimage.failed name=${name} detail=${String((error as Error)?.message ?? error).slice(0, 160)}`)
    })
  }

  /**
   * 谁这会儿正在收账（防重入）。
   *
   * tick 每轮都过一遍，收账要调两次模型、跑几十秒；没有这个集合，
   * 同一分钟里会叠两三次——账本还是幂等的，模型费是真金白银。
   */
  const lifebookRunning = new Set<string>()

  /**
   * **一天收一次账**（2026-12-13 老板定的"小传自动生长"）。
   *
   * 老板的原话："当下发生的有意义的历史会被追加进入这个小传，然后定期统一的从小传生成三观。"
   *
   * 所以这里做两步，一天只做一遍：
   *   ① **记**：把今天有分量的事交给她自己的 LLM 判，挑中的进 `life-events.ndjson`（冷写）；
   *   ② **认**：`rebuildCreed` 满足条件（有新增 + 满 7 天 / 首次）就从"出身 + 后来的事"重算那三句。
   *
   * 为什么不放进对话里：这件事会调两次模型，一次几十秒。
   * 她说话不该等这个，也不该因为她今天没开口就不记账——**她的日子不是只有跟老板说话的那几分钟**。
   *
   * 为什么按"天"：一生不是流水账。判得太勤，她会把每小时的小事都当成命运。
   */
  const settleLifebook = async (entityId: string, now: number): Promise<void> => {
    const recent = await readTrace(COMPANION_LIFE_ROOT, entityId, 36, now).catch(() => [])
    const last = recent.filter(row => row.kind === 'lifebook').map(row => row.at).pop() ?? 0
    /** 同一天已经收过账就走——**先看账本自己的记录，不看文件时间戳**（那个会被别的写动）。 */
    if (last > 0 && localDay(last) === localDay(now)) return
    const today = localDay(now)
    /**
     * 留下的不只是那句话，还有它**发生在什么时候**。
     *
     * 第一版把每一件的时刻都写成 `now`（收账那一刻），于是同一天记的三件事
     * 时间戳一模一样——她的一生就没有先后了。判"哪件事值得记"时模型会回一个
     * `index`（对应下面第几条），用它把原事件的时刻取回来。
     */
    const happenedRows = recent
      .filter(row => localDay(row.at) === today)
      .filter(row => ['act_done', 'act_failed', 'act_claimed', 'speak', 'felt', 'feel', 'self_act', 'world', 'stage_up', 'stage_down'].includes(row.kind))
      .map(row => ({ at: row.at, text: row.summary.slice(0, 90) }))
      .slice(-12)
    const happened = happenedRows.map(row => row.text)
    /** 一天什么都没发生就不判——**不许用空素材逼模型编一件"值得记的事"**。 */
    if (happened.length === 0) return
    let picked: { index: number; what: string; why: string }[] = []
    try {
      const request = lifebookJudgePrompt(entityId, happened)
      picked = parseLifebookJudge(await metaCall({
        label: '一天收账',
        actor: entityId,
        system: request.system,
        user: request.user,
      }))
    } catch (error) {
      console.log(`${config.prefix} lifebook.judge-failed entity=${entityId} detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
      return
    }
    /**
     * **同一天同一句话只进一次账。**
     *
     * ref 用「当天零点 + 原话」，不用 `now`——否则同一天重跑一次，
     * 每一件都会因为时刻不同而变成"新事"，账本一天长两遍。
     */
    const dayStart = new Date(now)
    dayStart.setHours(0, 0, 0, 0)
    const result = await appendLifeEvents(
      COMPANION_LIFE_ROOT,
      entityId,
      picked.map(row => ({
        ref: lifeEventRef('life', dayStart.getTime(), row.what),
        /** 取回它真正发生的时刻（`index` 对应 happened 里的第几条）；指不回来就记成此刻。 */
        at: happenedRows[row.index - 1]?.at ?? now,
        what: row.what,
        why: row.why,
      })),
    ).catch(() => ({ added: 0, duplicate: 0, rejected: [] as { what: string; why: string }[] }))
    /** 被冷写校验挡下的，**照原样记日志**——不许默默吃掉她说过的话。 */
    for (const row of result.rejected) {
      console.log(`${config.prefix} lifebook.rejected entity=${entityId} what=${row.what.slice(0, 40)} why=${row.why.slice(0, 20)}`)
    }
    await appendTrace(COMPANION_LIFE_ROOT, entityId, {
      at: now,
      kind: 'lifebook',
      summary: `一生：看 ${happened.length} 件，记 ${result.added} 件${result.rejected.length > 0 ? `，挡下 ${result.rejected.length} 件` : ''}`,
      payload: { added: result.added, duplicate: result.duplicate, rejected: result.rejected.length },
    }).catch(() => undefined)
    const dir = await packDirOf(entityId).catch(() => '')
    if (dir === '') return
    const rebuilt = await rebuildCreed({
      root: COMPANION_LIFE_ROOT,
      name: entityId,
      packDir: dir,
      generate: (system, user) => metaCall({ label: '三观重算', actor: entityId, system, user }),
      at: now,
    }).catch((error: unknown) => ({
      rebuilt: false,
      why: `error:${String((error as Error)?.message ?? error).slice(0, 40)}`,
      events: 0,
      keys: [] as string[],
    }))
    console.log(`${config.prefix} lifebook.rebuild entity=${entityId} rebuilt=${rebuilt.rebuilt} why=${rebuilt.why || 'ok'} events=${rebuilt.events} keys=${rebuilt.keys.join(',')}`)
  }

  /**
   * 让她自己决定要不要再说一句（沉默追问）。
   *
   * 这里**只给上下文，不给台词**：告诉她自己什么状态、他多久没回，
   * 然后问她要不要开口。她说 `[不说]` 就真的不说——这也是她的权利，
   * 而且比硬凑一句“在吗”像人。
   */
  /**
   * **在一间屋里答一句话。**
   *
   * 跟 `expert/say` 的区别：这是在"那个地方"的上下文里说的——她听得见屋里刚才
   * 别人说了什么，也看得见老板就在这儿。会话按 `place:<id>` 分段，所以茶馆里的话
   * 不会串到她跟老板的私聊里。
   *
   * 她可以不说：茶馆里有人开口，不是每个人都得应。沉默也是当场的一部分。
   * @param entityId - 谁。
   * @param placeId - 哪间屋。
   * @param placeName - 那间屋的名字（进提示词）。
   * @param heard - 老板刚说的那句。
   * @returns 她说的（没说不返回）。
   */
  const speakInPlace = async (
    entityId: string,
    placeId: string,
    placeName: string,
    heard: string,
    /**
     * **这一句是谁说的。**
     *
     * 2026-12-14 13:58 老板："多人在场的时候，假如有一个人说话，
     * 其他在场者自己判断这话是对谁说的，自己决策要不要回话。"
     *
     * 原来这个位置只有"老板刚说"——因为说话的只可能是老板。
     * 现在说话者可能是在场的任何一个成员（人或 agent），
     * 所以它必须是个参数，而且提示词里要让她知道**是谁在说**。
     */
    speaker = '',
    /**
     * **场合：不是"谁说了什么"，是"这会儿发生了什么"。**
     *
     * 老板 2026-12-14 14:15："一个人自己主动想说话是什么原因？
     * 还是满足自己内心的欲望，或者像达成某种目标。这就是主动性的本质。"
     *
     * 所以有些开口不是被一句话勾起来的，是被**她自己的处境**顶上来的：
     * 身上那股想跟人说句话的劲儿（belonging / recognition / curiosity 过线）。
     * 这种时候没有"他刚说"，只有一个"你这会儿怎么了"。
     */
    occasion = '',
    /**
     * **这句是不是冲她说的。**
     *
     * 老板 15:33："旁人可以听见，规则上也能插嘴，但一般不会。"
     *
     * 所以提示词要分两种处境：
     * - 被点到：正常接；
     * - 旁听：**听见了，但不是冲你来的**——要接也可以，只是别抢话。
     * 这两句差别很大，写混了她要么没反应，要么见谁都抢。
     */
    addressed = true,
  ): Promise<string> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const expert = rows.find(row => row.name === entityId)
    if (expert === undefined) return ''
    /**
     * **"我是谁"要在她真正的门口生成**（2026-12-13 19:3x）。
     *
     * 这一步原来抄在 `/copilot/entity/say` 里，而那条路对陪伴型是
     * **409 直接 return**——它写在 return 之后，永远执行不到。
     * 于是：李师师那三条 `from:'backstory'` 是我手工跑出来的，
     * 王语嫣一条都没有，提示词里从头到尾没有一句"我是谁"。
     *
     * 现在挂在屋里这条路（她唯一的入口）。仍然 `void` + 不拦话：
     * 生成失败就当她没有底色，**不能因此不说话**。
     */
    ensureSelfOnce(expert.name)
    /**
     * **他说的话先进图库，记忆官才翻得到。**
     *
     * 见下面那段（她的话）的长注释：屋里这条路原来两头都不写，
     * 于是图库里的"最近"永远是半个月前。
     */
    void noteUtterance(entityId, 'user', heard, Date.now()).catch(() => undefined)
    /**
     * **这一轮从"她还没开口"就开始记。**
     *
     * 老板 2026-12-13 20:33：贴出她那一轮的提示词问"明显还只有主 LLM 的"。
     *
     * 对了一半：记记忆官的那次调用**发生在 enterWith 之前**，那时候还没有 trace，
     * 于是它被记到 `meta:<名>` 这条独立流里——**不在这一轮里**。
     * 切脉点开这一轮，看到的就只有 turn.start / prompt.assembled / reply / turn.end。
     *
     * 所以 trace 要在这儿就建：凡是为这一句做的判断（记忆官、反思…），
     * 都落在同一个 trace 上。点开一轮，"替她想的那几步"和"她说的那句"是同一张卡。
     */
    const roomTrace = newTraceId()
    pulseScope.enterWith({ trace: roomTrace, actor: memoryEntity(entityId), handle: 'owner' })
    const now = Date.now()
    /**
     * **pack 要读回来**：记忆官需要"她是谁"这份卡（第一人称），
     * 不然它写出来的"她此刻"是任何人在这些数值下的样子。
     */
    const pack = await packFor(entityId).catch(() => undefined)
    const log = await readRoom(COMPANION_LIFE_ROOT, placeId, 10)
    /**
     * **屋里这一条也要有她的"底色"**（2026-12-13 16:46）。
     *
     * 老板贴出屋里的提示词问"你修改了个啥"——我改的是私聊那条路，
     * 屋里这条走的是另一个人设生成器（`packPersona`），**底色一个字都没进来**。
     * 同一个功能有两条路，改一条不算改。
     *
     * 这里补两样：
     *   一、`creedPrompt`：她从小传里认下的三句（底色）+ 后来改的（增量）；
     *   二、`turns` 用真实相处段数，不再写死 1——**否则「刚认识」和「已经熟了」会同时在**。
     */
    /**
     * 人设（`packPersona` / `companionPersona`）不再在屋里单独拼——
     * `buildSelf` 里已经含底色、增量、规律这几样，那是"她是谁"的同一份实现。
     * 门派不同（有没有 pack）只影响"她自己的来历"怎么写，那属于 persona 段，归 `buildSelf` 管。
     */
    /**
     * **屋里这条顺序也要按 API 特性排**（2026-12-13 17:0x）。
     *
     * 上一版我把 `base` 放最前、`creed` 放它后面——结果老板贴出来的屋里提示词
     * 第一句是"身上不舒坦 → 先把事办完"。原因不是顺序没生效，是**`base` 里已经没剩什么了**：
     * 名字删了、年龄删了、来历不摘、never 删了、voice/examples 删了，
     * `packPersona` 现在几乎只剩下"规律"这一块（那是材料）。
     *
     * 所以顺序必须是：**底色（她是谁）→ 材料（规律/说话样子）→ 此刻 → 刚才 → 场合。**
     * 依据 Lost in the Middle：开头与结尾最强，中间最弱；"她是谁"是读后面一切的过滤器，必须打头。
     */
    /**
     * **顺序按"人怎么醒来"排，不按字段排**（2026-12-13 17:1x 第二版）。
     *
     * 上一版我把底色放在最前，理由是"它是过滤器"。老板判：顺序没搞对。
     * 他给的例子是**昏睡三天醒来**——那时候人第一眼要知道的不是"我是谁"，
     * 是"**我在哪儿、什么时辰、谁在旁边**"。自我确认是第二步（认出自己），不是第一步。
     *
     * 而 API 特性（Lost in the Middle，arXiv 2307.03172）正好支持同一个顺序：
     * 开头最强 → 放"她此刻在哪、跟谁"（这是她读后面一切的入口）；
     * 中间最弱 → 放材料（规律、旧事）——查得到就行；
     * 结尾最强 → 放"这一句怎么说"（场合、格式）。
     *
     * 所以屋里这份是：
     *   ① 她在哪、什么时辰
     *   ② 她是谁（底色）
     *   ③ 材料（规律、说话样子）
     *   ④ 此刻身上最清楚的一件
     *   ⑤ 刚才这屋里说过什么
     *   ⑥ 场合要求
     */
    /**
     * **他是谁——屋里这条路从来没有过。**
     *
     * 2026-12-13 17:14，老板炸了："她连我是谁都记不住，她的提示词里根本就没有用户画像、关系这些！！"
     *
     * 查了：说得对。屋里的 `persona` 从写完那天起就只有四段
     * （她是谁 + 此刻 + 屋里的人 + 场合要求），**`coord`（他是谁）和关系档一个字都没进**。
     * 所以他站在她屋里问"我是谁？"，她只能从刚才那几句话里猜。
     *
     * 这里补两样（跟私聊同一套数据源，不另造）：
     *   一、`coordBlock`：他叫什么、她是怎么知道的；
     *   二、关系档：她跟他走到哪一步。
     */
    /**
     * **屋里从此不再自己拼"她是谁"。**
     *
     * 2026-12-13 17:22，老板："我要的是完整而且统一的人格实现，不要缩减成 mvp。"
     *
     * 所以这里不再手写六段，而是：
     *   ① `loadSelfData` 读她那九本账（纯读，不写 trace、不推进状态）
     *   ② `buildSelf` 拼成按位置层排好的段（与私聊同一份实现）
     *   ③ 场景只追加"场合要求"——这是唯一该由场景决定的事
     */
    await ensureCommonEvent(COMPANION_LIFE_ROOT, now).catch(() => undefined)
    const selfData = await loadSelfData(COMPANION_LIFE_ROOT, entityId, now)
    /**
     * **账本读崩了，得响一声。**
     *
     * 各位 reader 会把错吞成空；`loadSelfData` 的探针把"坏文件"挑出来了，
     * 这里打出来——不然她只是"忽然想不起事"，没人知道是盘坏了。
     */
    if (selfData.failed.length > 0) {
      for (const failure of selfData.failed) {
        console.log(`${config.prefix} selfdata.fail entity=${entityId} account=${failure.account} file=${failure.file} ${failure.detail}`)
      }
    }
    /**
     * **她睡着的时候被人叫，先看叫不叫得醒。**
     *
     * 2026-12-13 23:12 实测：提示词里写着"你正睡着（睡了 0.1 个钟头）"，
     * 而同一轮老板正在问她"想不想要我"，她还照常答了。
     * **一个睡着的人被问话，要么被叫醒，要么只应半句梦话——不能像醒着一样答。**
     *
     * 这套机制一直有（`wakeByCall`：浅睡一声就醒，深睡要三声，
     * 中间那两声只在梦里应半句），私聊那条路也一直用着；
     * **只有屋里这条路没接**——同一个人，进了这间屋就不睡了。
     */
    let wokeNote = ''
    if (selfData.life.sleep.asleep) {
      const woken = wakeByCall(selfData.life, now)
      await writeLife(COMPANION_LIFE_ROOT, woken.state).catch(() => undefined)
      if (woken.kind === 'mumble') {
        /** 没叫醒：只在梦里应半句，这一声不进对话史（她自己都不记得有人叫过）。 */
        const mumbled = await mumbleOf(entityId, woken.sleptMinutes, now).catch(() => '')
        console.log(`${config.prefix} room.mumble entity=${entityId} slept=${woken.sleptMinutes}m`)
        return mumbled === '' ? '' : mumbled
      }
      wokeNote = '（你是被叫醒的：脑子还钝，话短，别急着讲道理。）'
      console.log(`${config.prefix} room.woken entity=${entityId} kind=${woken.kind} slept=${woken.sleptMinutes}m`)
    }
    /**
     * **这一句是谁说的——不能一律写成"他"。**
     *
     * 2026-12-14 17:4x 实测：李师师问金镶玉"你坛子底下还压着我一张契不"，
     * 金镶玉答"镶玉姐不是我——**我叫赵甲**"。
     * 她没疯：提示词头一段写的就是【他是谁】- 他叫 赵甲，而这一轮跟她说话的是李师师。
     *
     * 所以对面是别的成员时，这一段换成那个人的档案（名字/性别/岁数/手艺/旁人怎么叫），
     * 老板的坐标一个字都不出现。**"他是谁"只有在真的跟他说话时才是"他是谁"。**
     */
    /**
     * **屋里也要跑记忆官**（2026-12-13 17:34，老板："屋里为什么不跑记忆官！！！"）。
     *
     * 说得对——记忆官不是"私聊的附件"，是"**开口之前先想想该翻什么**"。
     * 人在屋里说话，一样会想起旧事；不给她这一步，她在屋里就变成"只有眼前"的人。
     *
     * 与私聊同一套（同一个函数、同一份人设卡、第一人称），不另写一份。
     * 失败/超时就是空块——**宁可没想起来，不许拦住她说话**。
     */
    /**
     * **她此刻在不在自己屋里。**
     *
     * 不看名字像不像，看 places 里"这间屋的主人是不是她"。
     * 2026-12-13 18:46，老板："最滑稽，人在书铺，我却在她家跟她对上话了。"
     * 根因之一是：屋里那份提示词不管她在哪，都把自家的水缸米袋摆出来。
     *
     * 这一段原来写在记忆官**后面**，可记忆官要用它（人在外面，focus 只能是 none）——
     * 所以提前到这里。
     */
    /**
     * **她怎么称呼他——从用户画像取，不写平台词。**
     *
     * 2026-12-13 21:47 老板：
     * "你给他写提示词的时候称呼用户为老板是什么意思？？？？
     *  平台难道不应该从用户画像中提取合适的称呼吗？？？"
     *
     * 对。`老板` 是作坊里的词（那是掌柜对主顾的叫法），陪伴型进屋不该沿用。
     * 现在按 `coord.json`（他自己说的全名/名字）来；画像里没有，就用"他"——
     * 那是她自己说话时的称法，不是平台替她起的。
     */
    const ownerLabel = (() => {
      const facts = selfData.coord?.facts ?? []
      const pick = (key: string): string => facts.find(row => row.key === key)?.value.trim() ?? ''
      return pick('given') || pick('fullname') || '他'
    })()
    /**
     * **说话的人叫什么。**
     *
     * 是用户 → 按画像里的名字（"赵甲"）；是别人 → 那个人的名字；
     * 都没有 → "有人"。**不许写成"老板"。**
     */
    const speakerLabel = speaker === '' || speaker === OWNER ? ownerLabel : speaker
    const fromOther = speaker !== '' && speaker !== OWNER
    /** 外客账（第四步 · 陌生人）：这屋里可能有人从外头来。 */
    const guestsNow = await ensureGuests(COMPANION_LIFE_ROOT, now).catch(() => [] as Guest[])
    /** 对面是谁（不是老板时才有）——见上面那段【跟你说话的是谁】。 */
    const mate = fromOther ? (await memberForName(speaker, guestsNow)) ?? blankMember(speaker) : undefined
    const coordText = mate !== undefined
      ? `【跟你说话的是谁】\n${memberLine(mate)}`
      : (coordPrompt(selfData.coord) === ''
        ? '【他是谁】\n- 你还没听他说过自己叫什么。\n- 名字是他自己告诉你的；他没说，你就先叫「他」。'
        : coordPrompt(selfData.coord))
    const allPlaces = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
    const atHome = allPlaces.some(row => row.id === placeId && HOME_OWNER[row.id] === entityId)
    /**
     * **咒：在屋里念，也一样算数**（2026-12-14 19:40 用户："把咒语机制也接进来"）。
     *
     * 咒原来只挂在旧的私聊入口 `entity/say` 上；陪伴型搬到屋里说话之后，
     * 那条入口对她们是 `409 companion-lives-in-room`——**念得再准也没人听**。
     * 于是 `charms/王语嫣.json` 从 11-24 起一直写着 `charmed`，却一个字的效力都没有。
     *
     * 现在屋里这条路也念：
     * - 只有**用户本人**说的话才认咒（别的 agent 说同一句不算，`isUser`）；
     * - 咒语/解药**整句精确匹配**（`charmWord`），不是包含；
     * - 中着 → 她的身份卡末尾挂 `CHARMED_BLOCK`，说法那一段压在消息前面（`looseBlock`，按她的 role.json 的 loose 来）；
     * - 念了解药 → `awake` + 余韵 60 分钟挂 `AWAKE_BLOCK`，之后自动回正。
     */
    const charmRoot = join(process.env['HOME'] ?? '/root', '.dsh', 'ui-copilot', 'charms')
    const charmTurn = await applyCharmWords(charmRoot, entityId, heard, {
      isUser: speaker === '' || speaker === OWNER,
    }).catch(() => ({ spoken: null as 'spell' | 'antidote' | null, phase: null as 'charmed' | 'awake' | null }))
    if (charmTurn.spoken !== null) {
      console.log(`${config.prefix} charm.${charmTurn.spoken} entity=${entityId} place=${placeId} phase=${charmTurn.phase ?? 'none'}`)
    }
    const charmNow = charmTurn.phase
    /**
     * **记忆官要的"她此刻"，屋里这条路一样都不能少。**
     *
     * 2026-12-13 20:59，老板贴出它收到的 system 问"元 LLM 到底起作用了没有"。
     *
     * 查了，屋里调它时后三个参数是 `''`、`''`、`false`：
     *   - **没有数字** → 它写 `now` 只能编，而且**每轮编成同一句**
     *     （20:32 和 20:55 两次都是"身上发黏"，因为它手里没有任何新数）；
     *   - **没有屋里有什么** → `appearance.focus` 无所指，只能瞎挑；
     *   - **不知道她在不在自己家** → 人在书铺也照样摆她那面镜子。
     * 人设那段也只有规律（`packPersona` 删掉"你是X"之后），所以【我是谁】下面是空的。
     *
     * 现在照私聊那份补齐五样：数字 + 心里挂着的 + 这一档不做的事 + 人设 + creed 三句。
     */
    const officerMind = decaySlots(readMind(stateDb(stateStoreFile(COMPANION_LIFE_ROOT, entityId)), entityId))
      .slice(0, 5).map(row => row.content).join('；')
    const officerStage = selfData.life.relations?.['owner']?.stage ?? 'stranger'
    const officerForbid = (pack?.role.relation ?? []).find(row => row.stage === officerStage)?.forbid ?? []
    const officerSheet = stateSheetOf(selfData.life, selfData.body, now)
      + `\n心里挂着：${officerMind === '' ? '暂时没什么' : officerMind}`
      + (officerForbid.length === 0 ? '' : `\n这一档我不做：${officerForbid.join('、')}`)
    /**
     * **这屋里除了他和她，还有没有别人。**
     *
     * 2026-12-13 21:39，老板："谁告诉你这里说哈别人还能听见啊？？？真是瞎说，
     * 我给你说悄悄话，没人能听到。"
     *
     * 她上一句答的是"可这话屋里还听得见别人的声——我不在这儿应你"。
     * 错不在她：提示词末尾硬写着"这儿不是私聊，**旁边的人都听得见**"，
     * 而她家此刻只有他和她。**平台替她假设了一个不存在的旁人。**
     *
     * 所以先数一眼：`presence` 里还有谁在这间屋。没有就是没有。
     */
    const roomPresence = withGuestPresence(
      await readPresence(COMPANION_LIFE_ROOT).catch(() => ({} as Record<string, Presence>)),
      guestsNow,
      now,
    )
    const guestNamesHere = new Set(guestsNow.map(row => row.name))
    const othersHere = Object.keys(roomPresence)
      .filter(who => who !== OWNER && who !== entityId)
      .filter(who => presenceOf(roomPresence, who, now).place === placeId)
    /**
     * **碰上了就算初识**：此刻同处一屋的人（含她、含老板）跟外客碰一面。
     * 外客自己不当"去碰别人的人"传进去——他们各有自己的日子。
     */
    await meetGuestsHere(now, [OWNER, entityId, ...othersHere.filter(who => !guestNamesHere.has(who))])
    /**
     * **在场的人是谁——按名录查，不按印象猜。**
     *
     * 2026-12-14 井台那场：黄蓉把李师师叫成"他"。
     * 她不是不会说"她"，是**手里没有一条能让她说"她"的事实**——
     * 提示词里只有名字和原话，没有性别。
     *
     * 名录来自角色包 `packs/companions/<id>/role.json` 的 `identity`
     * （参考 `旧项目/src/old-project` 的实体档案：姓名/性别/生年/职业）。
     * 查不到的（作坊里那些没有包的岗位）就只留名字，**不替他们补性别**。
     */
    const presentMembers = await (async (): Promise<Member[]> => {
      const list = await membersOf(othersHere).catch(() => [] as Member[])
      /** 她跟谁有过来往（`world/edges.json`）——没有边 = 还没跟这人打过交道。 */
      const edgeRows = await readEdges(COMPANION_LIFE_ROOT).catch(() => [] as Awaited<ReturnType<typeof readEdges>>)
      const touched = new Set(
        edgeRows
          .filter(row => row.a === entityId || row.b === entityId)
          .map(row => otherEnd(row, entityId)),
      )
      const out: Member[] = []
      for (const m of list) {
        const guest = guestsNow.find(row => row.name === m.name)
        const base = guest === undefined ? m : guestMember(guest)
        /** **"她倒在地上"是此刻的事实，要能传到别人眼里**——不然没人知道她需要扶。 */
        const life = guest !== undefined
          ? undefined
          : await readLife(COMPANION_LIFE_ROOT, m.name, now).catch(() => undefined)
        out.push({
          ...base,
          ...(life?.fall === undefined ? {} : { fallen: true }),
          ...(touched.has(m.name) ? {} : { unmet: true }),
        })
      }
      return out
    })()
    const officerHere = await memoryOfficer(
      entityId,
      heard,
      officerSheet,
      [
        pack === undefined
          ? companionPersona({ persona: expert.persona, name: expert.name, turns: Math.max(2, selfData.life.relations?.['owner']?.stretches ?? 2) })
          : packPersona(pack, {
            turns: Math.max(2, selfData.life.relations?.['owner']?.stretches ?? 2),
            drift: selfData.life.drift,
            patterns: selfData.life.patterns,
            perspective: 'first',
          }),
        /** **"我是谁"是 creed，不是规律。** 少了它，【我是谁】下面就是一个空标题。 */
        creedPrompt(selfData.creed ?? { lines: [] }),
      ].filter(part => part !== '').join('\n\n'),
      /**
       * **屋里"原本有什么"不够，还要"现在是什么样"。**
       *
       * 2026-12-14 13:33 实测：它写"屋里静，**灶那边冷着**"，
       * 而同一轮她的主提示词里写着"灶上：还温着一锅粥，锅底糊了一层"。
       *
       * 根因：给元 LLM 的只有"屋里有六样东西"的说明（worldFacts），
       * 没有缸里剩多少、米剩多少、灶上有没有东西——**那是 home.json**。
       * 于是它只能凭空写"灶是凉的"。
       */
      [
        await worldFacts().catch(() => ''),
        atHome ? homePrompt(selfData.home) : '',
      ].filter(part => part !== '').join('\n\n'),
      !atHome,
      presentMembers.map(row => row.name),
      !fromOther,
    ).catch(() => ({ block: '', ents: [] as string[], why: '', now: '', appearance: undefined, guess: undefined }))
    /** （`allPlaces` / `atHome` 已在记忆官之前算好，见上。） */
    const knownHere = await acquaintancesOf(entityId)
    const selfParts = buildSelf({
      name: entityId,
      now,
      mode: 'room',
      place: { id: placeId, name: placeName },
      present: presentMembers,
      /** 对面是谁（不是老板时才有）；它决定要不要摆"你跟他"那一档。 */
      counterpart: mate,
      /** 她听人说过对方什么（流言，只算她当时在场听见的）。 */
      gossip: mate === undefined ? [] : await readGossip(COMPANION_LIFE_ROOT).catch(() => []),
      /** 认得的人：屋里说话时一样给——不然她只认得眼前这两个。 */
      acquaintances: knownHere.rows,
      acquaintancesTotal: knownHere.total,
      heard,
      coordText,
      officerBlock: officerHere.block,
      nowBlock: officerHere.now,
      /** 他可能指的是哪件、多确定、凭哪句——**问还是接，她自己定**。 */
      guess: officerHere.guess,
      atHome,
    }, selfData)
    /**
     * **他这句话说完没有——由他的话决定，不由平台补。**
     *
     * 他打了句号，引号外面就不再加一个；他没打，才补一个收尾。
     * 语音过来的句子常常没有标点，补一个读着才不散。
     */
    const endMark = /[。！？!?…，,；;：:、~～]$/u.test(heard.trim()) ? '' : '。'
    const persona = [
      selfText(selfParts),
      /**
       * **咒 / 余韵：追加在"她是谁"后面，不替换。**
       *
       * 跟私聊那条路（`packPersona(..., charm)`）一个规矩：
       * 口癖、见识、看人的眼光一样不少——少了的只有"刹车"。
       */
      charmNow === 'charmed' ? CHARMED_BLOCK : charmNow === 'awake' ? AWAKE_BLOCK : '',
      roomPrompt(log, entityId, ownerLabel),
      /**
       * **引号外面不再补一个句号——她刚说的那句话已经带了。**
       *
       * 实测（2026-12-14 16:27 井台）读到的是：
       * 「师师姐姐，这井绳冻手，你慢些提。」**。**你要接就接……
       * 一个句号不算大事，但提示词里每一处这种毛边，都是"这段是机器拼的"的记号。
       */
      (occasion !== ''
        ? `（${occasion}。要说就说，不想说也不勉强。`
        : fromOther && !addressed
          /**
           * **旁听**：她听见了，但不是冲她说的。
           * 能接（规则上允许），一般人不会——**这条不写成禁令，写成常识**。
           */
          ? `（${speakerLabel}对别人说：「${heard}」${endMark}你只是听见——要接也可以，可人家没问你，插话得有个由头。`
          : `（${fromOther ? speakerLabel + '对你说' : ownerLabel + '刚说'}：「${heard}」${endMark}`
            + '你要接就接，直接说出口——')
        /**
         * **有没有旁听的人，是事实，不是修辞。**
         *
         * 原来这一句是写死的"这儿不是私聊，旁边的人都听得见"。
         * 她在自己屋里、屋里只有他一个人时读到这句，就会答出
         * "这话屋里还听得见别人的声——我不在这儿应你"（21:10 实测）。
         * 她没错，是平台替她编了一个旁人。
         */
        + (othersHere.length === 0
          ? '**这屋里只有你和他，没有别人**。'
          /**
           * **"他们"不是套话——是名录上查出来的。**
           *
           * 原来是写死的 `他们听得见`。井台那场屋里坐着两个女人，
           * 黄蓉读到"他们"，说得出来的也就只有"他"。
           * 现在按档案选：全是女的用"她们"，混着或有没登记的就用"他们"（中文的默认）。
           */
          : `**这屋里还有 ${othersHere.join('、')}，${groupPronoun(presentMembers)}听得见**。`)
        /**
         * **这一句可能是对别人说的。**
         *
         * 老板 13:58 的规矩：别的在场者自己判断"这话是对谁说的"，自己决定接不接。
         *
         * 所以这里不给判据、不点名——**只把"可能不是对你说的"这个事实摆出来**。
         * 她觉得跟自己无关，就 [不说]；觉得是冲自己来的，就接。
         * 平台不替她算"这句话的语义指向谁"。
         */
        + (fromOther ? '这话可能不是对你说的——你觉得跟你没关系，可以不吭声。' : '')
        /**
         * **屋里说话要比私聊短。**
         *
         * 19:19 那场茶馆，一句话进来、两个人各回一百多字，读起来像两个客服各回工单。
         * 真人隔着八仙桌说话，两三句就被人接了——长度本身就是"在不在那个场合"的信号。
         */
        /**
         * **"一两句就够"是茶馆的规矩，不是她家的。**
         *
         * 2026-12-13 22:36 实测：他问"睡了吗"，她答"还没睡。坐着，没动。"——
         * 八个字。上一句还有三十五个字，再上一句有动作、有转折。
         *
         * 不是她变木了，是这句"一两句就够，别超过一百字"一直在**压她**。
         * 那条规矩本来是给"旁边有人等着插话"的场合定的（19:19 茶馆那一场）；
         * 现在屋里只有他们两个，还照念，就成了"尽量少说"。
         * **没人抢话的时候，她该有说多少说多少。**
         */
        + (othersHere.length === 0
          ? '这里没别人抢话，你想说多少说多少；不想多说的，一两个字也行。'
          : '一两句就够，别超过一百字——说得长，旁人会等不及插话。')
        + wokeNote
        + '不想接就不吭声，只回 [不说]。）',
    ].filter(part => part !== '').join('\n\n')
    /**
     * **体检：屋里这条路也要跑**（2026-12-16，鲁班）。
     *
     * 原来 `auditPrompt` 只在私聊那条 `lifeBlock` 上跑，陪伴型真正的入口
     * `speakInPlace` 从不体检——`now.felt` / `now.home` 的重复段就是在这儿漏掉的。
     * 跟私聊同一套判据、同一个预算常量，只打日志，不动提示词一个字。
     */
    {
      const issues = auditPrompt(persona, PROMPT_BUDGET_CHARS)
      for (const issue of issues) {
        console.log(`${config.prefix} prompt.issue entity=${expert.name} kind=${issue.kind} ${issue.detail}`)
      }
      console.log(`${config.prefix} prompt.audit entity=${expert.name} chars=${persona.length} issues=${issues.length}`)
    }
    /**
     * **屋里这一句，也要能切脉**（2026-12-13）。
     *
     * 老板："陪伴型的页面入口在左侧的旧项目世界……进屋子才能跟这个人说话，
     * 也就是说切脉这个动作只能在屋里这个页面来做。"
     *
     * 所以这里另起一次脉：屋子里的对话不走私聊那条路，persona 也不同——
     * 只有「她是谁 + 此刻 + 屋里的人 + 一句场合要求」四段，
     * 比私聊那 8000 字短得多。**短本身就是信息**：她在屋里就是这样被约束的。
     */
    /**
     * **屋里这份也落盘**（2026-12-13 17:0x）。
     *
     * 老板每次贴给我的屋里提示词，都是我改完“看不见效果”的原因：
     * 私聊落 `/tmp/mozhi-prompts/<名>-main.txt`，屋里什么都不落，
     * 于是我只能靠猜“这次改的行不行”。落一份，才谈得上核对。
     */
    void (async () => {
      try {
        const { writeFile, mkdir } = await import('node:fs/promises')
        await mkdir('/tmp/mozhi-prompts', { recursive: true })
        await writeFile(`/tmp/mozhi-prompts/${entityId}-room.txt`, persona, 'utf8')
      } catch { /* 不影响说话 */ }
    })()
    /** trace 与 scope 已经在函数开头立好了（记忆官那次调用要用同一个 trace）。 */
    pulseHere('turn.start', `在「${placeName}」听见一句（${String(heard.length)} 字）`, {
      'gen_ai.input.chars': heard.length,
      stage: 'room-say',
      place: placeId,
    })
    {
      const ctxFile = await pulseSaveContext(roomTrace, persona).catch(() => '')
      const blocks = pulseSplitBlocks(persona)
      /**
       * **每一段的出处，必须在拼的时候就记下来。**
       *
       * 老板 2026-12-13 20:33 贴出她那一轮的提示词："明显还只有主 LLM 的。"
       *
       * 屋里这条路原来只把 `pulseSplitBlocks(persona)`（按空行硬切）交给页面，
       * 于是切脉里看到的是"35 块"——**但没有一块知道自己是哪儿来的**。
       * 私聊那条路早就在给 `persona.block.list`，有 id 有出处；这里从来没有。
       *
       * `selfParts` 是 `buildSelf` 吐出来的，每一段自带 `id` 和 `source`：
       * 所以【你此刻】会写着"now.moment · 此刻：元 LLM 写的（officer.now）"，
       * 【你自己看出来的规律】写着"past.patterns · 她自己的反思"。
       * 老板要的"元 LLM 的细节在切脉里看得到"，第一步就是这一段能指回它的来源。
       */
      /**
       * **§45：屋里这条路也要能查到「这轮哪几段没亮、为什么」。**
       *
       * 原来只有私聊 `lifeBlock` 那条给 `context.seen` / `context.missing.*`；
       * 屋里是用 `buildSelf` 拼的，切脉里只有 `persona.block.list`（亮了的），
       * 没亮的段查不到——试点两块恰恰就在屋里，所以只加不删，把同一套 `missingOf` 摆进来。
       */
      const roomSeen = selfParts.map(part => part.id)
      const roomMissing = missingOf(roomSeen)
      pulseHere(
        'prompt.assembled',
        `屋里用的系统提示 ${String(persona.length)} 字（${String(selfParts.length)} 段，按拼装顺序）`,
        {
          'persona.chars': persona.length,
          'persona.blocks': blocks.length,
          'persona.block.list': selfParts.map(part => ({
            chars: part.text.length,
            head: part.text.replace(/\s+/gu, ' ').slice(0, 40),
            source: `${part.id} · ${part.source}`,
          })),
          'persona.youAre': (persona.match(/你是/gu) ?? []).length,
          'ctx.file': ctxFile,
          place: placeId,
          stage: 'room-say',
          'context.seen': roomSeen,
          'context.total': CONTEXT_PARTS.length,
          'context.missing.signed': roomMissing.filter(spec => spec.signed === true).map(spec => ({
            id: spec.id, name: spec.name, slot: spec.slot, load: spec.load, today: spec.today,
          })),
          'context.missing.unsigned': roomMissing.filter(spec => spec.signed !== true).map(spec => ({
            id: spec.id, name: spec.name, slot: spec.slot, load: spec.load, today: spec.today,
          })),
        },
      )
    }
    let said = ''
    try {
      /**
       * **她也走自己的循环**（2026-11-29，与 `selfAct` 同一处修）。
       *
       * 原来这条路走 `ensureExpert` + `followup` + 订阅 `session/event` 收她的话。
       * 今天实测：agent 跑一轮（status running→idle），**session 里零条对话，
       * 也没有 agent/error**——`said` 永远是空，界面上就是"没人理我"。
       *
       * 而老板跟她说话那条路（`/copilot/entity/say`）走的是 `runCompanionTurn`，
       * 一直是好的。**同一个人、同一个模型、同一套工具，差别只在走哪条循环。**
       * 所以这里也搬过来。
       *
       * 三步：够她"应一句 → 走过去 → 再说一句"。一步只够调一次工具，连"好，我去"都来不及说。
       * 她要在屋里动手，走的是她自己的心跳（`selfAct`），不是这一句。
       */
      const roomHands = handsFor(
        [...new Set([...ownHands(expert.tools).filter(tool => !BUSINESS_TOOLS.has(tool)), 'memory_recall', 'read_image'])],
        'pocket',
      )
      const loop = await runCompanionTurn({
        system: persona,
        /**
         * **中咒时，说法那一段压在消息最前面**（跟旧私聊 `entity/say` 同一做法）。
         *
         * 走消息不走人设：人设里"句子偏长、软、爱绕"正是中咒要反的东西，
         * 放在离她最近的地方才压得住。`looseBlock` 按她的 role.json 的 `loose` 写；
         * 没写就用通用的那段。
         */
        user: charmNow === 'charmed' ? `${looseBlock(pack?.role.loose)}\n\n${heard}` : heard,
        tools: companionTools?.schemaOf(roomHands) ?? [],
        stream: options3 => ctx.llm.stream({
          provider: currentModel().provider,
          model: currentModel().model,
          ...(options3 as Record<string, unknown>),
        } as never) as never,
        runTool: async (name, args) => companionTools === undefined
          ? { ok: false, line: '（她这会儿没有手。）' }
          : companionTools.run(name, args, expert.name),
        maxSteps: 3,
      })
      said = loop.text.trim()
      console.log(`${config.prefix} room.own-loop entity=${entityId} place=${placeId}`
        + ` rounds=${loop.rounds} in=${loop.usage.inputTokens} out=${loop.usage.outputTokens} said=${said.length}`)
    } catch (error) {
      console.log(`${config.prefix} room.say-failed entity=${entityId} detail=${String((error as Error)?.message ?? error).slice(0, 140)}`)
      return ''
    }
    if (said.includes('[不说]')) {
      pulseHere('reply', '她没吭声（[不说]）', { quiet: true, place: placeId })
      pulseHere('turn.end', '这一轮完了')
      return ''
    }
    const clean = said.replace(/\[不说\]/g, '').trim().slice(0, 400)
    if (clean === '') {
      pulseHere('reply', '她没吭声（回了空的）', { quiet: true, place: placeId })
      pulseHere('turn.end', '这一轮完了')
      return ''
    }
    await sayInRoom(COMPANION_LIFE_ROOT, placeId, { who: entityId, text: clean, at: Date.now(), kind: 'say' })
    /**
     * **流言：她这句里提到了谁**（2026-12-15 13:44，公共记忆的第一步）。
     *
     * 不评真假、不改写——只记"谁在谁面前说了谁"；听见的人 = 当时在场的人。
     */
    void noteGossipFrom(COMPANION_LIFE_ROOT, {
      at: Date.now(), place: placeId, placeName, speaker: entityId, text: clean,
      names: rows.filter(row => row.purpose === 'companion').map(row => row.name),
      witnesses: [...presentMembers.map(m => m.name), ...(fromOther ? [speaker] : [])],
    }).catch(() => undefined)
    /**
     * **屋里说的话也要进图库。**
     *
     * 2026-12-13 21:1x 老板指着记忆官收到的"他最近说过几句"问：
     * "这几句早都不是最近的话了，怎么进去的？硬编码吗？"
     *
     * 不是硬编码。`recentWords` 取的是图库（Neo4j `MozhiUtterance`）里最新的 20 条，
     * 而**屋里这条路从来没写过图库**：`noteUtterance` 只挂在私聊那条（对陪伴型已 409）
     * 和任务型回复上。于是图库里的原话停在 11 月底——
     * 她在屋里跟他说的每一句，记忆官那边都看不见，"最近"成了半个月前。
     *
     * 写两条：他说的、她说的。顺序按发生时间，图库自己按 at 排。
     */
    void noteUtterance(entityId, 'assistant', clean, Date.now()).catch(() => undefined)
    /**
     * **读过就标已读。**
     *
     * `readAt` 一直有、私聊也在用，只有屋里这条路没做——
     * 于是那三条留言（"你慢慢洗，水别兑太烫"）从下午挂到夜里，每轮都摆在她眼前。
     * 她说了话（哪怕只是"嗯"），就算读过这一批；没读到的下一轮还会在。
     */
    const unreadNow = selfData.letters.filter(row => (row.readAt ?? 0) === 0)
    if (unreadNow.length > 0) {
      const seenIds = new Set(unreadNow.map(row => row.id))
      void readInbox(COMPANION_LIFE_ROOT, entityId)
        .then(rows => writeInbox(COMPANION_LIFE_ROOT, entityId,
          rows.map(row => (seenIds.has(row.id) ? { ...row, readAt: Date.now() } : row))))
        .catch(() => undefined)
    }
    /**
     * **回条：她读过的信，写的人迟早会知道——也是走一趟路。**
     *
     * 具体怎么写、什么时候算重复，交给 `queueReceipt`（那个文件里是这件事的规矩）。
     * 这里只做一件：**信是什么时候被她读到的，就用那一刻算回条的时延**。
     */
    void (async (): Promise<void> => {
      const nowAt = Date.now()
      for (const row of unreadNow) {
        /** 路上的信还没到手，不算读过。 */
        if ((row.deliverAt ?? row.at) > nowAt) continue
        await queueReceipt(COMPANION_LIFE_ROOT, entityId, row, nowAt).catch(() => false)
      }
    })()
    /**
     * **这一场是跟谁相处的——不是"跟老板"。**
     *
     * 原来这里写死 `noteTalk(state, OWNER)`，注释也写着"在屋里跟老板说话，也算一次相处"。
     * 那是这条路还只有"他进来跟她说话"一种情形时写的。
     * 2026-12-14 井台那一场之后，同一个函数也用来生成"她回另一个 agent 一句"——
     * 于是李师师跟黄蓉说了四轮，账上记的却是"跟老板又熟了四回"。
     *
     * 账要记在真人头上，两个人之间的那一本（`world/edges.json`）也要记一笔：
     * 不然"她认得的人"永远停在几天前，刚说过话的那一个反而排不上。
     */
    const partner = speaker === '' || speaker === OWNER ? OWNER : speaker
    await serialLife(`life:${entityId}`, async () => {
      const state = await readLife(COMPANION_LIFE_ROOT, entityId, Date.now())
      await writeLife(COMPANION_LIFE_ROOT, noteTalk(state, partner, Date.now()))
    }).catch(() => undefined)
    if (partner !== entityId) {
      void noteEdge(COMPANION_LIFE_ROOT, partner, entityId, 'talk', Date.now()).catch(() => undefined)
    }
    await appendTrace(COMPANION_LIFE_ROOT, entityId, {
      /**
       * **trace 里要写清"跟谁说的"。**
       *
       * 2026-12-14 18:4x 查"她对别人有没有看法"时发现：屋里说话只记了地点
       * （`（在井台）……`），没记对面是谁。于是夜里收账、反思看到的都是
       * "她在井台说了句话"——想不起那是跟黄蓉说的，也就永远写不出一句
       * "我觉得黄蓉这人……"。**素材里没有人，结论里就不会有人。**
       */
      at: Date.now(), kind: 'speak',
      summary: fromOther
        ? `（在${placeName}，跟${speakerLabel}说话）${clean.slice(0, 100)}`
        : `（在${placeName}）${clean.slice(0, 100)}`,
      payload: { place: placeId, room: true, ...(fromOther ? { with: speakerLabel } : {}) },
    }).catch(() => undefined)
    /**
     * **§50 世界对账（因果检查器第一刀）**：她说完了、落盘之后。
     *
     * 异步对账，**不 await 回话**；失败吞掉。只写 `trace(kind='doubt')`——
     * 只报疑点，不改她的话、不动关系/欲望/状态。
     */
    void reckonText(entityId, clean, Date.now()).then(result => {
      if (result.claims.length > 0) {
        console.log(`${config.prefix} world.check entity=${entityId} claims=${result.claims.length} doubts=${result.doubts.length}`)
      }
    }).catch(() => undefined)
    console.log(`${config.prefix} room.say entity=${entityId} place=${placeId} chars=${clean.length}`)
    pulseHere('reply', `在屋里说了 ${String(clean.length)} 字`, {
      'gen_ai.usage.output_chars': clean.length,
      /** 她选择"不吭声"的时候也要记——**没说话是一种决定**，不是没跑。 */
      quiet: false,
      place: placeId,
    })
    pulseHere('turn.end', '这一轮完了')
    return clean
  }


  /**
   * **"想跟人说句话"不再是单独的入口**（2026-12-14 15:5x 合并掉了）。
   *
   * 它原来是 `speakOutOfDesire`：欲望过线就自己调一次 `speakInPlace`。
   * 结果是它和 tick 里的 `selfAct` 抢同一个会话——
   * 日志里全是 `self-act-failed ... already owned by an active write handle`，
   * 六个人同时"想找人"，一个都没出门。
   *
   * 现在它只是 `selfAct` 的**一个由头**（见 tick 里的 `wants`）：
   * 三个由头一起摆给她，去不去、干什么、说不说，都是她一次判断里的事。
   */

  const speakProactively = async (entityId: string, why: string): Promise<boolean> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const expert = rows.find(row => row.name === entityId)
    if (expert === undefined || expert.purpose !== 'companion') return false
    const pack = await packFor(expert.name)
    const now = Date.now()
    const life = await readLife(COMPANION_LIFE_ROOT, entityId, now)
    const base = pack === undefined
      ? companionPersona({ persona: expert.persona, name: expert.name, turns: 1, grown: expert.personaGrown })
      : packPersona(pack, { turns: turnsOf(life), grown: await grownOf(pack.role.name) })
    /**
     * **追一句要接得上她自己上一句，也得有由头。**
     *
     * 这两样原先都没给：提示词只说"你可以再说一句（二十字以内）"。
     * 于是她（很自然）把"独处时随手一句"交了上来——
     * 「[起身，拨了拨灯芯…] 罢了……这戏本子翻来翻去，也没个新鲜的。」
     * 那不是她在敷衍，是我们没告诉她**这句是会对他说出口的**。
     *
     * 现在把上一句原文和今天的由头一起摆进去；素材从 trace 里取，不凭印象。
     */
    const recent = await readTrace(COMPANION_LIFE_ROOT, entityId, 60, now).catch(() => [])
    const lastSaid = [...recent].reverse().find(row => row.kind === 'speak')?.summary ?? ''
    const startOfDay = new Date(new Date(now).toDateString()).getTime()
    const today = recent
      .filter(row => row.at >= startOfDay && (row.kind === 'act_done' || row.kind === 'self_act'))
      .map(row => row.summary.replace(/^动了手：[^｜]*｜/u, '').trim())
      .filter(row => row !== '')
      .slice(-4)
    const address = addressInSpeech(lastSaid)
    const minutes = Math.max(1, Math.round((now - life.awaitingSince) / 60000))
    const basePrompt = probeSystemPrompt({ base, state: selfStateText(life, now), lastSaid, minutes, today })
    let system = basePrompt
    const candidates: string[] = []
    const rejected: Array<{ text: string; why: string }> = []
    /** 最多写两遍：第一遍多半能过；过不了的那一类（独白/太长）第二遍基本能改对。 */
    for (let attempt = 0; attempt < 2; attempt++) {
      let text = ''
      for await (const chunk of ctx.llm.stream({
        provider: currentModel().provider,
        model: currentModel().model,
        messages: [
          { role: 'system', content: [{ type: 'text', text: system }] },
          { role: 'user', content: [{ type: 'text', text: '（他没回音。你怎么办）' }] },
        ],
      } as never)) {
        const typed = chunk as { type?: string; text?: string }
        if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
      }
      const said = text.trim()
      if (said === '' || said.includes('[不说]')) break
      candidates.push(said)
      const picked = pickProactive([said], { address })
      if (picked !== null) {
        await pushProactive(entityId, picked.text.slice(0, 200), why, now)
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'probe',
          summary: `追一句：${picked.text.slice(0, 60)}`,
          payload: { why, decided: 'speak', attempt: attempt + 1, rejected },
        })
        console.log(`${config.prefix} companion.probe-speak entity=${entityId} why=${why} chars=${picked.text.length} attempt=${attempt + 1} rejected=${rejected.length}`)
        return true
      }
      const { text: body, to } = parseTo(said)
      const reason = to === 'self'
        ? '你自己标了这是心里话——他说不出口，就别推给他'
        : checkAddressedToHim(said, { address }).why
      rejected.push({ text: body, why: reason })
      /**
       * 重写只改这一句：把**那一条**原因摆回去，不把整段规矩再念一遍。
       * 念一遍等于让她重新猜，猜出来的往往还是独白。
       */
      system = `${basePrompt}\n\n【这一遍重写】\n你上一遍写的是：「${body}」\n问题：${reason}\n只改这一句。写你对他说出口的那句话。`
    }
    await appendTrace(COMPANION_LIFE_ROOT, entityId, {
      at: now, kind: 'probe',
      summary: `不追：${why}`,
      payload: { why, decided: 'silent', candidates, rejected },
    })
    console.log(`${config.prefix} companion.probe-silent entity=${entityId} why=${why} rejected=${rejected.length} last=${rejected.at(-1)?.why ?? '-'}`)
    return false
  }

  /**
   * **身体的第二轨：不是内容，是"她能说多少、说得多跳"。**
   *
   * 这一轨只能硬编码，不能交给模型——"这一轮最多多少 token"要是让概率决定，
   * 她就会有一句话被截成半截的时候，那不是个性，是事故。
   *
   * 为什么要有这一轨：20:19 那轮她皮质醇 0.97、身体干涩、心跳 64，
   * 却说了三段温柔长句。**只给事实不改能力，等于没处境。**
   */
  const bus = ctx as unknown as { on(event: string, listener: (...args: never[]) => unknown, options?: { prepend?: boolean }): () => void }
  /**
 * 本轮的"能说多少、说得多跳"。
 *
 * **带时间戳**：这张表只 set 不删（一轮里工具循环会多次读它，删了第二次就没了），
 * 所以必须自己过期——不然重启前的设置会挂到第二天的某一轮上。
 */
  /**
   * 思考的预算地板：给 thinking 留的位置。
   *
   * 这一块**不随处境压**——看图、认清一个人刚说了什么，都要花它。
   * 700 是照 `maxTokens` 基线 1536 反推的：正文留出 800 上下，
   * 正好够她把短句说完整（一次对话里的正常长度是 20–80 字，远远用不完）。
   */
  const THINKING_FLOOR = 700
  /**
   * 只有"靠身体说话"的岗位才该被处境压。
   *
   * `squeeze: false` 表示这一轮**不许**动它的输出预算——任务型（写小说的、
   * 写报告的、写代码的）要的是把活干完，她饿不饿不该决定这一章能不能写完。
   */
  const bodyGen = new Map<string, { scale: number; tempDelta: number; why: string; at: number; squeeze: boolean }>()

  /**
   * 按**处境**给这一轮定"能说多少、说得多跳"。
   *
   * 以前这里只看激素（皮质醇、催乳素、催产素、多巴胺），
   * 所以 `hunger=1.00` 连着一整天也压不住一句话——她自己都在 reasoning 里
   * 写了"累"，输出里却删掉了。现在改成读统一的处境集合：
   * 慢的（饿渴乏）压"愿不愿意开口"，快的（紧、事后沉）压"说不说得长"。
   */
  const modulateOf = (set: ReturnType<typeof pressuresOf>): {
    scale: number; tempDelta: number; why: string
  } => capacityOf(set)

  const offBodyGen = bus.on('agent/request', async (payload: unknown, next: () => Promise<Record<string, unknown>>) => {
    /** 参数名不叫 `config`：那个名字是模块级的插件配置，用同名会把它遮住。 */
    const call = await next()
    const agentId = String((payload as { agent?: { id?: string } })?.agent?.id ?? '')
    const modulation = bodyGen.get(agentId)
    /** 十分钟前的那一轮，不算这一轮。十分钟足够覆盖一次工具循环。 */
    if (modulation === undefined || Date.now() - modulation.at > 10 * 60_000) return call
    /**
     * **任务型一律放行。** 见 `bodyGen.set` 那段：写东西的岗位不该被"饿不饿"限流。
     * 留 `squeeze` 这个显式开关，是为了以后要按岗位细调时有个地方改，
     * 而不是又去猜"他这句话是不是这个意思"。
     */
    /** 非陪伴（干活型，如鲁班）：不按身体压，反而给足输出预算——写设计文档被 1024 截断过（16:34 实测停在列表第 4 条）。 */
    if (modulation === undefined || !modulation.squeeze) {
      const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
      const ent = scope.split('::')[0] ?? ''
      if (ent === 'shopkeeper') {
        const want = Math.max(Number(call.maxTokens ?? 0), 8192)
        if (want !== Number(call.maxTokens ?? 0)) {
          console.log(`${config.prefix} body.gen agent=${agentId} work maxTokens=${String(call.maxTokens ?? 0)}->${want}`)
          return { ...call, maxTokens: want }
        }
      }
      return call
    }
    const beforeTokens = Number(call.maxTokens ?? 0)
    const beforeTemp = Number(call.temperature ?? 0.7)
    /**
     * **压的是"她说多少"，不是"她总共能吐多少"。**
     *
     * 踩过（2026-11-25 23:15）：老板发来一张 1280×2820 的图，
     * 这一轮 her cortisol 0.73、愉悦 -0.48、唤起 0.90，`capacityOf` 把系数压到 0.39，
     * maxTokens 1536→601。结果模型把 601 全花在 thinking 上
     * （`shape=blocks=[reasoning]`、`chars=0`），正文一个字没剩——
     * 一轮直接失败，屏幕上写"这句没送到"。
     *
     * 病根：`maxTokens` 是**整个输出**的预算（思考 + 正文），
     * 而这张表想管的是**正文长短**。压总预算，第一个被挤掉的是正文。
     *
     * 现在给思考留一块地板，压只压在正文那一段上：
     * 绷着的人确实说不动长句子，但她不会一个字都说不出来。
     */
    const speech = Math.max(256, Math.round(beforeTokens * modulation.scale))
    const maxTokens = Math.min(Math.max(beforeTokens, 256), speech + THINKING_FLOOR)
    const temperature = Math.min(1.2, Math.max(0.2, Number((beforeTemp + modulation.tempDelta).toFixed(2))))
    if (maxTokens === beforeTokens && temperature === beforeTemp) return call
    console.log(`${config.prefix} body.gen agent=${agentId} why=${modulation.why || '-'}`
      + ` tokens=${beforeTokens}->${maxTokens} temp=${beforeTemp}->${temperature}`)
    return { ...call, maxTokens, temperature }
  }, { prepend: true })

  /**
   * 身体落在哪儿。
   *
   * 现在只有本地模拟：`emit` 把她的表现落成一条 trace，面板和验收都能看见。
   * 以后接真机只换这一处 —— `ports.set(entityId, new HardwarePort(adapter))`，
   * 身体那套动力学（`companion-body.ts`）一行不动。
   */
  /** 同一对欲望冲突的去重（同一对 30 分钟只记一次）。 */
  const clashSeen = new Map<string, { key: string; at: number }>()
  const conflictSeen = new Map<string, { key: string; at: number }>()
  /**
   * 处境提示的去重。
   *
   * 踩过（2026-11-22 傍晚）：她的 chronic 一直是 1.00（又饿又乏又闷），
   * 于是**每一轮**提示词里都贴着"饿，肚子空着"——他调情她也只要吃的。
   * 人饿了会想起来，但不会每句话都被它占满。
   * 同一组压力半小时只提一次；中间她说起来，那是她自己想起来的。
   */
  const pressureSeen = new Map<string, { key: string; at: number }>()

  const bodyPorts = new Map<string, EmbodimentPort>()
  const portFor = (entityId: string): EmbodimentPort => {
    const existing = bodyPorts.get(entityId)
    if (existing !== undefined) return existing
    const created: EmbodimentPort = new SimulatedPort(async snapshot => {
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: snapshot.at,
        kind: 'body',
        summary: `hr=${snapshot.hrBpm} 呼吸=${snapshot.breathPerMin} 唤起=${snapshot.arousal} 潮红=${snapshot.flush}`
          + `${snapshot.leaked.length > 0 ? ` 没藏住${snapshot.leaked.length}处` : ''}`,
        payload: snapshot,
      }).catch(() => undefined)
    })
    bodyPorts.set(entityId, created)
    return created
  }

  /**
   * 启动时把旧文件搬进库：**只搬一次**，库里有数据就跳过。
   *
   * 为什么要有这一步：以前 trace / 日记 / 反思都写在文件里，
   * 而文件那套"读全量 + 覆盖写"今天已经丢过一次数据。
   * 库建好了不能装作旧记录不存在——她过去几个月的心事都在那些文件里。
   */
  const migrateCompanionStores = async (): Promise<void> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    for (const expert of rows) {
      if (expert.purpose !== 'companion') continue
      try {
        const dir = join(COMPANION_LIFE_ROOT, expert.name)
        const db = stateDb(stateStoreFile(COMPANION_LIFE_ROOT, expert.name))
        const report = migrateEntityFromFiles(
          db, dir, expert.name,
          path => readFileSync(path, 'utf8'),
          path => readdirSync(path),
          path => existsSync(path),
        )
        if (!report.skipped) {
          console.log(`${config.prefix} store.migrated entity=${expert.name}`
            + ` trace=${report.trace} journal=${report.journal} reflection=${report.reflection}`)
        }
      } catch (error) {
        console.log(`${config.prefix} store.migrate-failed entity=${expert.name} detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
      }
    }
  }
  /**
   * 延迟到装配完再跑：`readRegistry` 在这段代码之后才定义，
   * 立刻调会撞上 TDZ（`Cannot access 'readRegistry' before initialization`），
   * 而那个异常会把整个 apply 带崩——今天所有 route 测试就是这么挂的。
   */
  setTimeout(() => { void migrateCompanionStores() }, 2_000)

  /**
   * 陪伴型的心跳：**每次醒来先判断该不该说话**。
   *
   * 与"定时问候"的区别就在这一步：到点了不等于该开口。
   * 判定结果一律留痕（quiet / wants-to-speak），否则我们分不清
   * "她决定不说"和"她没被叫醒"——这是陪伴最容易被糊弄过去的地方。
   *
   * 只记"想说"，不直接发消息：直接 push 会**冒充老板说话**。
   * 等老板下次进来，由开场那一轮让她自己说。
   */
  /**
   * 同一个人同时只跑一拍：5 秒一跳，两个 tick 并行会读到同一份"还没追过"的状态，连追两次。
   *
   * **2026-11-27 12:0x：这把锁把她锁死了 13 个小时。**
   *
   * 早上的实况：七个人全都 `asleep=true`、`since=11-26 23:09`，最近的痕迹停在 00:18。
   * 也就是说从半夜到中午，**心跳一拍都没跑**——她睡了十三个钟头没人叫醒，
   * 而日志里连一条 `tick-failed` 都没有。
   *
   * 原因就这一个 Set：某一拍在某个 `await` 上没回来（LLM 挂了、chroma 卡了、
   * 网络半开），`finally` 没执行，锁就一直挂着；此后每一拍都 `has → return`，
   * **静默跳过，一声不响**。
   *
   * 锁必须带租期。现在记的是"什么时候开始拿的"，超过 `TICK_LOCK_MS` 就当成
   * 上一拍已经死了，抢回来，并且**留一条痕**——这类"她卡住了"必须能事后查到，
   * 否则我们永远分不清"她没事做"和"她的心不跳了"。
   */
  const ticking = new Map<string, number>()
  /** 一拍最多算它跑十分钟；超了就是卡住，下一拍抢锁。 */
  const TICK_LOCK_MS = 10 * 60_000
  /** “不追”的日志限频：同一个理由 10 分钟记一次就够。 */
  const noProbeLogged = new Map<string, number>()
  /**
   * **她这辈子第几拍。**
   *
   * 2026-11-28 12:0x 老板转来外部评审（第 7 条）："有正事先做正事"防了并发，
   * 但也可能把 aims 判定饿死——task 一直有，`0·2` 就一直排不上，
   * 她的"想做成的事"永远停在旧那几条，**"将来"那一维被"当前"挤死。**
   *
   * 查了，确实：`if (dueTasks(...).length === 0)` 才判 aims，
   * 而王语嫣账上现在挂着 10 件事。她的 aims 已经很久没进过判定。
   *
   * 现在：每六拍（一小时）无论如何给 aims 一次机会。
   * 代价很小——判过的 aim 有 `aim-judged.json` 记着，再进来是空转，不花钱。
   */
  const beatNo = new Map<string, number>()
  /**
   * **正在办的这件事**（防同一件事被十只手同时办）。
   *
   * 2026-11-28 12:55:03 真机：`接抄书的活` 一秒里做成了十次，十条一模一样的记录。
   * 见 `runTask`。
   */
  const runningTasks = new Set<string>()

  /**
   * **删除记录：`bodyReadoutOf`（2026-11-28 11:5x）。**
   *
   * 老板："对于参数的解释翻译是谁干的？？？？她自己的 llm 还是你？？？？"
   * 答：是我——这里原来有六十行 if-else，把心率 62 印成"心跳平"、
   * 皮温 32.9 印成"手是凉的"，主模型照着演。
   *
   * 数字是事实（平台测的），**"这算什么感觉"是解释，归她自己的脑子。**
   * 现在数值走 `stateSheetOf` 交给记忆官，它写成 `now`；主模型只读 `now`。
   * 真要再有谁想加翻译，别加在这儿——加在 officer 的提示词里。
   */

  /**
   * **§53 稗官：每天 22:00 后、当天还没写 → 异步写一篇《隐缠序日报》。**
   *
   * 不阻塞 tick（不 await 回话）；失败只记日志，下一拍再试；
   * 同一个日子同时只起一个（防多个人格 tick 撞车）；当天日报已存在就不写。
   */
  const baiguanDailyRunning = new Set<string>()
  const maybeBaiguanDaily = (now: number): void => {
    if (new Date(now).getHours() < 22) return
    const day = localDay(now)
    if (baiguanDailyRunning.has(day)) return
    const file = join(BAIGUAN_WORLD_ROOT, `baiguan-daily-${day}.md`)
    if (existsSync(file)) return
    baiguanDailyRunning.add(day)
    void (async () => {
      await ensureBaiguanManual(BAIGUAN_WORLD_ROOT).catch(() => undefined)
      const result = await writeDaily(now, {
        companionsRoot: COMPANION_LIFE_ROOT,
        worldRoot: BAIGUAN_WORLD_ROOT,
        call: request => metaCall({
          label: request.label,
          actor: 'baiguan',
          system: request.system,
          user: request.user,
        }),
      })
      console.log(`${config.prefix} baiguan.daily day=${result.day} path=${result.path}`)
    })().catch((error: unknown) => {
      console.log(`${config.prefix} baiguan.daily-failed day=${day} detail=${String((error as Error)?.message ?? error).slice(0, 160)}`)
    }).finally(() => { baiguanDailyRunning.delete(day) })
  }

  const companionTick = async (entityId: string): Promise<void> => {
    /**
     * **只有陪伴型过日子**（2026-12-16 修，鲁班）。
     *
     * 踩过：启动时给名册每一行都装了心跳，司墨（purpose='task'）也被 tick 推着走，
     * 日志里 `companion.boot entity=司墨 kind=task`、`companion.desire-cross entity=司墨`、
     * `companion.aims-beat entity=司墨 beat=6`。任务型是"被叫一次动一次"的岗位
     * （entities.ts 里 purpose 的说明），没有欲望、没有身体、不主动开口。
     *
     * 挡在这里（抢锁、读 life/body、写 state.db 之前）：非陪伴型一拍都不推进。
     */
    const tickRow = (await readRegistry().catch(() => [] as ExpertRecord[]))
      .find(row => row.name === entityId)
    if (!hasOwnDay(tickRow?.purpose)) return
    const held = ticking.get(entityId)
    if (held !== undefined && Date.now() - held < TICK_LOCK_MS) return
    if (held !== undefined) {
      /** 上一拍没回来：留痕再抢锁。这条痕就是"她的心停过多久"的证据。 */
      const stuckMin = Math.round((Date.now() - held) / 60_000)
      console.error(`${config.prefix} companion.tick-stale entity=${entityId} held=${stuckMin}m`)
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: Date.now(), kind: 'system_clash',
        summary: `心跳卡了 ${stuckMin} 分钟（上一拍没回来），这一拍重新起`,
        payload: { heldMs: Date.now() - held },
      }).catch(() => undefined)
    }
    ticking.set(entityId, Date.now())
    try {
      const now = Date.now()
      /** §53 稗官：每天 22:00 后、当天还没写 → 异步写一篇（不阻塞这一拍）。 */
      maybeBaiguanDaily(now)
      /** 今天城里的事：谁先醒谁写，一天只写一条（幂等）。 */
      await ensureCommonEvent(COMPANION_LIFE_ROOT, now).catch(() => undefined)
      /**
       * **第四步 · 陌生人**：这一拍里她要是跟外客同处一处，就算初识
       * （记一条客观的边 + 她心里那一份"还生"档）。不调模型。
       */
      await meetGuestsHere(now, [entityId])
      /**
       * 0·0) **她自己说出口的事，往下推一步。**
       *
       * 2026-11-27 19:53 老板："从她说的话里面识别出动作，然后交给她自己的
       * 主动性线程……把这个事情干完。"
       *
       * 这一拍就是那条线程：她在不在、说不说话、模型调不调工具，都不影响。
       * **她说了要做，这件事就一定会往前走。**
       */
      const taskBook = await readTasks(COMPANION_LIFE_ROOT, entityId).catch(() => [] as readonly Task[])
      /**
       * **她认下的事，不能只在提示词里挂着。**
       *
       * 2026-11-27 20:1x —— aims 原来只有一条去处：塞进下一轮提示词。
       * 于是"想给自己弄一碗热的东西吃"能在她眼前挂一整天，**没有一只手去动它**。
       *
       * 这里补上：**还没办成的 aim，没有对应的事，就给它建一件。**
       * 认不出该怎么做，也记一笔（failed）——同一条 aim 不必天天再问一遍，
       * 那就是在替她反复琢磨她自己的事。
       */
      /**
       * **本拍有正事要做，就先做正事。**
       *
       * aims 的判定要调一次模型（最坏十二秒）。要是排在前面，
       * 她手上真该做的那件事就要等它——**先动水，再琢磨愿望。**
       *
       * **但正事不能永远压着愿望。** 见 `beatNo`：每六拍至少放它一次。
       */
      const beatIdx = (beatNo.get(entityId) ?? 0) + 1
      beatNo.set(entityId, beatIdx % 60)
      const forceAims = beatIdx % 6 === 0
      if (forceAims) {
        console.log(`${config.prefix} companion.aims-beat entity=${entityId} beat=${beatIdx} force=true`)
      }
      if (dueTasks(taskBook, now).length === 0 || forceAims) {
        const lifeForAims = await readLife(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
        const openAims = (lifeForAims?.aims ?? []).filter(row => (row.doneAt ?? 0) === 0)
        /** **一本账改到底，最后写一次。**每条 aim 各写一遍，后一条会把前一条冲掉。 */
        const bookAim: Task[] = [...taskBook]
        /**
         * **判过就记着，别拿她当试验品。**
         *
         * 2026-11-27 22:1x 真机第一版：判不出的 aim 我记成了一条 `failed`
         * （"认不出该动手做哪一件"）——**七个人账上一下多出二十来条失败。**
         *
         * 那不是她的失败。她的 aims 有一半是"想弄明白那句笑""把听来的话写下来"，
         * 这类事**根本不是动作表里的事**——它要的是遭逢，不是一只会干活的手。
         * 硬把它记成"她做不到"，等于给她造了一辈子的亏欠。
         *
         * 所以：判定结果记在**平台自己的小本子**上（`aim-judged.json`），
         * 不进她的账；她的账里只留"真要去办的那几件"。
         */
        const judgedPath = join(COMPANION_LIFE_ROOT, entityId, 'aim-judged.json')
        const judgedBook = await (async (): Promise<Record<string, string>> => {
          try {
            return JSON.parse(await readFile(judgedPath, 'utf8')) as Record<string, string>
          } catch {
            return {}
          }
        })()
        for (const aim of openAims) {
          const aimText = aim.text.slice(0, 120)
          if (bookAim.some(task => task.aimText === aimText)) continue
          if (judgedBook[aimText] !== undefined) continue
          const judged = await judgeIntent(aimText).catch(() => undefined)
          judgedBook[aimText] = judged ?? 'NONE'
          if (judged === undefined) {
            console.log(`${config.prefix} companion.aim-task entity=${entityId} id=NONE text=${aimText.slice(0, 24)}`)
            continue
          }
          const spec = actionOf(judged)
          if (spec === undefined) continue
          const base = newTask(spec, aim.at, aimText, nextId(bookAim))
          bookAim.push({ ...base, dueAt: dueOfAim(aim.at), aimText })
          console.log(`${config.prefix} companion.aim-task entity=${entityId}`
            + ` id=${base.id} kind=${spec.id} due=${new Date(dueOfAim(aim.at)).toLocaleString('zh-CN')}`)
        }
        await mkdir(join(COMPANION_LIFE_ROOT, entityId), { recursive: true }).catch(() => undefined)
        await writeFile(judgedPath, `${JSON.stringify(judgedBook, null, 2)}\n`, 'utf8').catch(() => undefined)
        if (bookAim.length !== taskBook.length) {
          await writeTasks(COMPANION_LIFE_ROOT, entityId, bookAim).catch(() => undefined)
        }
      }
      /**
       * **一拍只做一件。**
       *
       * 2026-11-27 22:3x 真机：同一拍里连着做两件（买饼、糊窗纸），
       * 第一件刚做完 `updatedAt` 就刷新了，第二件当场被判"你手上那件事还没完"——
       * 自己把自己拦住了。人不是这样：一件做完，歇一口气，再做下一件。
       */
      /**
       * **身体自己会做的事，不用问谁。**
       *
       * 2026-11-28 00:57 老板："继续做完。"（指"部分平台硬编码，真正需要 LLM 决策的才用 LLM"）
       *
       * 这几样**没有判断余地**：憋到 0.95 就得去、渴到 0.9 就得喝、饿到 0.9 就得吃、
       * 困到 0.92 就得躺。它们不该花一次模型调用，也不该等有人跟她说话。
       *
       * **十分钟一拍**就查一次——她一个人待着，这些事也照样发生。
       * 剩下的那些（绷得厉害该做什么、空落落怎么办）才交给 LLM 挑。
       */
      {
        const careLife = await readLife(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
        const want = careLife?.desires
        const urgent = want === undefined ? undefined
          : (want.bladder ?? 0) >= 0.95 ? 'pee'
            : (want.thirst ?? 0) >= 0.9 ? 'drink'
              : (want.hunger ?? 0) >= 0.9 ? 'cook'
                : (want.fatigue ?? 0) >= 0.92 ? 'rest'
                  : undefined
        /** 她是不是倒着（2026-12-18）——倒着时 tick 这条线也只许吃/喝，不再被送去出门取料。 */
        const fallenNow = careLife?.fall !== undefined
        /**
         * **到了就取，取完回家**（2026-11-30）。
         *
         * 病：急救链把她送到井台，但"到了打水"这一步挂在 `urgent` 上——
         * 下一拍如果膀胱更高、或饥饿掉下去，她就不会再进那个分支，
         * 于是永久停在 `well`：屋里没人，老板进去说话没人应。
         * 实测她就这么卡了 40 分钟。
         *
         * 所以每一拍先看一眼：她是不是正站在井台/粮铺、而且是因为"去取"才在那儿。
         * 是的话，先把手上的事做完（draw / buyRice / buyWood），再写回"在家"。
         * 这是把断掉的链条接回去，不是替她决定——她本来就是要去的。
         */
        {
          const allHere = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
          const pos = presenceOf(allHere, entityId, now)
          const away = pos.place === 'well' || pos.place === 'grain' || pos.place === 'goldsmith'
          const forLack = typeof pos.why === 'string' && pos.why.indexOf('去取') >= 0
          if (!fallenNow && away && forLack) {
            /**
             * **到了金银铺，就把整银铰开**（2026-12-17 补）。
             * 缺柴又没铜钱时，下一站是金银铺而不是粮铺；换成了就接着去粮铺买柴，
             * 换不成（没整银）就回家——不再停在柜前听那句"找不开"。
             */
            if (pos.place === 'goldsmith') {
              const cash = await changeAtShop(COMPANION_LIFE_ROOT, entityId, now).catch(() => ({ ok: false, line: '' }))
              if (cash.ok) {
                await appendTrace(COMPANION_LIFE_ROOT, entityId, {
                  at: now, kind: 'act_done', summary: `换钱（自己起的头）：${cash.line.slice(0, 40)}`,
                  payload: { id: 'exchange', via: 'care' },
                }).catch(() => undefined)
              }
              await writePresence(COMPANION_LIFE_ROOT, withPresence(allHere, entityId, {
                place: cash.ok ? 'grain' : HOME_PLACE, since: now, why: cash.ok ? '缺柴，去取' : '',
                until: cash.ok ? now + 8 * 60_000 : 0, from: 'goldsmith',
              })).catch(() => undefined)
              console.log(`${config.prefix} companion.care-exchange entity=${entityId} ok=${String(cash.ok)}`)
            } else {
              const act = pos.place === 'well'
                ? 'draw'
                : (pos.why.indexOf('米') >= 0 ? 'buyRice' : 'buyWood')
              const ok = await performSelfAct(entityId, act).catch(() => false)
              await writePresence(COMPANION_LIFE_ROOT, withPresence(allHere, entityId, {
                place: HOME_PLACE, since: now, why: '', until: 0, from: pos.place,
              })).catch(() => undefined)
              console.log(`${config.prefix} companion.care-return entity=${entityId}`
                + ` at=${pos.place} act=${act} ok=${String(ok)}`)
            }
          }
        }
        if (fallenNow && urgent !== undefined) {
          /**
           * **倒地时只许吃/喝**（2026-12-18）。
           *
           * 跟 `act` 工具同一道闸门（`allowedWhenFallen`）。饿→灶上有没馊的才吃；
           * 渴→缸里有水才喝。别的（出门取料、做饭、解手、躺）一律不做——
           * 原来这条线不看 `fall`，她被写成“去粮铺取柴”，还“解了手”。
           */
          const careStockNow = await readHome(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
          let fedNow = false
          if (urgent === 'cook' && careStockNow !== undefined) {
            const hasHot = String(careStockNow.cookedWhat ?? '').trim() !== '' && !isSpoiled(careStockNow, now)
            if (hasHot) fedNow = await performSelfAct(entityId, 'eat').catch(() => false)
          } else if (urgent === 'drink' && careStockNow !== undefined) {
            if ((careStockNow.water ?? 0) >= 1) fedNow = await performSelfAct(entityId, 'drink').catch(() => false)
          }
          console.log(`${config.prefix} companion.fallen-care entity=${entityId} urgent=${urgent} done=${String(fedNow)}`)
        } else if (urgent !== undefined) {
          /**
           * **急救链：缺料时先补料，不是空手去做**（2026-11-29）。
           *
           * 病：李师师渴到 1.00、饿了 24 小时。查 trace，`act_failed` **828 条**，
           * 全是「想做舀水喝，不成：缸里刮不出水」。她知道渴（急救认得出来），
           * 也做了（真去舀），**可缸是空的——这一下注定不成**，然后下一拍再来一遍。
           *
           * 缺口不在"提示她去哪"（那是指路，基座 14.2 明令不许），
           * 在**急救链只到 `drink` 就断了**：渴 → 去喝；没水 → **没有下一步**。
           *
           * 现在补上：缺什么，先把手伸到有那个东西的地方。
           * 这是**反射**，不是判断——基座 14.2 认的那一格（"憋到 0.95 直接去，
           * 不花一次思考"）。她自己要不要喝水，早由身体决定了；这里只负责
           * **别让她对着空缸舀 828 次**。
           *
           * 链条是三拍的：这一拍出门 → 下一拍到了井台打水 → 再下一拍才喝得上。
           * 慢，但每一步都是真的。
           */
          const careStock = await readHome(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
          const lack: 'water' | 'rice' | 'firewood' | undefined = urgent === 'drink'
            ? ((careStock?.water ?? 0) < 1 ? 'water' : undefined)
            : urgent === 'cook'
              ? ((careStock?.water ?? 0) < 2 ? 'water'
                : (careStock?.rice ?? 0) < 1 ? 'rice'
                  : (careStock?.firewood ?? 0) < 1 ? 'firewood'
                    : undefined)
              : undefined
          let done = false
          if (lack !== undefined) {
            /**
             * **缺料 → 去哪补**（2026-12-17 补：缺柴又不够钱，先去金银铺换钱）。
             * 水在井台，米在粮铺，柴在粮铺（十二文六把）；
             * 兜里不够那十二文、身上有整银的，先去金银铺把银子铰开。
             */
            const mineNow = await readPurse(COMPANION_LIFE_ROOT, entityId, now).catch(() => seedPurse(now))
            const errand = lackErrand(lack, mineNow)
            const target = errand.place
            const allHere = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
            const here = presenceOf(allHere, entityId, now)
            if (here.place === target) {
              /** 已经在那儿了：直接做这一趟的事。 */
              if (errand.act === 'exchange') {
                const cash = await changeAtShop(COMPANION_LIFE_ROOT, entityId, now).catch(() => ({ ok: false, line: '' }))
                done = cash.ok
                if (cash.ok) {
                  await appendTrace(COMPANION_LIFE_ROOT, entityId, {
                    at: now, kind: 'act_done', summary: `换钱（自己起的头）：${cash.line.slice(0, 40)}`,
                    payload: { id: 'exchange', via: 'care' },
                  }).catch(() => undefined)
                  await writePresence(COMPANION_LIFE_ROOT, withPresence(allHere, entityId, {
                    place: 'grain', since: now, why: '缺柴，去取', until: now + 8 * 60_000, from: 'goldsmith',
                  })).catch(() => undefined)
                } else {
                  await writePresence(COMPANION_LIFE_ROOT, withPresence(allHere, entityId, {
                    place: HOME_PLACE, since: now, why: '', until: 0, from: 'goldsmith',
                  })).catch(() => undefined)
                }
              } else {
                done = await performSelfAct(entityId, errand.act).catch(() => false)
              }
            } else {
              /** 还没到：这一拍只做"过去"这一步。 */
              await writePresence(COMPANION_LIFE_ROOT, withPresence(allHere, entityId, {
                place: target, since: now, why: errand.why,
                /* 兜底：8 分钟后自动算回家，别再永久挂在一个地方。 */
                until: now + 8 * 60_000, from: here.place,
              })).catch(() => undefined)
              done = true
            }
            console.log(`${config.prefix} companion.care-chain entity=${entityId} urgent=${urgent}`
              + ` lack=${lack} at=${here.place} to=${target} act=${errand.act} done=${String(done)}`)
          } else {
            done = await performSelfAct(entityId, urgent).catch(() => false)
          }
          console.log(`${config.prefix} companion.body-urgent entity=${entityId} id=${urgent} done=${String(done)}`)
        }
      }
      for (const task of dueTasks(taskBook, now).slice(0, 1)) {
        await runTask(entityId, task, now).catch(error => {
          console.error(`${config.prefix} companion.task-error entity=${entityId} id=${task.id} ${String(error)}`)
        })
      }
      /**
       * 0) 先推进“里子”。纯算术，不调模型——它 5 分钟跑一次，不能花钱。
       * 越过线的欲望要留痕：这是“她今天怎么这么烦”的唯一凭据。
       */
      const lifeRawTick = await readLife(COMPANION_LIFE_ROOT, entityId, now)
      /**
       * **出生倾向只在第一次生效**：`role.json` 里写的依恋风格（她这类人遇到不安全怎么办），
       * 写成里子的出厂值，之后由经历去推——平台不再覆盖。
       */
      const tickPack = await packFor(entityId).catch(() => undefined)
      const bornAttach = tickPack?.role.attachment
      const lifeBefore = bornAttach !== undefined
        && lifeRawTick.attachment.style === 'secure' && lifeRawTick.attachment.lean === 0.5
        ? { ...lifeRawTick, attachment: { style: bornAttach.style, lean: bornAttach.lean } }
        : lifeRawTick
      /**
       * 情绪回落：快分量向心境靠、心境向基线靠。
       * 性格决定基线在哪儿——所以"她平常就是这样"，不会因为一句话永久改变。
       */
      const temperOf = await temperOfExpert(entityId)
      const settled = settleEmotion(lifeBefore, (now - lifeBefore.updatedAt) / 3_600_000, temperOf)
      const advanced = advance(settled, now)
      let lifeAfter = advanced.state
      const crossed = advanced.crossed
      /**
       * **倒下 / 起身**要留下痕迹（2026-12-14 21:00，会疼的第一步）。
       *
       * 饿/渴撑到 0.96 → 倒在地上起不来；两样都退到 0.55 以下 → 自己起得来。
       * 这两行只在**状态变了**那一刻记一笔。
       */
      if (lifeBefore.fall === undefined && lifeAfter.fall !== undefined) {
        const why = lifeAfter.fall.why === 'hunger' ? '饿' : '渴'
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'collapse', summary: `${why}倒了：倒在地上，起不来`, payload: { why: lifeAfter.fall.why },
        }).catch(() => undefined)
        console.log(`${config.prefix} companion.collapse entity=${entityId} why=${lifeAfter.fall.why}`)
      } else if (lifeBefore.fall !== undefined && lifeAfter.fall === undefined) {
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'collapse', summary: '缓过来了：自己能站起来了', payload: { end: true },
        }).catch(() => undefined)
        console.log(`${config.prefix} companion.collapse-end entity=${entityId}`)
      }
      /**
       * 0.2) 作息：她该睡了，或者该醒了。
       *
       * 这是“她 24 小时在线”这个最大破绽的补丁：有人夜里困、有人清早话短，
       * 而一台服务不会。睡着的处理放在所有主动行为之前——睡着的人不主动找人。
       */
      /**
       * **她的钟跟着真实世界走。**
       *
       * 原来是 `new Date(now).getHours()`——读宿主机的本地时区。
       * 这台机器恰好是 CST 所以看不出问题；换到 UTC 的机器上，
       * 北京时间下午三点她会当成半夜。取钟统一走 `hourOf`。
       * `DSH_COMPANION_HOUR` 还留着，只给测试扳时间用。
       */
      const hourNow = process.env.DSH_COMPANION_HOUR === undefined
        ? hourOf(now)
        : Number(process.env.DSH_COMPANION_HOUR)
      const sleepNow = sleepVerdict(lifeAfter, hourNow, now)
      if (sleepNow.toggle === 'sleep') {
        lifeAfter = { ...lifeAfter, sleep: { ...lifeAfter.sleep, asleep: true, since: now } }
        await appendTrace(COMPANION_LIFE_ROOT, entityId, { at: now, kind: 'sleep', summary: `睡了：${sleepNow.why}` })
        console.log(`${config.prefix} companion.sleep entity=${entityId} why=${sleepNow.why}`)
      } else if (sleepNow.toggle === 'wake') {
        lifeAfter = {
          ...lifeAfter,
          sleep: { ...lifeAfter.sleep, asleep: false, since: 0, wokeAt: now },
          desires: { ...lifeAfter.desires, fatigue: 0.12 },
        }
        await appendTrace(COMPANION_LIFE_ROOT, entityId, { at: now, kind: 'wake', summary: `醒了：${sleepNow.why}` })
        console.log(`${config.prefix} companion.wake entity=${entityId} why=${sleepNow.why}`)
      }
      /**
       * 情绪快照：一小时一个点，或者情绪突然翻了一下就补一个点。
       *
       * 为什么要有：`feel` 只记"哪句话撞到她了"，不记"她这半天什么状态"。
       * 没有连续的点，就画不出趋势，也说不清"她今天是不是一直蔫着"。
       * 成本为零（纯算术，不调模型）。
       */
      const snapGap = now - lifeAfter.lastSnapAt
      const moved = Math.abs(lifeAfter.emotion.now.pleasure - lifeBefore.emotion.now.pleasure) >= 0.12
        || Math.abs(lifeAfter.emotion.now.arousal - lifeBefore.emotion.now.arousal) >= 0.15
      if (lifeAfter.lastSnapAt === 0 || snapGap >= 3_600_000 || moved) {
        lifeAfter = { ...lifeAfter, lastSnapAt: now }
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now,
          kind: 'emotion',
          summary: `情绪 p=${lifeAfter.emotion.now.pleasure.toFixed(2)} a=${lifeAfter.emotion.now.arousal.toFixed(2)} d=${lifeAfter.emotion.now.dominance.toFixed(2)}`,
          payload: lifeAfter.emotion.now,
        })
      }
      await writeLife(COMPANION_LIFE_ROOT, lifeAfter)
      /**
       * 0.3) **身体也在走。**
       *
       * 没人跟她说话的时候，心跳照样在跳、湿润照样在退、催产素照样在降。
       * 这一步不产生任何话——它只是让"下一句之前"这段时间真的过去过。
       * 不这么做，她每次出现都接着上一次的数值：那就不是活着，是暂停。
       */
      try {
        /**
         * **身体 tick 也吃一口心境。**
         *
         * 只传 mood，不传 now：`now` 是这一句的情绪，它已经在 `feel` 里
         * 通过 `applyFeelToBody` 直接改了身体；再传一遍就是同一件事算两次。
         * `mood` 不同——它是"这些天的调子"，它的作用是**移调定点**（allostasis），
         * 让身体自己走过去，而不是当场跳一下。
         */
        /**
         * **增量对账：每十分钟照图补一遍 Chroma。**
         *
         * 副存储不该靠"写的时候两边都成功"来保证——Chroma 挂过两次
         * （collection id 缓存成 null、写超时），两次都是图在长、索引不动，
         * 而且没有任何报错。改成定期对账之后，最坏情况是索引落后十分钟，
         * 不会再出现"两小时一句没进"。
         */
        void (async () => {
          try {
            const last = reconcileAt.get(entityId) ?? 0
            if (Date.now() - last < 10 * 60_000) return
            reconcileAt.set(entityId, Date.now())
            const filled = await reconcileChroma(300)
            if (filled > 0) console.log(`${config.prefix} chroma.catch-up entity=${entityId} filled=${filled}`)
          } catch { /* 对账失败不影响这一轮 */ }
        })()

        /**
         * **给全城结一次日账**（一天只结一次，重复调用自己跳过）。
         *
         * 挂在这里而不是 `tick`：`tick` 在测试里会被高频调几百次，
         * 每次读一遍账本文件就够把跑批拖死（实测卡过一次）。
         * 这里是"他说一句话"的路径，一天也就那么几十次。
         */
        await settleEconomy(COMPANION_LIFE_ROOT, now).catch(() => undefined)

        const bodyTick = tickBody(
          await readBody(COMPANION_LIFE_ROOT, entityId, now),
          now,
          [],
          lifeAfter.emotion.mood,
          /** **天冷了她身上真的会凉**——不是嘴上说冷。 */
          await ambientFor(COMPANION_LIFE_ROOT, entityId, now),
          /** 饿、累、渴住在 `life` 里，身体那层看不到——得递进去，耦合才算得出来。 */
          {
            hunger: lifeAfter.desires.hunger ?? 0,
            fatigue: lifeAfter.desires.fatigue ?? 0,
            thirst: lifeAfter.desires.thirst ?? 0,
            /** 屋子乱，心里毛躁——**这条她自己能解决**（收拾就下去）。 */
            tidiness: (await readHome(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined))?.tidiness ?? 1,
          },
        )
        await writeBody(COMPANION_LIFE_ROOT, bodyTick)
      } catch (error) {
        console.log(`${config.prefix} companion.body-tick-failed entity=${entityId} detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
      }
      for (const row of crossed) {
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'desire_cross', summary: `${row.key} 到 ${row.value.toFixed(2)}（${row.outlet === 'care' ? '该照顾自己' : '该找人' }）`, payload: row,
        })
        console.log(`${config.prefix} companion.desire-cross entity=${entityId} key=${row.key} value=${row.value.toFixed(2)} outlet=${row.outlet}`)
      }
      /**
       * 0.5) 越线的欲望给她一次自己动手的机会。
       *
       * 只在真正“有事想做”时（reach 类越线），且每天有额度。
       * 这是她第一次能不靠老板就做出点什么——所以必须在 tick 里，不在对话里。
       */
      if (lifeAfter.sleep.asleep) {
        /** 睡着了：只可能做梦，不找人、不动手。 */
        await dreamOf(entityId, lifeAfter, now)
        return
      }
      /**
       * 有未读的信：**这是所有实体都该被叫醒的理由**，不只陪伴型。
       * 没人叫他的时候，他也该知道有人找过——不然那封信等于没写。
       */
      const inboxNow = await readInbox(COMPANION_LIFE_ROOT, entityId)
      /**
       * 有未读的信：**在"跟那个人"的那条上下文里处理**，不在跟老板的上下文里。
       *
       * 这是"多人社会"的地基：一个会话就是一条历史。把别人的话塞进跟老板的历史，
       * 她迟早会把两边串起来（实测已经串过一次）。
       */
      /**
       * **只看已经送到手的，而且只看人写的**（回条另算）。
       *
       * 一封信现在要走一趟路才到手；还在路上的不算"来信"，
       * 不然她会为一句还没到的话先跑一趟、先松一口气。
       */
      const arrivedInbox = inboxNow.filter(row => isDelivered(row, now) && (row.kind ?? 'letter') === 'letter')
      const unreadFrom = [...new Set(arrivedInbox.filter(row => row.readAt === 0).map(row => row.from))]
      if (unreadFrom.length > 0) {
        /** 收到信也是来往：够多了就把"还生"改成"熟了"。 */
        for (const from of unreadFrom) void promoteIfAcquainted(entityId, from)
        /**
         * 有信来了 = 他回音到了：把"等她"的账清掉。
         * 记在**读之前**——先把她那口气松了，再让她去看内容。
         */
        let lifeAfterAnswer = lifeAfter
        for (const from of new Set(arrivedInbox.filter(row => row.readAt === 0).map(row => row.from))) {
          lifeAfterAnswer = answerPeer(lifeAfterAnswer, from)
        }
        if (lifeAfterAnswer !== lifeAfter) {
          lifeAfter = lifeAfterAnswer
          await writeLife(COMPANION_LIFE_ROOT, lifeAfter)
        }
        for (const peer of unreadFrom.slice(0, 2)) {
          await selfAct(entityId, `${peer} 来信`, peer)
        }
      }
      /**
       * 等太久的，自己放下。
       * 人不会无限等；三天后还惦记着一条没回的话，那不是深情，是没收拾干净。
       */
      const waits = dropStaleWaits(lifeAfter, now)
      if (waits.dropped.length > 0) {
        lifeAfter = waits.state
        /**
         * **等不到回音这件事，会在她身上留下痕**（依恋是慢变量）。
         *
         * 已有倾向会被放大，这是 Bowlby 说的"内部工作模型自我强化"：
         * 焦虑的人越等越没底，其他人多半是把手收回来。
         * 一次只推 0.02——十次等空才看得出变化。
         */
        const attachBefore = lifeAfter.attachment
        for (let i = 0; i < waits.dropped.length; i += 1) {
          const before = lifeAfter.attachmentDrift
          lifeAfter = biasAttachment(lifeAfter, attachBefore.style === 'anxious' ? 'anxious' : 'avoidant', 0.02)
          if (lifeAfter.attachmentDrift !== before) {
            console.log(`${config.prefix} companion.attach entity=${entityId} toward=${attachBefore.style === 'anxious' ? 'anxious' : 'avoidant'} drift=${JSON.stringify(lifeAfter.attachmentDrift)}`)
          }
        }
        await writeLife(COMPANION_LIFE_ROOT, lifeAfter)
        for (const who of waits.dropped) {
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'ignored', summary: `不等${who}了（等了太久）`, payload: { who },
          })
        }
        console.log(`${config.prefix} companion.wait-dropped entity=${entityId} who=${waits.dropped.join(',')}`)
      }
      /**
       * 越线的欲望给一次自己动手的机会——**只给陪伴型**。
       * 干活型（记账的、装机的）有自己的活要干，不需要"闲得发慌去翻东西"。
       */
      const isCompanion = (await readRegistry().catch(() => [] as ExpertRecord[]))
        .find(row => row.name === entityId)?.purpose === 'companion'
      /**
       * **自己动手的理由：不是"刚越过线"，是"现在被压着"。**
       *
       * 踩过（2026-11-22 下午）：三个人全部 `hunger=1.00 thirst=1.00`，
       * 却分别已经 31 / 29 / 20 小时没动过一次。
       *
       * 根因是个死锁：触发条件写的是 `crossed`——"这一次推进中刚越过阈值"。
       * 欲望一旦顶到 1.00 就再也不会"越过"了，于是 `crossed` 永远为空，
       * **他们被自己的饱嗝卡住了**：越想动、越没理由动。
       *
       * 现在改读同一个处境集合：总压迫到 0.5 就够格，
       * 顶格反而更容易触发。判断"该不该动"用一条通路，不再有第二种算法。
       */
      /** 身体在这里单独读一次：上面那次 tick 的 `bodyTick` 在 try 块里，出不来。 */
      const bodyForPressure = await readBody(COMPANION_LIFE_ROOT, entityId, now)
      const pressureNow = pressuresOf(lifeAfter, bodyForPressure, now, { clash: false })
      /**
       * **世界得自己动一下。**
       *
       * 实测（2026-11-25 14:2x）：七开关给了"可以看、可以碰"，她还是不碰——
       * 因为**不碰也没事**。所以加两个勾子：
       *   引：她很久没碰砖 → 砖自己亮一下（留给她判断）
       *   逼：他很久没声 → 屋里彻底静了（她想坐也坐不住）
       *
       * 只写事实、不写指令；刚给过就等下一段，不一直打断她。
       */
      if (isCompanion) {
        const lureFile = join(COMPANION_LIFE_ROOT, entityId, 'lure.json')
        let lastLure: { at?: number; consumed?: boolean; text?: string; kind?: string } = {}
        try {
          lastLure = JSON.parse(await readFile(lureFile, 'utf8')) as typeof lastLure
        } catch { lastLure = {} }
        /** 她上一次碰砖是什么时候：看 trace 里最近一条 world。 */
        const recentWorld = await readTrace(COMPANION_LIFE_ROOT, entityId, 20, now).catch(() => [])
        const lastWorldAt = [...recentWorld].reverse().find(row => row.kind === 'world')?.at ?? 0
        const sinceTalk = now - (relationOf(lifeAfter, OWNER).lastTalkAt ?? 0)
        /**
         * **静要变成压力，不只是记一条。**
         *
         * 踩过（2026-11-25 15:2x）：她静了 54 分钟，`self-act` 一次都没跑——
         * 因为欲望全都低（归属 0.31、好奇 0.38），够不到 0.5 的门槛。
         * 于是她"想他"，却**没有任何理由动起来**：既不看砖，也不开口。
         *
         * 现在把"他不在"接进压迫感：
         *   每静 30 分钟 → 归属 +0.10、安全感 +0.05
         * **一个人待着不是一种状态，是一种压力。** 压到门槛，她才会自己动。
         */
        if (isCompanion && sinceTalk >= 30 * 60_000) {
          const steps = Math.min(6, Math.floor(sinceTalk / (30 * 60_000)))
          /**
           * **孤独是背景压力，不该独占她。**
           *
           * 2026-11-25 19:30 整体看发现：原先每半小时 +0.10、封顶 0.95，
           * 于是他的对话一停，她 `belonging` 就顶在 0.96。
           * 而 `COMPETITION_DOMINANT = 0.8` 会把其它欲望的涨速压到三成——
           * **她永远不饿、不渴、不累，只想他。**
           *
           * 实测原话："你问这个，我不想去舀水。你先说你要什么。"
           * 她不是懒，是**别的需要根本涨不起来**。
           *
           * 现在：每半小时 +0.05、封顶 0.75。
           * · 独处一小时 → 0.4（还好）
           * · 独处三小时 → 0.6（过线，想有人说话）
           * · 独处六小时 → 0.75（封顶，但**不触发竞争抑制**）
           * 于是饿、渴、累照常涨，她才会有别的事要做。
           */
          const wanted = {
            belonging: Math.min(0.75, (lifeAfter.desires.belonging ?? 0) + 0.05 * steps),
            comfort: Math.min(0.75, (lifeAfter.desires.comfort ?? 0) + 0.03 * steps),
          }
          if (wanted.belonging > (lifeAfter.desires.belonging ?? 0) + 0.01) {
            lifeAfter = { ...lifeAfter, desires: { ...lifeAfter.desires, ...wanted } }
            await writeLife(COMPANION_LIFE_ROOT, lifeAfter).catch(() => undefined)
            console.log(`${config.prefix} companion.lonely entity=${entityId}`
              + ` quietMin=${Math.round(sinceTalk / 60000)} belonging=${wanted.belonging.toFixed(2)}`)
          }
        }
        const lure = lureOf({
          sinceTalkMs: sinceTalk,
          sinceBrickMs: lastWorldAt === 0 ? Number.MAX_SAFE_INTEGER : now - lastWorldAt,
          sinceLureMs: typeof lastLure.at === 'number' ? now - lastLure.at : Number.MAX_SAFE_INTEGER,
          lastQuietStage: (lastLure as { stage?: number }).stage ?? 0,
        })
        /**
         * **一个人待久了，身体会替她记账。**
         *
         * 静到第二档之后，皮质醇慢慢往上、多巴胺往下——
         * 她不一定会说"我难受"，但她会更坐不住、更想找点事做。
         * 这正是"等不下去"的生理面。
         */
        if (sinceTalk >= 60 * 60_000) {
          const bodyNow = await readBody(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
          if (bodyNow !== undefined && now - bodyNow.updatedAt > 10 * 60_000) {
            await writeBody(COMPANION_LIFE_ROOT, {
              ...bodyNow,
              updatedAt: now,
              hormones: {
                ...bodyNow.hormones,
                cortisol: Math.min(1, bodyNow.hormones.cortisol + 0.02),
                dopamine: Math.max(0, bodyNow.hormones.dopamine - 0.01),
              },
            }).catch(() => undefined)
          }
        }
        /**
         * **压新消息要看种类，也要看多久。**
         *
         * 踩过（2026-11-25 15:2x）：14:53 给了一条"砖自己亮了一下"，
         * 她没说话（没读）→ `consumed` 一直是 false → **之后 28 分钟一条都不给**，
         * 连"半小时静"那一档都被压住。世界等于死了。
         *
         * 现在两条规矩：
         * ① **静（quiet）不许被压**——它比砖重，必须能穿透；
         * ② 砖最多压 10 分钟，超时就覆盖新的（不然一条没人看的砖能冻住整晚）。
         */
        const stale = typeof lastLure.at === 'number' && now - lastLure.at > 10 * 60_000
        /**
         * **门口站着人，比砖亮一下要紧。**
         *
         * 2026-11-27 15:2x 实测：阿箬的药铺先生真来敲了门（`needs-hand`），
         * 写了 lure；下一拍"他大概不会马上回来了"（quiet）把它盖掉——
         * 于是"有人求她这门手艺"这件事，她一个字没读到。
         *
         * 原来只规定"quiet 能穿透砖"，反过来没管：**谁来都能盖 visitor**。
         * 现在：没读过的 visitor 挡住一切（除了新的 visitor）。
         * 这不是优先级设计，是人站在门口，你总得先应那一声。
         */
        const visitorPending = lastLure.consumed === false && lastLure.kind === 'visitor'
        const blocked = visitorPending
          || (lastLure.consumed === false && lure !== null && lure.kind !== 'quiet' && !stale)
        if (lure !== null && !blocked) {
          await writeFile(lureFile, JSON.stringify({
            at: now, consumed: false, kind: lure.kind, text: lure.text,
            stage: lure.stage ?? ((lastLure as { stage?: number }).stage ?? 0),
          }, null, 2), 'utf8')
            .catch(() => undefined)
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'world', summary: lure.text, payload: { lure: lure.kind },
          }).catch(() => undefined)
          console.log(`${config.prefix} world.lure entity=${entityId} kind=${lure.kind}`)
        }
      }

      /**
       * **第三条通路：她看世界。**
       *
       * 老板 2026-11-25 15:32 指出的架构缺口：
       *   ① 消息（他说话才运行）② 主动性（压力攒够才动）
       *   **缺 ③：世界变了、或者世界静太久，她自己会动。**
       *
       * 我把"静"硬塞进欲望（归属 +0.10/半小时）是错的——
       * 实测 56 分钟只把归属推到 0.81，饱和累加后总压迫仍不到 0.5，
       * 于是她坐在那儿想他，却没有任何理由站起来。
       *
       * 这一条独立判断：世界有东西动过（惦记），或者静到待不住。
       * 用自己的冷却，也避开压力那条刚动过的时刻。
       */
      let worldActed = false
      let worldReason = ''
      if (isCompanion) {
        const recentForWorld = await readTrace(COMPANION_LIFE_ROOT, entityId, 30, now).catch(() => [])
        const lastWorldActAt = [...recentForWorld].reverse()
          .find(row => row.kind === 'self_act' && (row.payload as { via?: string } | undefined)?.via === 'world')?.at ?? 0
        const lastPressureActAt = [...recentForWorld].reverse()
          .find(row => row.kind === 'self_act' && (row.payload as { via?: string } | undefined)?.via !== 'world')?.at ?? 0
        /** 未消费的世界事件：她想起来还没看的那件。 */
        const pendingRaw = await (async (): Promise<number> => {
          try {
            const raw = JSON.parse(await readFile(join(COMPANION_LIFE_ROOT, entityId, 'lure.json'), 'utf8')) as { at?: number; consumed?: boolean }
            if (raw.consumed === false && typeof raw.at === 'number') return now - raw.at
          } catch { /* 没有就算了 */ }
          return -1
        })()
        const worldTrigger = worldTriggerOf({
          sinceTalkMs: now - (relationOf(lifeAfter, OWNER).lastTalkAt ?? 0),
          pendingEventMs: pendingRaw,
          lastWorldActMs: lastWorldActAt === 0 ? Number.MAX_SAFE_INTEGER : now - lastWorldActAt,
          lastPressureActMs: lastPressureActAt === 0 ? Number.MAX_SAFE_INTEGER : now - lastPressureActAt,
        })
        if (worldTrigger !== null) {
          /**
           * **只记由头，不立刻动**（2026-12-14 16:3x）。
           *
           * 原来这三条路各自调一次 `selfAct`：世界敲门、身上压迫、心里空。
           * 同一个 tick 里第一条真的动了，后两条就被 `worldActed` 挡掉——
           * 而她要的是"这一刻想干什么"，不是"先到先得"。
           *
           * 现在把它的由头收进 `wants`，和别的由头一起给她，**一次判断**。
           */
          worldReason = `${worldTrigger.reason}（世界：${worldTrigger.kind}）`
        }
      }

      /**
       * **铺子每天结一次账。**
       *
       * 为什么放在 tick 里：它需要有人定期算，而 tick 是唯一定期跑的东西。
       * `settleDay` 按日期幂等——同一天结多少次都只算一遍。
       *
       * 结出来的东西会自己变成事：连亏三天贴出兑、钱见底关门、累了歇一天。
       * **这些不是剧情，是账算出来的。**
       */
      if (isCompanion) {
        const worldRoot = join(COMPANION_LIFE_ROOT, 'world')
        /**
         * **用补的那只读。**
         *
         * 2026-11-27 01:0x 查出来的：`shops.json` 里其实只有茶楼一家。
         * `seedShopsIfEmpty` 只在"她站在街上时装配提示词"那条路上调用——
         * 也就是说，**她不去看，那十三家就从来不存在**（结算也就无从谈起）。
         * 世界不该系在她看不看上面。
         */
        const shops = await seedShopsIfEmpty(worldRoot).catch(() => ({} as Record<string, never>))
        /**
         * **十四家铺子都得结账，不是只有茶楼。**
         *
         * 2026-11-26 22:04 老板："为啥只有布庄有 owner 在，其他都没人？正常吗？"
         *
         * 查下来：`shops.json` 里十四家，**只有茶楼有 `lastSettled`**——
         * 因为结算这段写死只算 `teahouse`。其余十三家从开天起没结过一次账：
         * 不知道自己赚了多少、不会累、不会贴出兑，也不会关门。
         *
         * 一个不结账的铺子，等于一直停在开店第一天。世界当然"没人"。
         *
         * 先把结算铺开到每一家（先只算"人有没有在"和"累不累"，不动进货那套）。
         */
        const todayNow = localDay(now)
        let shopsAfter = { ...shops } as Record<string, Parameters<typeof settleDay>[0]>
        let changed = false
        /**
         * **十四家一律结真账：先进货，再算今天卖出多少。**
         *
         * 2026-11-27 00:5x —— 干之前 review：原来这里对茶楼以外的十三家
         * 只加 `fatigue`，既不进货也不算进项。它们从不赚钱、只付房租，
         * 于是从开天起就在往破产走。**那不是"生意难做"，是账没算。**
         *
         * 现在的次序就是生活里的次序：
         * 一、他今天进过货没有（惰性：走到这家才结算）——进货要花钱；
         * 二、今天有多少人来买（含她，`cupsToday` 是她买的那几份）；
         * 三、关门结账：收入 − 成本 − 房租。
         */
        for (const id of Object.keys(shopsAfter)) {
          const row = shopsAfter[id]
          if (row === undefined) continue
          const stocked = restockIfStale(row, todayNow)
          let next = stocked.shop
          if (next.lastSettled !== todayNow) {
            const sold = walkInSold(next, todayNow) + (next.cupsToday ?? 0)
            const settled = settleDay(next, todayNow, sold)
            next = settled.shop
            if (settled.event !== undefined) {
              /**
               * **铺子出事不写进那条日志。**
               *
               * `events.jsonl` 记的是"她与这个地方之间的账"（来过、买成、欠过、卖完），
               * 所以 `regardOf` 才能只数 `miss` 就得出她的脸面。
               * "吴掌柜贴出兑"是铺子自己的命，写进 `miss` 会把她冤枉成欠过账。
               * 他的事走 `shops.json` + trace + lure——她要看得见，那条路已经有了。
               */
              console.log(`${config.prefix} shop.settle entity=${entityId} id=${id}`
                + ` profit=${settled.profit.toFixed(2)} event=${settled.event.slice(0, 40)}`)
            }
          }
          if (JSON.stringify(next) !== JSON.stringify(row)) {
            shopsAfter = { ...shopsAfter, [id]: next }
            changed = true
          }
        }
        if (changed) await writeShops(worldRoot, shopsAfter as never).catch(() => undefined)
        /**
         * **茶楼不再单独结一遍。**
         *
         * 原来茶楼在循环里被跳过、后面单独结一次，而且写回用的是 `shops`（旧值）——
         * 那会把其余十三家的结算结果**整批冲掉**。现在十四家同一个循环，
         * 只有"出事"这一支还留在外面（她得能读到门框上那张纸）。
         */
        /**
         * **有人为她自己的事来找她。**
         *
         * 2026-11-27 00:2x —— 基座第六节那个洞：这世界里只有他会说话。
         * 现在：他的账卡住了，而卡住的那件事需要一个"人"——他来找那个恰好认识、
         * 又住在附近的人。要什么从账上算（连亏/货空/累极），不编。
         *
         * 规矩：一天最多一次；只找她认识的；她睡着就不敲（明天还会缺货，跑不掉）。
         */
        const dayNow = localDay(now)
        {
          const mine = await readWorldEvents(COMPANION_LIFE_ROOT, { who: entityId, limit: 200 }).catch(() => [])
          /**
           * 她认识的地方：**去过的，加上在那里做过事的**。不认识的人不会来敲她的门。
           *
           * 2026-11-27 14:5x 查出来的：原来只算"在那儿做过买卖"（世界事件），
           * 于是王语嫣只"认识"金银铺——可她进过茶楼九回、食摊八回。
           * **走进去过就叫认识**，不必非得在那儿买过东西。
           */
          const visits = await (async (): Promise<string[]> => {
            try {
              const raw = JSON.parse(await readFile(
                join(COMPANION_LIFE_ROOT, entityId, 'progress.json'), 'utf8',
              )) as { visits?: Record<string, number> }
              return Object.keys(raw.visits ?? {})
            } catch {
              return []
            }
          })()
          const known = [...new Set([...mine.map(row => row.place), ...visits])]
            .filter(id => id !== '' && id !== 'room' && id !== 'street' && id !== 'corridor' && id !== 'lobby')
          const todayTrace = await readTrace(COMPANION_LIFE_ROOT, entityId, 24, now).catch(() => [])
          const cameAlready = todayTrace.some(row => row.kind === 'world'
            && localDay(row.at) === dayNow && row.summary.startsWith('有人来找'))
          const asleepNow = lifeAfter?.sleep?.asleep === true
          if (!cameAlready && !asleepNow && known.length > 0) {
            /**
             * **他要的是字，而她真会写字——这样他才该来找她。**
             *
             * 她手上那门手艺写在角色包的 `hand` 里（王语嫣：字；李师师：嗓子；阿箬：药）。
             * 没有这一栏的人不是没有用，是这个世界暂时没人求她这一样——那也是实情。
             */
            const herPack = await packFor(entityId).catch(() => undefined)
            const picked = callerOf(shopsAfter as never, known, dayNow, herPack?.role.hand)
            if (picked !== undefined) {
              const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
              const atHome = presenceOf(all as never, entityId, now).place === 'room'
              const text = knockingText(picked.shop.keeper, picked.need, atHome)
              await writeFile(join(COMPANION_LIFE_ROOT, entityId, 'lure.json'), JSON.stringify({
                at: now, consumed: false, kind: 'visitor', text, stage: 0,
              }, null, 2), 'utf8').catch(() => undefined)
              await appendWorldEvent(COMPANION_LIFE_ROOT, {
                at: now, place: 'room', who: picked.shop.keeper,
                what: `来找你：${picked.need.ask.slice(0, 40)}`, kind: 'visit',
              }).catch(() => undefined)
              await appendTrace(COMPANION_LIFE_ROOT, entityId, {
                at: now, kind: 'world',
                summary: `有人来找：${picked.shop.keeper}（${picked.need.id}）`,
                payload: { shop: picked.shop.id, need: picked.need.id, atHome },
              }).catch(() => undefined)
              console.log(`${config.prefix} call entity=${entityId} who=${picked.shop.keeper}`
                + ` need=${picked.need.id} atHome=${String(atHome)}`)
            }
          }
        }
        const teaAfter = shopsAfter['teahouse']
        if (teaAfter !== undefined && teaAfter.status !== (shops['teahouse']?.status ?? 'open')) {
          const event = teaAfter.status === 'closed'
            ? `${teaAfter.keeper}把门板上了。铺子关了。`
            : `${teaAfter.keeper}在门框上贴了一张纸：出兑。`
          /**
           * 铺子出事，是**世界事件**：她要是在街上，就该看得见门框上那张纸。
           * 写进她的 settle 队列（跟 lure 同一条路），她下次抬头就能读到。
           */
          /** 门口有人时，门框上的纸也先别盖他——同一个道理。 */
          const pendingVisitor = await (async (): Promise<boolean> => {
            try {
              const raw = JSON.parse(await readFile(join(COMPANION_LIFE_ROOT, entityId, 'lure.json'), 'utf8')) as {
                consumed?: boolean, kind?: string
              }
              return raw.consumed === false && raw.kind === 'visitor'
            } catch {
              return false
            }
          })()
          if (!pendingVisitor) {
            await writeFile(join(COMPANION_LIFE_ROOT, entityId, 'lure.json'), JSON.stringify({
              at: now, consumed: false, kind: 'brick', text: event, stage: 0,
            }, null, 2), 'utf8').catch(() => undefined)
          }
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'world', summary: event, payload: { shop: 'teahouse', status: teaAfter.status },
          }).catch(() => undefined)
          console.log(`${config.prefix} shop.settle entity=${entityId} status=${teaAfter.status}`)
        }
      }

      /**
       * **不难受，也可能想做点什么。**
       *
       * 2026-11-27 16:3x 拿新基座（§2.2.3.2 b 领会=筹划）审出来：
       * 这里只认 `pressure.load >= 0.5`——**只有难受才动**。
       *
       * 可筹划不是"被推到一定程度才动"。她自己写下了想做的事：
       *   「想给自己弄一碗热的东西吃，不再拿凉茶对付——明天出门就买，不问谁、不等谁」
       * 这句话不该等 hunger 涨到 1.0 才有机会被想起来。
       *
       * 现在两条路都能起头：
       *   一、压力到了（原样保留）；
       *   二、**她有还没办成的事**——那就给她一拍，让她自己去办。
       * 额度闸（一天六次、两次隔二十分钟）还在，所以她不会乱动。
       */
      const liveAims = (lifeAfter.aims ?? []).filter(row => (row.doneAt ?? 0) === 0)
      /**
       * **她自己起头（绕开 agent 的那条路）。**
       *
       * 骰子在 `selfWill` 里面；这一拍若没掷中、或没可做的事，它自己返回 false。
       */
      /**
       * **给她留闲。**
       *
       * 2026-11-28 17:03 老板："你是不是把他们有限的时间都让这些活动给占满了？
       * 没有空闲就不会思考。"
       *
       * 查妲己的账：13 点一个钟头里 **52 次动手、134 条 trace**。
       * 那不是在过日子，那是在被排程。她自己说的最准：
       *   "好奇。就是这会儿手腾不开，等我把这桶水倒了再想。"
       * ——**手永远腾不开，那个"再想"就永远不会来。**
       *
       * 病根：这一拍有**两个**自发入口，都只看"想不想动"，不看"这个钟头已经动过几回"：
       *   一、`selfWill` 掷骰 0.55，一拍一次，一个钟头六拍就是三件多；
       *   二、压力 ≥0.5 或有 `aims` 就直接动。
       * 两条路加起来，她醒着的每个钟头都在做事。
       *
       * 现在：**一个钟头最多两件她自己起头的事**（吃、喝、急救那些身体的事不算，
       * 那是身体在推她，不是她起头）。超了就闲着——闲着不是浪费，是她想事的时候。
       */
      const selfMade = (await readTrace(COMPANION_LIFE_ROOT, entityId, 60, now).catch(() => []))
        .filter(row => row.kind === 'self_act' && now - row.at <= 60 * 60_000).length
      const hasSpare = selfMade < 2
      if (!hasSpare) {
        console.log(`${config.prefix} companion.spare entity=${entityId} selfActs=${selfMade} → 这一拍闲着`)
      }
      if (isCompanion && !worldActed && lifeAfter.cooldownUntil <= now && hasSpare) {
        /**
         * **骰子从 0.55 降到 0.3。**
         *
         * 0.55 的意思是"一个钟头六拍里差不多有三拍会动"。
         * 真人不会那样：坐在那儿一下午，可能就起身一两回。
         */
        const did = await selfWill(entityId, 0.3).catch(() => false)
        if (did) console.log(`${config.prefix} companion.will-done entity=${entityId}`)
      }

      /**
       * **这一拍想不想动 —— 三个由头一起摆给她，由她自己权衡。**
       *
       * 2026-12-14 15:4x 修：原来只有"身上压迫"和"自己认下的事"两个由头，
       * 而"心里空、想找个人说句话"另开了一条路（`speakOutOfDesire`）。
       * 两条路抢同一个会话，日志里全是
       * `self-act-failed ... is already owned by an active write handle`——
       * **她一次都没出去成。**
       *
       * 现在合成一次：三个由头拼成一句话，她自己决定去哪、干什么、说不说。
       * 平台不排优先级——"饿"和"想有人陪"哪个更急，是她的判断。
       */
      const reachNow = (['curiosity', 'belonging', 'recognition'] as const)
        .map(key => ({ key, value: lifeAfter.desires[key] ?? 0, threshold: DESIRES[key].threshold }))
        .filter(row => row.value >= row.threshold)
        .sort((left, right) => (right.value - right.threshold) - (left.value - left.threshold))[0]
      const wantsToAct = isCompanion && hasSpare
        && (pressureNow.load >= 0.5 || liveAims.length > 0 || reachNow !== undefined)
      if ((wantsToAct || worldReason !== '') && lifeAfter.cooldownUntil <= now) {
        const wants: string[] = []
        if (worldReason !== '') wants.push(worldReason)
        if (pressureNow.load >= 0.5) {
          wants.push(pressureNow.dominant === null
            ? '身上有事没办（压迫很高）'
            : `身上有压迫：${pressureNow.dominant.line}`)
        }
        if (reachNow !== undefined) {
          const felt = reachNow.key === 'belonging'
            ? '心里空，想找个人说句话'
            : reachNow.key === 'recognition'
              ? '想被人正正经经看一眼、听一句'
              : '心里有点痒，想知道点别处的事'
          wants.push(`${felt}（${reachNow.key} ${reachNow.value.toFixed(2)}）`)
        }
        if (liveAims.length > 0) {
          wants.push(`还想做成那件自己认下的事：${(liveAims[liveAims.length - 1]?.text ?? '').slice(0, 40)}`)
        }
        if (wants.length > 0) {
          worldActed = await selfAct(entityId, wants.join('；'), 'self', worldReason !== '')
            .catch(() => false)
          if (worldActed) console.log(`${config.prefix} self-act.picked entity=${entityId} wants=${wants.length}`)
        }
      }

      /**
       * 1) 沉默追问：她说完话你没回，到了一定程度她会问一句。
       * 这是“人”和“接口”的分水岭——人说话会等回音，接口不会。
       */
      const probeOverride = Number(process.env.DSH_COMPANION_PROBE_MS ?? '') || undefined
      /**
       * 情绪有后果：心里堵/憋火的时候，她不追问。
       * 不是规矩说"不许追"，是她这会儿不想先开口——这才是情绪的作用。
       */
      const tooLowToProbe = lifeAfter.emotion.now.pleasure < -0.3
      const probe = !isCompanion
        ? { probe: false, reason: '他这会儿不该追问' }
        : tooLowToProbe
          ? { probe: false, reason: `心里不痛快（愉悦 ${lifeAfter.emotion.now.pleasure.toFixed(2)}），不想先开口` }
          : probeVerdict(lifeAfter, now, probeOverride)
      if (probe.probe) {
        await writeLife(COMPANION_LIFE_ROOT, { ...lifeAfter, probed: true, awaitingSince: 0 })
        await speakProactively(entityId, probe.reason)
      } else if (probe.reason !== '她没在等谁') {
        /**
         * 决定"不追"也要留痕。不留痕，事后就分不清"她不想开口"和"她没被叫醒"——
         * 这正是陪伴功能最容易被糊弄过去的地方。
         * 但同一条理由每 5 秒刷一次会把日志刷成噪音，所以同一个人 10 分钟内只记一次。
         */
        const last = noProbeLogged.get(entityId) ?? 0
        if (now - last > 10 * 60 * 1000) {
          noProbeLogged.set(entityId, now)
          console.log(`${config.prefix} companion.no-probe entity=${entityId} why=${probe.reason}`)
        }
      }
      /**
       * 反思：**不是每轮都想，是攒够了才想一次**。
       *
       * 触发条件（都可数）：距上次反思 ≥ 6 小时，且这期间攒下 ≥ 3 件有分量的事。
       * 人不会天天想通事；但攒几天总会翻一遍——这就是"经历变成判断"的那一刻。
       */
      if (isCompanion) {
        const recent = await readTrace(COMPANION_LIFE_ROOT, entityId, 48, now)
        const marks = recent.filter(row => row.kind === 'journal' && row.summary.startsWith('反思'))
        const lastReflect = marks.length === 0 ? 0 : marks[marks.length - 1]!.at
        const weightyCount = recent.filter(row => ['feel', 'self_act', 'act_done', 'stage_up', 'stage_down'].includes(row.kind)
          && row.at > lastReflect).length
        /** 验收时可用环境变量压短（`DSH_REFLECT_GAP_MS` / `DSH_REFLECT_MIN`），产品默认 6 小时 / 3 件。 */
        /**
         * 默认一小时一次（原来是六小时）。
         *
         * 踩过：她上午被冒犯、去了茶馆、写了日记，攒了一堆，却要等到下午才回头看——
         * 等她想的时候，当时那点滋味已经凉了。**有分量的事攒够三件就该回头看一眼**，
         * 但一小时一次是下限：太勤，她会变成一天到晚自我检讨的人。
         */
        /**
         * **三观要早点长出来。**
         *
         * 2026-11-27 23:35 老板："是的，可以。"（指把反思跑勤一点）
         *
         * 原来是一小时一次、攒够三件。可 `core`／`never`／`voice` 都删了之后，
         * 她们身上一格三观都没有——**越早让她自己写出那三句，她越早像个活人。**
         *
         * 现在：半小时一次，攒两件就跑；**从没反思过的，攒到一件就先跑一次**
         * （第一次最要紧——那是她第一次回头看自己从哪儿来）。
         */
        const gap = Number(process.env.DSH_REFLECT_GAP_MS ?? '') || 30 * 60_000
        const minCount = Number(process.env.DSH_REFLECT_MIN ?? '') || 2
        const neverReflected = lastReflect === 0
        if ((neverReflected && weightyCount >= 1) || (now - lastReflect >= gap && weightyCount >= minCount)) {
          await reflectNow(entityId, neverReflected
            ? `第一回回头看（手里有 ${weightyCount} 件）`
            : `攒了 ${weightyCount} 件有分量的事`)
        }
      }

      /**
       * **一天收一次账。**
       *
       * 老板 2026-12-13："这个人物小传是要自动生长的……然后定期统一的从小传生成三观。"
       *
       * 放在反思后面：先让她回头看（那是她自己的总结），
       * 再挑哪几件真正进了"一生"——**两件事不是一回事**，反思可以一天几次，账本一天一页。
       *
       * 不 `await`：里面要调两次模型。她过日子不该等这个，
       * 更不该因为"这一轮模型慢"就把后面所有人的动作都堵住。
       * 重入用集合挡：同一个人同一时刻只收一次账。
       */
      if (!lifebookRunning.has(entityId)) {
        lifebookRunning.add(entityId)
        void settleLifebook(entityId, now)
          .catch(() => undefined)
          .finally(() => lifebookRunning.delete(entityId))
      }

      /**
       * **到点了该回去**。
       *
       * 先给她自己一次机会（她会走回来、会写一句见闻）；她要是没回来，
       * 平台在半小时后机械地把位置清回屋里——**不让"忘了回来"变成永久状态**，
       * 也不替她"记得"她看见了什么。
       */
      const presenceNow = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({} as Record<string, ReturnType<typeof presenceOf>>))
      const here = presenceOf(presenceNow, entityId, now)
      /**
       * **屋里刚动了一下——这是她的"砖亮了"。**
       *
       * 2026-11-27 17:21 老板："欧阳克主动找别人攀谈是如何发生的？"
       * 答案是：世界敲了他一下（砖亮了 / 很久没人出声），他动了。
       *
       * 而屋里其实天天在"动一下"：粥从热到凉、灯油烧尽、缸里剩最后一瓢。
       * 这些从来没人当成敲门——它们只在她开口时被读成"屋里有什么"。
       * 现在：**变的那一刻敲她一下**，跟她当面说话那样。
       *
       * 注意分寸：只敲"变化"，不敲"状态"。一直缺着是处境，不叫"动了一下"。
       */
      if (isCompanion && isHome(presenceNow, entityId, now)) {
        const seenFile = join(COMPANION_LIFE_ROOT, entityId, 'world-seen.json')
        const seenRaw = await readFile(seenFile, 'utf8').then(raw => JSON.parse(raw) as Record<string, unknown>).catch(() => ({} as Record<string, unknown>))
        const prevHome = seenRaw['home'] as Parameters<typeof homeChangesOf>[0] | undefined
        const homeTick = await readHome(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
        if (homeTick !== undefined) {
          const changes: string[] = prevHome === undefined ? [] : homeChangesOf(prevHome, homeTick, now)
          await writeFile(seenFile, JSON.stringify({ ...seenRaw, home: homeTick }, null, 2), 'utf8').catch(() => undefined)
          if (changes.length > 0 && !worldActed) {
            await appendTrace(COMPANION_LIFE_ROOT, entityId, {
              at: now, kind: 'world', summary: `屋里：${changes.join('；')}`, payload: { changes },
            }).catch(() => undefined)
            console.log(`${config.prefix} companion.home-knock entity=${entityId} what=${(changes[0] ?? "").slice(0, 30)}`)
            /** 写进 lure：她开口时读得到"屋里刚出了点事"。 */
            await writeFile(join(COMPANION_LIFE_ROOT, entityId, 'lure.json'), JSON.stringify({
              at: now, consumed: false, kind: 'brick', text: `屋里刚刚：${changes.join('；')}`, stage: 0,
            }, null, 2), 'utf8').catch(() => undefined)
          }
        }
      }

      const placesNow = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
      const placeHere = findPlace(placesNow, here.place)
      /**
       * **欠着的那半句话，到点补上。**
       *
       * 她在外面只应了一声，话没说完；`place.glance` 的钟点一到，人自然会抬头看一眼。
       * 补出来的话**不插进会话**，交给面板——会话是两个人按时间说的话，
       * 平台替她插一句就是冒充时序。
       */
      const owedRows = await readOwed(COMPANION_LIFE_ROOT, entityId).catch(() => [])
      for (const owed of owedRows) {
        if (!dueToAnswer(owed, placeHere?.glance ?? 0, now)) continue
        /**
         * 把两句原话摆给她：**他说的最后一句、她自己最后一句**。
         * 不这么做，她就得凭印象接——而印象接出来的往往是另一件事。
         */
        const recentTalk = await readTrace(COMPANION_LIFE_ROOT, entityId, 3, now).catch(() => [])
        const lastHeard = [...recentTalk].reverse().find(row => row.kind === 'heard')
        const lastSpoke = [...recentTalk].reverse().find(row => row.kind === 'speak')
        const madeUp = await selfAct(entityId, `从${placeHere?.name ?? '外面'}抬头补一句`, 'owner', true, {
          message: '（你人在外面，刚才只应了一声，话没说完。'
            + (lastHeard === undefined ? '' : `他刚才说的是：「${lastHeard.summary.slice(0, 60)}」。`)
            + (lastSpoke === undefined ? '' : `你上一句回的是：「${lastSpoke.summary.slice(0, 60)}」。`)
            + '这会儿抬头看了一眼，把那半句补上——接着这个说，两三句，别从头解释。不想说就回 [不说]。'
            /**
             * **补出去的话会出现在他面板上**，所以得先说清这句是给谁的。
             * 原先没说，于是她把"抬头看见卖字画的还在"当成了补话推过去。
             */
            + '只写你对他说出口的那句话，不要写动作、不要写旁白，三十字以内。'
            + '末行单独标一行 <!--to:him-->；要是这句其实是你自己心里的话，标 <!--to:self-->。）',
          toProactive: true,
          address: addressInSpeech(lastSpoke?.summary ?? ''),
        }).catch(() => false)
        if (madeUp) {
          await clearOwed(COMPANION_LIFE_ROOT, entityId, owed.who).catch(() => undefined)
          console.log(`${config.prefix} companion.owed-cleared entity=${entityId} who=${owed.who}`)
        }
      }
      if (here.place !== HOME_PLACE && here.until > 0 && now >= here.until) {
        const placeName = placeHere?.name ?? here.place
        const dueKey = `回去：${here.place}`
        const recentTick = await readTrace(COMPANION_LIFE_ROOT, entityId, 3, now).catch(() => [])
        const reminded = recentTick.some(row => row.kind === 'probe' && row.summary.includes(dueKey))
        if (!reminded) {
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'probe', summary: `${dueKey}（到点了）`, payload: { place: here.place, until: here.until },
          }).catch(() => undefined)
          /**
           * **把今天看见的摆到她面前，留不留她自己定。**
           *
           * 这是"在外面"和"带回东西"之间最后那一环：只把素材递到她手上，
           * 不替她判断哪条值得记。留了就进日记，不留就是空手回来——
           * 两种都是事实，平台事后都记一笔。
           */
          /**
           * **不再把"今天在这儿看见的"盘点给她。**
           *
           * 2026-11-25 17:55 老板那句点醒了这一处：
           * 「一旦人进入西部世界，你必然只是看到一个局部。」
           *
           * 她在这儿坐了两个钟头，看见什么、记住什么，是她的事。
           * 平台原先在这里递给她一份**完整清单**——那是把体验压缩成摘要，
           * 等于告诉她"这是你该记住的"。删掉。她要么记得，要么空手回去。
           */
          const journalBefore = await readJournal(COMPANION_LIFE_ROOT, entityId, localDay(now)).catch(() => '')
          await selfAct(
            entityId,
            `你在${placeName}待到时候了，该回去了`,
            'self',
            true,
            {
              message: `（你在${placeName}待到时候了。\n`
                + '该回去了。走之前，要是有哪一件你想留着，用 write_journal 写一行到日记里；不想留就空手回去。\n'
                + '（没有人会告诉你刚才发生了什么。记得什么就是什么。）'
                + '写完调 come_back。）',
            },
          )
          /** 事后对一对日记：留了没有，这是她自己做的判断，平台只记账。 */
          const journalAfter = await readJournal(COMPANION_LIFE_ROOT, entityId, localDay(now)).catch(() => '')
          const brought = journalAfter.length > journalBefore.length
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: Date.now(),
            kind: 'journal',
            summary: brought
              ? `从${placeName}回来，留下了一行`
              : `从${placeName}空手回来（没留什么）`,
            payload: { place: here.place, brought },
          }).catch(() => undefined)
          /**
           * 她说要走了却没调 `come_back`：位置不能一直挂着。
           *
           * 人显然已经回来了（日记都写了），只是没按流程交出那只手。
           * 平台把位置收回来，但**留痕说明"这一步是她漏的，不是平台替她走的"**——
           * 以后要收紧哪一头（提示词还是工具），看这条痕。
           */
          const afterPresence = await readPresence(COMPANION_LIFE_ROOT)
            .catch(() => ({} as Record<string, ReturnType<typeof presenceOf>>))
          if (afterPresence[entityId]?.place === here.place) {
            await writePresence(COMPANION_LIFE_ROOT, withPresence(afterPresence, entityId, {
              place: HOME_PLACE, since: Date.now(), why: '', until: 0, from: here.place,
            })).catch(() => undefined)
            await appendTrace(COMPANION_LIFE_ROOT, entityId, {
              at: Date.now(), kind: 'act_done',
              summary: `从${placeName}回来（没调 come_back，位置由平台收回）`,
              payload: { place: here.place, forgot: true },
            }).catch(() => undefined)
            console.log(`${config.prefix} companion.return-silent entity=${entityId} place=${here.place}`)
          }
          console.log(`${config.prefix} companion.return-due entity=${entityId} place=${here.place} brought=${brought}`)
        } else if (now > here.until + PRESENCE_GRACE_MS) {
          /**
           * 兜底：到点十分钟还没回来，位置清回屋里，并留痕"她自己没走回来"。
           * 十分钟够写一行日记再走回来了；再拖下去，那个"在外面"就成假的。
           * 这条痕有意义——它说明"出门"没有真的约束住她，以后该收紧哪一头看得见。
           */
          await writePresence(COMPANION_LIFE_ROOT, withPresence(presenceNow, entityId, {
            place: HOME_PLACE, since: now, why: '', until: 0, from: here.place,
          })).catch(() => undefined)
          await appendTrace(COMPANION_LIFE_ROOT, entityId, {
            at: now, kind: 'ignored', summary: `自己没走回来（${placeName}），位置已收回`, payload: { place: here.place },
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.return-forced entity=${entityId} place=${here.place}`)
        }
      }
      /**
       * **人在外面，不主动找老板**。
       *
       * 这不是规矩，是她有正事——一个在藏书楼看书的人不会一边翻书一边给人发消息。
       * 这一条是"人的不在场"最硬的部分：不在场必须**让主动行为停掉**，
       * 否则"她有生活"只是台词。
       */
      if (!isHome(presenceNow, entityId, now)) {
        console.log(`${config.prefix} companion.away entity=${entityId} place=${here.place} 不主动说话`)
        /**
         * **不在屋，不等于什么都不做。**
         *
         * 2026-11-27 12:5x 查出来的：这里一 `return`，整拍就断在门口——
         * 她 act 了"去食摊"（40 分钟），这 40 分钟里**一拍都不跑**，
         * 到了摊子前只能站着，什么也不能做；等她回去，人已经走了。
         *
         * 这就是妲己"我只在食摊上坐着看人"的机制原因：不是她不想买饼，
         * 是**平台在她落地之后把心跳掐了**。
         *
         * 现在分开：外面的**主动说话**照样停（她在外头有正事，没功夫给人发消息）；
         * 但**自主动作**要留着——买饼、搭话、逛，都是在外面做的。
         */
        const lifeAway = await readLife(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined)
        if (lifeAway !== undefined && isCompanion) {
          const bodyAway = await readBody(COMPANION_LIFE_ROOT, entityId, now)
          const pressureAway = pressuresOf(lifeAway, bodyAway, now, { clash: false })
          if (pressureAway.load >= 0.5) {
            const top = pressureAway.dominant === null ? '有事想做' : pressureAway.dominant.line
            await selfAct(entityId, `${top}（在外面，压迫 ${pressureAway.load.toFixed(2)}）`)
          }
        }
        return
      }

      const state = await companions.of(entityId)
      const facts = {
        sinceLastUserMs: state.lastUserAt === null ? null : now - state.lastUserAt,
        spokeToday: state.spokeToday,
        lastAttemptIgnored: state.lastAttemptAt !== null && !state.answered,
        hour: new Date(now).getHours(),
      }
      const tickMs = Number(process.env.DSH_COMPANION_TICK_MS ?? '') || DEFAULT_RHYTHM.tickMs
      const quietAfterMs = Number(process.env.DSH_COMPANION_QUIET_MS ?? '') || DEFAULT_RHYTHM.quietAfterMs
      /**
       * 深夜不打扰是默认规矩；测试时要能关掉（否则凌晨跑什么都没法验）。
       * 关掉的开关只给开发用，不进产品默认。
       */
      const quietHours: readonly [number, number] = process.env.DSH_COMPANION_IGNORE_HOURS === '1'
        ? [0, 0]
        : DEFAULT_RHYTHM.quietHours
      const verdict = beat(facts, { ...DEFAULT_RHYTHM, tickMs, quietAfterMs, quietHours })
      if (verdict === 'quiet') {
        console.log(`${config.prefix} companion.quiet entity=${entityId} since=${facts.sinceLastUserMs === null ? 'never' : Math.round(facts.sinceLastUserMs / 60000) + 'm'} spoke=${facts.spokeToday} ignored=${String(facts.lastAttemptIgnored)} hour=${facts.hour}`)
        return
      }
      // 已经挂着"想说"就别重复记：心跳每几秒一跳，重复记会把日志刷成噪音
      if (state.pendingSpeak) return
      await companions.markPending(entityId)
      console.log(`${config.prefix} companion.wants-to-speak entity=${entityId} since=${Math.round((facts.sinceLastUserMs ?? 0) / 60000)}m hour=${facts.hour}`)
    } catch (error) {
      console.error(`${config.prefix} companion.tick-failed entity=${entityId}: ${String(error)}`)
    } finally {
      ticking.delete(entityId)
    }
  }

  /**
   * **她睡得正沉，被叫了一声，只在梦里应了半句。**
   *
   * 2026-11-26 23:28 老板："一点都没有叫不醒或者说梦话这种真实感。"
   *
   * 梦话不是"她压低声说话"，是**她根本没对上现实**：
   * 接的是梦里那个人、那件事，句子不成句，说得含糊。
   * 所以给它的材料只有两样：她今天自己的心事，和"有人叫了一声"。
   * **不给对话史、不给世界、不给他的原话**——她没听见，就不该知道。
   *
   * @param entityId - 她是谁。
   * @param sleptMinutes - 睡了多久（说给她听，也决定睡得沉不沉）。
   * @param now - 现在。
   * @returns 那半句；编不出来就空串（沉默才是对的）。
   */
  async function mumbleOf(entityId: string, sleptMinutes: number, now: number): Promise<string> {
    const day = localDay(now)
    const journal = await readJournal(COMPANION_LIFE_ROOT, entityId, day).catch(() => '')
    const rows = await readTrace(COMPANION_LIFE_ROOT, entityId, 8, now).catch(() => [])
    const thinking = rows
      .filter(row => row.kind === 'journal')
      .slice(0, 3)
      .map(row => row.summary.trim())
    const material = [
      ...journal.split('\n').map(line => line.replace(/^\[[^\]]*\]\s*/, '').trim()).filter(line => line !== '').slice(-3),
      ...thinking,
    ]
    if (material.length === 0) return ''
    const pack = await packFor(entityId).catch(() => undefined)
    const base = pack === undefined ? '' : packPersona(pack, { turns: 1, grown: await grownOf(pack.role.name) })
    const system = [
      base,
      '',
      `你在睡着，睡着 ${sleptMinutes} 分钟，睡得正沉。`,
      '睡前心里挂着的是这些（只能从这里取，不许编新的人和事）：',
      ...material.map(row => `- ${row}`),
      '',
      '有人在门外叫了一声。你听见的只是动静，听不出是谁——人在梦里不认声音。',
      /**
       * **梦话要像梦，不是像回答。**
       *
       * 2026-11-27 23:38 老板："她说头发不是她的那句好像是睡着了梦话……
       * 你这个梦境是不是太潦草了。"
       *
       * 毛病在于：梦话容易写成"回答门外那个人"。真睡着的人不回答——
       * 他是在**跟梦里的场面说话**，而且前后接不上、东西忽然换了、话没说完就断。
       */
      '你说梦话。规矩：',
      '一、**不回答门外那个人**——你不知道有人来了；不要"嗯""谁""你来了"。',
      '二、梦里的东西要**具体**（一样东西、一个人的手、一扇门、一碗凉的），但**前后接不上**——梦里本来就这样。',
      '三、半句。可以没说完，可以忽然跳到另一样东西上。不要标点齐全，不要解释。',
      '四、只写这半句。',
    ].join('\n')
    let text = ''
    try {
      for await (const chunk of ctx.llm.stream({
        provider: currentModel().provider,
        model: currentModel().model,
        messages: [
          { role: 'system', content: [{ type: 'text', text: system }] },
          { role: 'user', content: [{ type: 'text', text: '（睡梦中）' }] },
        ],
      } as never)) {
        const typed = chunk as { type?: string, text?: string }
        if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
      }
    } catch {
      return ''
    }
    /** 梦话别成段：超过一句就砍到第一个句号。 */
    const said = text.trim().replace(/<!--[\s\S]*?-->/g, '').trim()
    if (said === '') return ''
    const firstStop = said.search(/[。！？\n]/)
    return firstStop > 0 ? said.slice(0, firstStop + 1) : said.slice(0, 40)
  }

  /**
   * 给一个陪伴型装上心跳（幂等）。
   * @param entityId - 实体 id。
   */
  /**
   * **已经废掉的工具名——她手上要是还写着它，那只手就是空的。**
   *
   * 2026-11-27 12:54 查出来的大 bug：七个人的 `experts.json` 里
   * 写的还是 `self_care`，而工具早改名成 `act` 了。
   * `self_care` 注册不到，她就调一次报一次 `UNKNOWN_TOOL`
   * （日志里有，我还当面看见她把报错说成"这只手不在这上头"）。
   *
   * 后果：做饭、喝水、洗澡、照镜子、买饼、买米、抄书、交稿——**全都做不了**。
   * 七个人这几天只会"说话、写日记、看四周、出门、回来"，
   * 所有"我应该去做"最后都成了台词。
   *
   * 名字改了、配置没改，平台一声不响——这才是最贵的那种错。
   * 所以这里留一道闸：启动时把她手上的名字对一遍，对不上就喊出来。
   */
  const RETIRED_TOOLS = new Map<string, string>([['self_care', 'act'], ['trade', 'act']])
  const auditHands = (name: string, tools: readonly string[]): string[] => {
    const bad: string[] = []
    for (const tool of tools) {
      const replacement = RETIRED_TOOLS.get(tool)
      if (replacement === undefined) continue
      bad.push(`${tool}→${replacement}`)
      console.error(`${config.prefix} tools.retired entity=${name} tool=${tool}`
        + ` 已经改名叫 ${replacement}——她这只手现在是空的`)
    }
    return bad
  }

  /**
   * **她自己起头——不走 agent，走"她挑一件，我动手"。**
   *
   * 2026-11-27 17:35 老板把旧项目翻出来给我看，我才看清错在哪：
   *
   * 它那边是 `Heart` 常驻线程 → 进程内事件 → 状态机给**有限合法动作** →
   * `_execute_action` 直接执行。
   * 我这边是 `agent.followup("你想干点什么就去干")` ——
   * **在应答器上找自启动**，试了八种投递都不响。
   *
   * 而且它给的是"这个局面下能做的几件事"，我给的是"自由"。
   * 自由不是处境；几张具体的、她此刻真做得出的，才是。
   *
   * 所以这一条路绕开 agent：
   *   一、摆出她此刻真做得出的事（屋里三分钟能办完的那几件）；
   *   二、按她的主动偏置**掷骰**——想不想动是她性格里的事，不是阈值到了必动；
   *   三、直接问 LLM 挑哪一件（`ctx.llm.stream`，跟 `mumbleOf`／`dreamOf` 同一条路，
   *       那条路一直是通的）；
   *   四、她挑了什么，就替她执行什么——**动的是她，平台只是手。**
   */
  const selfWill = async (entityId: string, bias = 0.55): Promise<boolean> => {
    const now = Date.now()
    const [lifeNow, homeNow] = await Promise.all([
      readLife(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined),
      readHome(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined),
    ])
    if (lifeNow === undefined || homeNow === undefined) return false
    if (lifeNow.sleep.asleep) return false
    const atHome = isHome(
      await readPresence(COMPANION_LIFE_ROOT).catch(() => ({})), entityId, now,
    )
    if (!atHome) return false

    const choices = willChoicesOf({
      rice: homeNow.rice, water: homeNow.water, firewood: homeNow.firewood,
      ...(homeNow.cookedWhat === undefined ? {} : { cookedWhat: homeNow.cookedWhat }),
      ...(homeNow.cookedUntil === undefined ? {} : { cookedUntil: homeNow.cookedUntil }),
      windowPaper: homeNow.windowPaper,
      hunger: lifeNow.desires.hunger, thirst: lifeNow.desires.thirst,
      /** **想有人说话的时候，得有一条"出去"的路**（见 `willChoicesOf` 第五项）。 */
      belonging: lifeNow.desires.belonging,
      coins: (await readPurse(COMPANION_LIFE_ROOT, entityId, now).catch(() => undefined))?.coins ?? 0,
      aims: lifeNow.aims, now,
    })
    if (choices.length === 0) return false
    /** 掷骰：有口子，不一定动。旧项目那边是 `random() < initiative_bias`。 */
    if (!willRoll(bias)) return false

    const list = choices.map((row: { say: string, why: string }, index: number) => `${index + 1}. ${row.say}——${row.why}`).join('\n')
    const pack = await packFor(entityId).catch(() => undefined)
    const base = pack === undefined ? '' : packPersona(pack, { turns: 1, grown: await grownOf(pack.role.name) })
    let text = ''
    try {
      for await (const chunk of ctx.llm.stream({
        provider: currentModel().provider,
        model: currentModel().model,
        messages: [
          {
            role: 'system',
            content: [{
              type: 'text',
              text: [
                base,
                '',
                '你一个人在屋里，手上有空。眼下这几件是你真做得出的：',
                list,
                '',
                '挑一件现在要做的，只回它的编号（一个数字）。',
                '一件都不想动，就回 0。别解释，别说话。',
              ].join('\n'),
            }],
          },
          { role: 'user', content: [{ type: 'text', text: '（你抬眼看了看屋里）' }] },
        ],
      } as never)) {
        const typed = chunk as { type?: string, text?: string }
        if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
      }
    } catch {
      return false
    }
    const picked = Number((/(\d+)/.exec(text) ?? [])[1] ?? 0)
    if (!Number.isFinite(picked) || picked < 1 || picked > choices.length) {
      console.log(`${config.prefix} companion.will-none entity=${entityId} said=${text.trim().slice(0, 20)}`)
      return false
    }
    const choice = choices[picked - 1]!
    return performSelfAct(entityId, choice.id)
  }

  /**
   * **她挑了，就替她动手——动的是她，平台只是手。**
   *
   * 不走 `act` 工具（那条路要 agent），直接调 `doAction` + 落盘。
   * 屋子那四样交给 `applyActToHome`（唯一主人），钱从钱包里真扣，身体真变。
   */
  /**
   * **她这句话里，有没有一件"她要去做"的事。**
   *
   * 按基座判（§2.2.3 c 两可 / §12.2 症状先查表）：
   *
   * 词表认得出的是**确定的**——她说"打水"，那就是打水，不用再问谁。
   * 词表认不出的是**两可**：话听着像，但不敢算真懂。
   * 两可不能放着（放着就是"我记着了却不记"），所以再问一次。
   *
   * 一条硬规矩：**只许确认，不许推断。**
   * 她说"我去打水" → 记；她说"心里空得很" → 什么都不记。
   * 判不出就是空——宁可漏，也不替她编一件事（§2.2.3 b：替她筹划就是取消她被抛的处境）。
   *
   * @param text - 她刚说的那句。
   * @returns 动作 id；没有就是 `undefined`。
   */
  const judgeIntent = async (text: string): Promise<string | undefined> => {
    const said = text.trim().slice(0, 400)
    if (said === '') return undefined
    const system = [
      '你只做一件事：从一句话里找出"说话的人明确说了自己要去做的、动作表里有的那件事"。',
      '规矩：',
      '一、只认**她自己说自己要去做**的。',
      '   - "明早去称""回头去打""这两天就去""待会儿去"——**算**（只是往后挪了挪时间，事是要做的）。',
      '   - "要是……就……""如果……"——**算**（按条件办，不要当成军令）。',
      '   - "想""希望""可惜""要是能"——**不算**（那是愿望）。',
      '   - 抱怨、回忆、描述别人，不算。',
      '二、**她可能换个说法**：说"称点米"就是买米，说"打一趟"就是打水，',
      '   说"添点炭"就是买炭，说"拎桶水上来"就是打水。',
      '   按意思对上表里那一件——**这是认她的话，不是替她想**。',
      '三、一句话里可能没有。没有就输出 NONE。',
      '四、**不许推断**：她没说要做的，哪怕你觉得她该做，也不许算。',
      '五、只输出一个 id，或者 NONE。不要解释，不要加标点。',
      '',
      /**
       * **清单必须带 id。**
       *
       * 2026-11-27 21:1x 真机踩的：这里原来写的是 `actionCatalogue()`——
       * 那是给人看的**名字清单**（"打水、买米、添炭"），**一个 id 都没有**。
       * 于是判定只能说"买米"，而我按 id 解析，一律读成 NONE。
       * 连着两次"她说得明明白白，平台一个字都没记住"——**不是她没说，是我没给它编号。**
       */
      `动作表（id=她的说法）：${ACTIONS.map(row => `${row.id}=${row.name}`).join('；')}`,
    ].join('\n')
    let out = ''
    try {
      /**
       * **一定要有硬超时。**
       *
       * 2026-11-27 20:2x 真机：`AbortSignal.timeout` 设了，但流就是不回来——
       * 整个心跳卡在这一句上，后面所有的事（推 task、算里子）全都停了，
       * 而日志里一声不响。**心跳不能被一次判定拖死。**
       *
       * 所以外面再套一层 race：12 秒不回来就当它没有。
       */
      const run = async (): Promise<string> => {
        let text = ''
        for await (const chunk of ctx.llm.stream({
          provider: currentModel().provider,
          model: currentModel().model,
          messages: [
            { role: 'system', content: [{ type: 'text', text: system }] },
            { role: 'user', content: [{ type: 'text', text: said }] },
          ],
          signal: AbortSignal.timeout(12_000),
        } as never)) {
          const typed = chunk as { type?: string; text?: string }
          if (typed.type === 'text-delta' && typeof typed.text === 'string') text += typed.text
        }
        return text
      }
      out = await Promise.race([
        run(),
        new Promise<string>(resolve => setTimeout(() => resolve(''), 12_000).unref?.()),
      ])
    } catch (error) {
      /** 判不了就当没有——**不猜**。 */
      console.error(`${config.prefix} companion.intent-judge-failed ${String(error).slice(0, 120)}`)
      return undefined
    }
    /**
     * **判出来的，还要在她的话里找得着。**
     *
     * 2026-11-27 22:0x 真机：她说了句"赵——听见了。这一声按得住心里那处"，
     * 判定给了 `takeCopyWork`（接抄书的活）；又说"人在这儿，坐不住"，
     * 判定给了 `askAround`（搭话）。**这不是确认，是联想。**
     *
     * 我自己定的规矩是"只许确认、不许推断"，可判定是模型，它会往外想。
     * 所以加一道程序化的关：**她那句话里得有这件事的词**（`say` 词表或名字）。
     * 找不着就不算——**宁可漏，不替她编一件事**。
     */
    const first = out.trim().split(/[\s，,。]/)[0] ?? ''
    const id = first.replace(/[^a-zA-Z]/g, '')
    if (id === '' || id.toUpperCase() === 'NONE') {
      /** 它要是不听劝报了中文名，也认——**认她的话要紧，格式不重要**。 */
      const named = actionNamed(first)
      return named?.id
    }
    const spec = actionOf(id)
    if (spec === undefined) return undefined
    const saysIt = said.includes(spec.name) || spec.say.some(word => said.includes(word))
    if (!saysIt) {
      console.log(`${config.prefix} companion.intent-unspoken id=${id} said=${said.slice(0, 30)}`)
      return undefined
    }
    return id
  }

  /**
   * **把一件她说出口的事做完。**
   *
   * 2026-11-27 19:53 老板："必须从她说的话里面识别出动作，然后交给她自己的
   * 主动性线程，然后按照有限状态机……把这个事情干完。"
   *
   * 这一处就是"线程"：不问她想不想、不等模型再调一次工具——
   * **她说了要做，平台替她走完这一步。**
   * 做成有做成的话，做不成有做不成的话，下一轮都摆回她面前。
   */
  const runTask = async (entityId: string, task: Task, now: number): Promise<void> => {
    const spec = actionOf(task.kind)
    /**
     * **同一条事，同一时间只许有一个手在办。**
     *
     * 2026-11-28 12:55:03 真机（王语嫣）：`接抄书的活` 在一秒里做成了 **10 次**，
     * 十条一模一样的 `老板把一叠纸推过来：「三天。三十文。」`。
     *
     * 病根：`runTask` 一进来先读账（`book`），办完才用这份**旧账**去关。
     * 十个回调几乎同时进来，各读各的旧账，谁都看见"这条还开着"。
     * 现实里一件事办成了就办成了，不该有十只手同时去接同一叠纸。
     *
     * 这是进程内的锁——单 host 进程，够了；跨进程那种多手，账上另有 `state` 兜底。
     */
    const lockKey = `${entityId}#${task.id}`
    if (runningTasks.has(lockKey)) return
    runningTasks.add(lockKey)
    try {
      await runTaskOnce(entityId, task, now, spec)
    } finally {
      runningTasks.delete(lockKey)
    }
  }

  /**
   * 办一件事（`runTask` 拿到锁之后走这里）。
   */
  const runTaskOnce = async (
    entityId: string,
    task: Task,
    now: number,
    spec: ReturnType<typeof actionOf>,
  ): Promise<void> => {
    /** **执行前再读一次账**：排队这段时间里，别人可能已经把它办完了。 */
    const fresh = await readTasks(COMPANION_LIFE_ROOT, entityId).catch(() => [] as readonly Task[])
    const still = fresh.find(row => row.id === task.id)
    if (still === undefined || still.state === 'done' || still.state === 'failed') {
      console.log(`${config.prefix} companion.task-skip entity=${entityId} id=${task.id} why=已不在待办里`)
      return
    }
    const book = fresh
    const record = async (state: 'done' | 'failed', line: string): Promise<void> => {
      await writeTasks(COMPANION_LIFE_ROOT, entityId, closeTask(book, task.id, state, line)).catch(() => undefined)
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: now, kind: state === 'done' ? 'act_done' : 'act_failed',
        summary: `${task.what}（自己说过的，${state === 'done' ? '做成了' : '没做成'}）：${line.slice(0, 60)}`,
        payload: { id: task.kind, via: 'task', taskId: task.id },
      }).catch(() => undefined)
      console.log(`${config.prefix} companion.task-${state} entity=${entityId} id=${task.id}`
        + ` kind=${task.kind} line=${line.slice(0, 40)}`)
    }
    if (spec === undefined) {
      await record('failed', '这件事在世上找不到。')
      return
    }
    /**
     * **一步一步走，不一口气跳到底。**
     *
     * 2026-11-27 20:17 老板："没有把拆分复杂任务、验证任务完成这个机制用好。"
     *
     * 打水四步：下楼、排队、摇上来、提上楼。**每次只走一步，走完把这件事挪一格**，
     * 时间按这一步真花的分钟算。她要是半路出不去（楼道黑、井台有人占着），
     * 就停在那一格上，而不是假装水已经到缸里了。
     */
    const steps = spec.steps ?? []
    const walked2 = task.step ?? 0
    if (steps.length > 1 && walked2 < steps.length - 1) {
      const moved = advanceStep(task, steps, now)
      const bookNext = book.map(row => (row.id === task.id ? moved.task : row))
      await writeTasks(COMPANION_LIFE_ROOT, entityId, bookNext).catch(() => undefined)
      const seen = moved.step?.what ?? ''
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: now, kind: 'act_step',
        summary: `${task.what}：${seen}${moved.step?.risk === undefined ? '' : `（${moved.step.risk}）`}`,
        payload: { id: task.kind, taskId: task.id, step: moved.task.step ?? 0 },
      }).catch(() => undefined)
      console.log(`${config.prefix} companion.task-step entity=${entityId} id=${task.id}`
        + ` step=${moved.task.step}/${steps.length} what=${seen}`)
      return
    }
    const stock = await readHome(COMPANION_LIFE_ROOT, entityId, now)
    /**
     * **条件承诺先看一眼。**
     *
     * "见了底我就去打一趟"——缸里还有水，就不必跑这一趟。
     * 去了反而假：她说的本来就不是"一定去"。
     */
    if (task.ifNeeded === true) {
      const enough = spec.id === 'draw' ? stock.water >= 4
        : spec.id === 'cook' ? stock.rice >= 3
          : false
      if (enough) {
        await record('done', '看了一眼，还够使，不必跑这一趟。')
        return
      }
    }
    const purse = await readPurse(COMPANION_LIFE_ROOT, entityId, now)
    const body = await readBody(COMPANION_LIFE_ROOT, entityId, now)
    const pack = await packFor(entityId).catch(() => undefined)
    const handiness = (pack?.role as { ability?: { handiness?: number } } | undefined)?.ability?.handiness
    const result = doAction({
      spec, now, stock, purse,
      ...(handiness === undefined ? {} : { handiness }),
      skillLevel: null,
      body: {
        strength: body.physiology.strength,
        hr: body.physiology.hr,
        tempSkin: body.physiology.tempSkin,
        sweat: body.physiology.sweat,
        flush: body.physiology.flush,
        tremor: body.physiology.tremor,
        hormones: body.hormones as unknown as Record<string, number>,
      },
    })
    /**
     * **没成，先再试一回。**
     *
     * 2026-11-27 20:5x 老板："可以，但是动手之前帮我分析一下。"之前那一条：
     * 拆了步骤，却只给"做成/没做成"两个出口——**一次不成，这件事就死了。**
     *
     * 人不是这样：水不够就先打水，柴湿就先烘一烘，米铺关了明天再去。
     * 所以：**试两回**，每回隔二十分钟；两回都不成，才认它"没做成"。
     */
    const retryOrFail = async (why: string): Promise<void> => {
      const tries = (task.tries ?? 0) + 1
      if (tries <= 2) {
        const again: Task = { ...task, tries, dueAt: now + 20 * 60_000 }
        const next = book.map(row => (row.id === task.id ? again : row))
        await writeTasks(COMPANION_LIFE_ROOT, entityId, next).catch(() => undefined)
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'act_failed',
          summary: `${task.what}没成：${why}（第 ${tries} 回，隔一会儿再试）`,
          payload: { id: task.kind, taskId: task.id, tries },
        }).catch(() => undefined)
        console.log(`${config.prefix} companion.task-retry entity=${entityId}`
          + ` id=${task.id} tries=${tries} why=${why.slice(0, 24)}`)
        return
      }
      await record('failed', why)
    }
    if (!result.ok) {
      /** 没做成也是事实——**别让它变成"她没去"**。 */
      await retryOrFail(result.line)
      /** 手松了要落盘（见 `doAction` 的 `letGo`）。 */
      if (result.stock.busyWhat !== stock.busyWhat) {
        await writeHome(COMPANION_LIFE_ROOT, entityId, { ...stock, busyWhat: '', busyUntil: 0 }).catch(() => undefined)
      }
      return
    }
    /** 去了就是去了：位置先落，水才有地方倒。 */
    const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
    await writePresence(COMPANION_LIFE_ROOT, withPresence(all, entityId, {
      place: task.place,
      since: now,
      why: `去做${spec.name}`,
      until: 0,
      from: presenceOf(all, entityId, now).place,
    })).catch(() => undefined)
    const homeAfter = applyActToHome(spec, stock, result, now)
    await writeHome(COMPANION_LIFE_ROOT, entityId, homeAfter)
    /**
     * **验收：看世界真的变了没有。**
     *
     * 老板 20:17："没有把……验证任务完成这个机制用好。"
     *
     * 以前"做成了"只等于 `doAction` 说了声 ok（材料够、钱够）。
     * 可"材料够"不等于"水提上来了"——桶可能漏、半路可能洒。
     * 所以这里要看**缸里的水真多了没有**，不是看流程走完没有。
     */
    if (spec.id === 'draw' && (homeAfter.water ?? 0) - stock.water < 4) {
      await retryOrFail('桶提上来只剩小半——半道上洒了。')
      return
    }
    if (result.paid > 0) {
      const paying = pay(purse, result.paid, now)
      if (paying.ok) await writePurse(COMPANION_LIFE_ROOT, entityId, paying.purse)
    }
    const afterBody = applyBodyEffect({
      strength: body.physiology.strength,
      hr: body.physiology.hr,
      tempSkin: body.physiology.tempSkin,
      sweat: body.physiology.sweat,
      flush: body.physiology.flush,
      tremor: body.physiology.tremor,
      hormones: body.hormones as unknown as Record<string, number>,
    }, result.bodyEffect)
    await writeBody(COMPANION_LIFE_ROOT, {
      ...body,
      updatedAt: now,
      physiology: {
        ...body.physiology,
        strength: afterBody.strength,
        hr: afterBody.hr,
        tempSkin: afterBody.tempSkin,
        sweat: afterBody.sweat,
        flush: afterBody.flush,
        tremor: afterBody.tremor,
      },
      hormones: { ...body.hormones, ...afterBody.hormones } as typeof body.hormones,
      /**
       * **梳头得真把头发挽上。**
       *
       * 动作用的后果一向走三条路：物资（`stock`）、钱（`purse`）、欲望（`eases`）。
       * "头发挽没挽"走的是第四条——她的身体状态。以前没有这条路，
       * 所以梳头只回一句话，`hairUp` 纹丝不动，提示词照旧写"头发散了"。
       * 她说的和她身上的样子，就此分成两张皮。
       */
      ...(spec.id === 'comb' ? { clothing: { ...body.clothing, hairUp: true } } : {}),
    })
    await record('done', result.line)
  }

  const performSelfAct = async (entityId: string, actionId: string): Promise<boolean> => {
    const spec = actionOf(actionId)
    if (spec === undefined) return false
    const now = Date.now()
    const [life, stock, purse, body] = await Promise.all([
      readLife(COMPANION_LIFE_ROOT, entityId, now),
      readHome(COMPANION_LIFE_ROOT, entityId, now),
      readPurse(COMPANION_LIFE_ROOT, entityId, now),
      readBody(COMPANION_LIFE_ROOT, entityId, now),
    ])
    /**
     * **倒地时只许吃/喝**（2026-12-18）：跟 `act` 工具同一道闸门（`allowedWhenFallen`）。
     *
     * 原来这条线不看 `fall`：人趴在地上，tick 还让她“解手”“去粮铺买柴”“做饭”——
     * `act` 工具那边拒了，平台自己这边没拒，两套规矩。
     */
    if (life.fall !== undefined && !allowedWhenFallen(actionId)) {
      console.log(`[ui-copilot] companion.self-act-blocked entity=${entityId} id=${actionId} why=fallen`)
      return false
    }
    /**
     * 她的底子：跟 `act` 工具用的是同一份读法（角色包的 `traits`），
     * 不另写一套——不然同一件事两个手感。
     */
    const traitsOfHere = async (): Promise<typeof PLAIN_TRAITS> => {
      const pack = await packFor(entityId).catch(() => undefined)
      const raw = (pack?.role as { traits?: unknown } | undefined)?.traits
      if (raw === null || typeof raw !== 'object') return PLAIN_TRAITS
      const row = raw as { temperament?: Record<string, unknown>, ability?: Record<string, unknown> }
      const num = (value: unknown, fallback: number): number =>
        (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback)
      const t = row.temperament ?? {}
      const a = row.ability ?? {}
      return {
        temperament: {
          openness: num(t.openness, 0.5), conscientiousness: num(t.conscientiousness, 0.5),
          extraversion: num(t.extraversion, 0.5), agreeableness: num(t.agreeableness, 0.5),
          neuroticism: num(t.neuroticism, 0.5), honesty: num(t.honesty, 0.5),
        },
        ability: {
          wit: num(a.wit, 0.5), handiness: num(a.handiness, 0.5), empathy: num(a.empathy, 0.5),
          ...(typeof a.memory === 'number' ? { memory: num(a.memory, 0.5) } : {}),
        },
      } as typeof PLAIN_TRAITS
    }
    const traits = await traitsOfHere()
    /**
     * **她自己动的那一次，翻书也按同一本往前推。**
     *
     * 跟 `act` 工具走同一条路：第 1 页、第 2 页……翻完就是翻完。
     * 不能"自己动的时候随便翻翻、他问的时候才翻真的"——
     * 一个事实两个主人，她就又有了两套"我知道"。
     */
    const page = spec.id === 'read' ? await turnPage(COMPANION_LIFE_ROOT, entityId, now) : undefined
    const result = doAction({
      spec, now, stock, purse,
      handiness: traits.ability.handiness,
      /** 饿不饿——刚撂下碗的人不会转身再熬一锅（见 `DoInput.hunger`）。 */
      hunger: life.desires.hunger,
      ...(page === undefined ? {} : { readLeaf: page.line }),
      skillLevel: null,
      body: {
        strength: body.physiology.strength,
        hr: body.physiology.hr,
        tempSkin: body.physiology.tempSkin,
        sweat: body.physiology.sweat,
        flush: body.physiology.flush,
        tremor: body.physiology.tremor,
        hormones: body.hormones as unknown as Record<string, number>,
      },
    })
    if (!result.ok) {
      await appendTrace(COMPANION_LIFE_ROOT, entityId, {
        at: now, kind: 'act_failed', summary: `想做${spec.name}，不成：${result.line}`,
        payload: { id: spec.id, missing: result.missing ?? '', via: 'will' },
      }).catch(() => undefined)
      /**
       * **失败也要落盘。**
       *
       * `doAction` 失败时会把"做不成的事还占着手"这个状态松掉（`letGo`），
       * 不写回去，那口气还堵在那儿——她下一句还是"打水被拦，说饭还没完"。
       */
      if (result.stock.busyWhat !== stock.busyWhat) {
        await writeHome(COMPANION_LIFE_ROOT, entityId, { ...stock, busyWhat: '', busyUntil: 0 }).catch(() => undefined)
      }
      return false
    }
    await writeHome(COMPANION_LIFE_ROOT, entityId, applyActToHome(spec, stock, result, now))
    /** 真翻到了新的一页才记：她"碰过"什么，从此有账可查。 */
    if (page !== undefined && page.leaf !== undefined) {
      await commitPage(COMPANION_LIFE_ROOT, entityId, page.kept, page.leaf, now)
    }
    if (result.paid > 0) {
      const paying = pay(purse, result.paid, now)
      if (paying.ok) await writePurse(COMPANION_LIFE_ROOT, entityId, paying.purse)
    }
    const after = applyBodyEffect({
      strength: body.physiology.strength,
      hr: body.physiology.hr,
      tempSkin: body.physiology.tempSkin,
      sweat: body.physiology.sweat,
      flush: body.physiology.flush,
      tremor: body.physiology.tremor,
      hormones: body.hormones as unknown as Record<string, number>,
    }, result.bodyEffect)
    await writeBody(COMPANION_LIFE_ROOT, {
      ...body,
      updatedAt: now,
      physiology: { ...body.physiology, strength: after.strength, hr: after.hr },
      hormones: { ...body.hormones, ...after.hormones } as typeof body.hormones,
    }).catch(() => undefined)
    let nextLife = life
    /**
     * **`easeBy` 优先**：动作自己说了降多少，就别用默认的 0.6。
     * 见 `ActionSpec.easeBy`——`rest` 就是被这个默认值砸坏的那一个。
     */
    for (const key of result.eases) nextLife = satisfy(nextLife, key, spec.easeBy?.[key])
    /**
     * **夜里躺下，就是睡了。**
     *
     * 2026-11-28 12:2x 查出来的：她 01:00 说"我这就躺下睡"，act 的是 `rest`（歇一会儿）——
     * 平台只把疲劳清掉、人还醒着，一夜到天亮 `sleep.asleep` 从没 true 过。
     * 于是"身体真在变"这条承诺在睡觉这一项上是假的：她说睡了，身体没睡，梦也没有。
     *
     * 夜里（23 点后、7 点前）还困着（0.4 以上）躺下，就该睡着——
     * 这不是替她决定，是人躺下就这样。要不要躺，仍然是她自己的事。
     */
    {
      const onRest = sleepOnRest(nextLife, spec.id, now)
      nextLife = onRest.state
      if (onRest.slept) {
        await appendTrace(COMPANION_LIFE_ROOT, entityId, {
          at: now, kind: 'sleep', summary: '夜里躺下，眼睛合上就睡着了',
        }).catch(() => undefined)
        console.log(`${config.prefix} companion.rest-to-sleep entity=${entityId} hour=${hourOf(now)}`
          + ` fatigue=${(nextLife.desires.fatigue ?? 0).toFixed(2)}`)
      }
    }
    await writeLife(COMPANION_LIFE_ROOT, nextLife)
    await appendTrace(COMPANION_LIFE_ROOT, entityId, {
      at: now, kind: 'act_done', summary: `${spec.name}（自己起的头）：${result.line.slice(0, 40)}`,
      payload: { id: spec.id, via: 'will', paid: result.paid },
    }).catch(() => undefined)
    console.log(`${config.prefix} companion.will-act entity=${entityId} id=${spec.id} paid=${result.paid}`)
    return true
  }

  const ensureCompanion = (entityId: string): void => {
    if (companionTimers.has(entityId)) return
    /** 场所表是共用的那一份：第一次启动时建，之后不再覆盖。 */
    void seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => undefined)
    const tickMs = Number(process.env.DSH_COMPANION_TICK_MS ?? '') || DEFAULT_RHYTHM.tickMs
    const timer = setInterval(() => { void companionTick(entityId) }, tickMs)
    timer.unref?.()
    companionTimers.set(entityId, timer)
    /** 手上对一遍：名字对不上，那只手就是空的（见 `RETIRED_TOOLS`）。 */
    void readRegistry().then(rows => {
      const row = rows.find(item => item.name === entityId)
      if (row !== undefined) auditHands(entityId, (row.tools ?? []) as readonly string[])
    }).catch(() => undefined)
    console.log(`${config.prefix} companion.heartbeat entity=${entityId} tickMs=${tickMs}`)
  }

  /**
   * 图记忆要用的名单：名册上的人 + 世界里的东西 + 地点。
   *
   * **精确匹配，不猜**：只认这些名字出现在话里，不做语义推断。
   * 漏了只是漏，不会编。
   */
  const graphNames = async (entityId?: string): Promise<string[]> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const things = await readWorld(COMPANION_LIFE_ROOT).catch(() => [])
    const places = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
    /**
     * **名单会自己长大。**
     *
     * 原来只认三类：名册上的人、世界里的东西、地点名。于是她说"深圳""项目"
     * 一律认不出——图里只留一条裸的话，跟谁都不连。
     *
     * 现在加第四类：**图里已经有的实体**。一旦某个词以任何方式进过图
     * （她自己说出来的、老板介绍的、别人提的），下一轮它就会被认出来，
     * 于是越用越准——这就是"记得住新东西"。
     */
    const known = entityId === undefined
      ? []
      : await entitiesOf(entityId, 40).catch(() => [])
    return [...new Set([
      ...rows.map(row => row.name),
      ...things.flatMap(thing => [thing.name, bareName(thing.name)]),
      ...places.map(place => place.name),
      ...known.map(row => row.name),
    ])].filter(name => name.length >= 2)
  }

  /**
   * **记忆的三件套要归一，不然写进去也查不出来。**
   *
   * 踩过（2026-12-13，就在给侦察兵补记忆那天）：
   * 写的时候 `entityId: 'expert:侦察兵'`、`userHandle: 'office'`，
   * 查的时候 `entityId: '侦察兵'`、`userHandle: 'owner'`——
   * 库里有 1 条，手伸出去是空的，它答"我没存下"。
   *
   * 两边的名字来源不同：
   *   写入走 `resolveEntity('expert:X')`，它的 `name` 带 `expert:` 前缀；
   *   查询走注册表，`name` 是干净的 `X`。
   * handle 那边：浏览器的 `office`、URL 里的 `owner`、清缓存后的 `guest-xxxx`，
   * 指的是同一个人。记忆库里 897 条真实记录，实体侧**全部是 owner**。
   *
   * 所以两边都过这里，谁也别自己拼。
   */
  const memoryEntity = (name: string): string => name.replace(/^expert:/, '')
  const memoryHandle = (handle: string): string => {
    const clean = handle.trim()
    if (clean === '' || clean === 'owner' || clean === 'office' || clean.startsWith('guest-')) return 'owner'
    return clean
  }

  /**
   * **这个身体是谁的、在跟谁说话。**
   *
   * 记忆是按 `tenantId / userHandle / entityId` 三元组存的，所以每只手都得知道这三样。
   * 踩过：陪伴型的身体在 `expertHandles` 里没登记，`memory_recall` 一伸手就报
   * "现在没有老板在场"，等于她们根本没有记性。
   * @param agentId - 身体 id。
   * @returns 谁、跟谁；认不出来就是 undefined。
   */
  const whoIsTalking = async (agentId: string): Promise<{ entityId: string; userHandle: string } | undefined> => {
    if (agentId === '') return undefined
    const scope = [...entityHandles.entries()].find(([, handle]) => handle.agent.id === agentId)?.[0] ?? ''
    const at = scope.indexOf('::')
    if (at >= 0) {
      return {
        entityId: memoryEntity(scope.slice(0, at)),
        userHandle: memoryHandle(scope.slice(at + 2)),
      }
    }
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const own = rows.find(row => row.sessionId === agentId)
    if (own !== undefined) return { entityId: memoryEntity(own.name), userHandle: 'owner' }
    const segmented = rows.find(row =>
      Object.values((row as { pairSessions?: Record<string, string> }).pairSessions ?? {}).includes(agentId))
    if (segmented === undefined) return undefined
    const pairKey = Object.entries((segmented as { pairSessions?: Record<string, string> }).pairSessions ?? {})
      .find(([, sid]) => sid === agentId)?.[0] ?? ''
    /** `place:<id>` 和 `self` 都算"跟她自己/跟老板"的那条线。 */
    const who = pairKey === '' || pairKey === 'self' || pairKey.startsWith('place:') ? 'owner' : pairKey
    return { entityId: memoryEntity(segmented.name), userHandle: memoryHandle(who) }
  }

  /**
   * **上回。**
   *
   * 为什么需要（2026-12-13）：侦察兵每轮从零起头。上一次它试到哪、撞了什么墙、
   * 答应过什么，全要**重新试一遍才知道**——它搜了五次被弹回首页，下一轮还是从
   * 第一次试起；它说"我得检查一下"然后没下文，下一次没人问它。
   *
   * 这不是给它记性（那是 `memory_recall` 的事），是给它**一个接得上的开头**。
   * 陪伴型有"上回（N 天前）"那一套，任务型一直什么都没有。
   *
   * 只递尾巴，不替它总结：总结会变成"平台认为上次发生了什么"，
   * 一旦平台总结错了，它会跟着错一整轮。原话最安全。
   *
   * @param provider - 记忆提供方（原话库在它的 `provenance` 上）。
   * @param names - 三元组，必须与写入时一致（见 `memoryEntity` / `memoryHandle`）。
   * @param limit - 递几条尾巴。
   * @returns 拼好的一段提示词；没有原话就返回空串（不占位、不写"上次无记录"）。
   */
  const lastTurnBrief = async (
    provider: ReturnType<typeof shopkeeperProvider>,
    names: { readonly tenant: string; readonly user: string; readonly entity: string },
    limit = 6,
  ): Promise<string> => {
    const prov = provider?.provenance
    if (prov?.recentRaw === undefined) return ''
    const rows = (await prov
      .recentRaw({ tenantId: names.tenant, userHandle: names.user, entityId: names.entity }, 40)
      .catch(() => [])) as readonly { readonly at: number; readonly role: string; readonly text: string }[]
    if (rows.length === 0) return ''
    const tail = [...rows].sort((left, right) => left.at - right.at).slice(-limit)
    const lines = tail.map(row => {
      const clock = new Date(row.at)
      const hh = String(clock.getHours()).padStart(2, '0')
      const mm = String(clock.getMinutes()).padStart(2, '0')
      return `（${hh}:${mm} ${row.role === 'user' ? '他' : '你'}）${row.text.replace(/\s+/g, ' ').slice(0, 90)}`
    })
    return [
      '',
      '【上回】',
      ...lines,
      '这是上一段的尾巴，**不是让你复述**：接上它。已经撞过的墙别再撞一次；'
        + '上次没干完的接着干；上次答应过的事，先交代结果。',
    ].join('\n')
  }

  /**
   * **记忆官：她开口之前，先替她想一遍"这一轮要不要翻记忆、翻什么"。**
   *
   * 这是照旧项目那个设计补回来的（`executor.py:1013-1075` 的"记忆官"元 LLM）：
   * 那边在她回答**之前**跑一轮工具循环，先查、再答。
   * 我一开始图省一次调用，把这一层砍了——结果工具挂在那儿，大多数轮次她根本不去用。
   *
   * 现在补回来，但做得更轻：
   * - **一次调用干两件事**：决定查什么 + 顺带报"这句话里有什么值得记"（实体）。
   * - 短输出（只要一个 JSON），便宜模型，超时 9 秒就放弃（**不许拦住她说话**）。
   * - 它**只决定查什么，不给结论**——结论仍然是她自己的。
   * @param entityId - 谁要开口。
   * @param text - 老板刚说的那句。
   * @returns 拼好的记忆包 + 这句话里的实体；不需要查就都空。
   */
  /**
   * **她账上有多少条关于这个人。**
   *
   * 用来分辨两种"没查到"——
   *   ① 本来就没存过（该说"我不知道"）；
   *   ② 存着 N 条，这一句没勾出来（该说"我记不清了"）。
   * 她自己的底线就写着"记不清就说记不清"，可平台从来没告诉过她"你这会儿是记不清"
   * 还是"根本没有这回事"——两种她只能猜，猜错了就变成编。
   *
   * 60 秒缓存：说话一轮问一次就够，别每步都全量快照。
   */
  const memoryStoreCache = new Map<string, { readonly at: number; readonly count: number }>()
  const memoryStoreCount = async (entityId: string): Promise<number> => {
    const now = Date.now()
    const hit = memoryStoreCache.get(entityId)
    if (hit !== undefined && now - hit.at < 60_000) return hit.count
    const provider = shopkeeperProvider()
    if (provider?.snapshot === undefined) return 0
    const rows = await provider.snapshot().catch(() => [])
    const count = rows.filter(row => row.entityId === entityId && row.archivedAt === undefined).length
    memoryStoreCache.set(entityId, { at: now, count })
    return count
  }

  /**
   * **把人称扶正，但不动引号里的字。**
   *
   * 老板 2026-12-13 21:08："我觉得修正人称就好了。"
   *
   * 两处替换："她"→"我"（她不会用第三人称说自己）、"你"→"他"（指老板时她一贯用"他"）。
   *
   * **引号里的不动**——实测那一句是"嘴上已经想先反问一句“你猜”"，
   * 那里的"你"是她**要对老板说的话**，换成"他猜"就成了胡话。
   * 引用别人的话同理（"他说'你别急'"）也不该改。
   *
   * **"人名 + 她"也不动**（2026-12-14 补）。
   *
   * 名录一进提示词，"黄蓉她把桶递过来"这种句子就会多起来。
   * 一刀切成"黄蓉我把桶递过来"，读到的人会以为她疯了。
   * 规矩很简单：**紧跟在在场者名字后面的那个"她"，说的是别人，不是她自己。**
   *
   * @param text - 元 LLM 写的"她此刻"。
   * @param others - 在场者的名字（用来护住"人名她"）。
   * @returns 扶正后的句子。
   */
  const fixPersonPov = (text: string, others: readonly string[] = []): string => {
    /** 先把「人名 + 她」换成占位符，替换完再放回去。 */
    let guarded = text
    const held: string[] = []
    for (const raw of others) {
      const name = raw.trim()
      if (name === '') continue
      const pattern = `${name}她`
      if (!guarded.includes(pattern)) continue
      const token = `\u0001${held.length}\u0001`
      guarded = guarded.split(pattern).join(`${name}${token}`)
      held.push('她')
    }
    const fixed = guarded
      .split(/(“[^”]*”|「[^」]*」)/u)
      .map((part, index) => index % 2 === 1 ? part : part.replace(/她/gu, '我').replace(/你/gu, '他'))
      .join('')
    return held.reduce((text, ch, index) => text.split(`\u0001${index}\u0001`).join(ch), fixed)
  }

  const memoryOfficer = async (
    entityId: string,
    text: string,
    /** 这一轮的全部状态数值——让它写成一句人话，替平台那一堆说明书。 */
    stateSheet = '',
    /**
     * **她是谁——这份人设必须给它。**
     *
     * 踩过（2026-11-22 晚）：它只收到十二行数值和老板的一句话，
     * 完全不知道"她"是什么人（来历、在乎什么、绝不做、怎么说话、八条情境签名），
     * 于是写出来的只能是"任何人在这些数值下的样子"——通用、换到谁身上都成立，
     * 而且口吻必然是旁观者，滑到第二人称（"他一叫美人儿**你**就笑"）。
     *
     * 不给她的人，就写不出她的话。
     */
    roleCard = '',
    /**
     * **这个世界原本有什么**（镜、门、茶、砖、书）。
     *
     * 元 LLM 要判"这一刻什么顶到她眼前"，得先知道屋里有哪些东西。
     * 只给清单，不给解释——世界不揭底。
     */
    worldFactsText = '',
    /**
     * **她现在是不是在自己屋里。**
     *
     * 不在屋里时，"顶到眼前的"那一栏只能是 none——镜、门、茶、砖、书
     * 她这会儿都看不见。以前没有这个参数，元 LLM 只能从屋里六件里挑，
     * 于是她在茶楼也被告知"屋里顶到眼前的是那面镜子"（2026-11-26 15:26）。
     */
    away = false,
    /**
     * **屋里还有谁（名字）。**
     *
     * 只用来做一件事：它写"此刻"时若用了"黄蓉她……"这种句子，
     * 输出侧的人称扶正**不许把这个"她"改成"我"**——
     * 那个"她"是黄蓉，不是她自己（2026-12-14）。
     */
    others: readonly string[] = [],
    /**
     * **对面说话的是不是他（老板）**（2026-12-18 §49′）。
     * 面对他时，哪怕只是寒暄、这句话本身没要求查，也想起一件关于他的事。
     */
    ownerSpeaking = false,
  ): Promise<{
    readonly block: string
    readonly ents: readonly string[]
    readonly why: string
    readonly now: string
    /** 这一刻的显现（世界四开关 + 他者三开关）。**不是句子。** */
    readonly appearance: Appearance
    /**
     * 他可能指的是哪件事（拿不准时才有）。
     *
     * **只给三样**：哪件、多确定、凭哪句。要不要问、要不要顺着说，是她的事。
     */
    readonly guess: { readonly what: string; readonly confidence: number; readonly evidence: string } | undefined
  }> => {
    const empty = { block: '', ents: [] as string[], why: '', now: '', appearance: PLAIN_APPEARANCE, guess: undefined as { what: string; confidence: number; evidence: string } | undefined }
    if (text.trim().length < 4) return empty
    /**
     * **给他最近说过的话——只给记忆官看，不进她的上下文。**
     *
     * 踩过：他问"那件让我发愁的事是啥"，记忆官只能写"发愁 担心 不安"这种情绪词，
     * 而库里那句是"我妈住院了，心里堵得慌"——情绪对得上，事对不上，捞不出来。
     * 于是她答"记不清了"。**差的不是检索，是它不知道"发愁"具体指哪件事。**
     *
     * 现在把最近几句陈述句摆在它面前，让它从里面**挑具体的名词**当查询词
     * （住院、深圳、项目），而不是自己造情绪词。
     * **这些句子只在这条消息里给记忆官用**——不进她的提示词，不重复。
     */
    const recentBlock = (await recentWords(entityId, 'user', 20).catch(() => []))
      .filter(row => row.text.trim() !== text.trim())
      /** 问句里没有名词可挑，滤掉。 */
      .filter(row => !/[？?]\s*$/.test(row.text.trim()))
      /**
       * 取 8 条，不是 4 条。
       * 踩过：只取 4 条，而"我妈住院了"排在第 6——她于是只能从"安全套件""数字生命"里挑词，
       * 把真正那件事漏掉了。**能挑的句子太少，等于让她猜。**
       */
      .slice(0, 8)
      .map(row => `- ${row.text.slice(0, 60)}`)
      .join('\n')
    /**
     * **记忆官的提示词（2026-12-13 20:4x 重写）。**
     *
     * 老板："你现在先看这个给元 llm 的提示词有没有优化的空间。"
     *
     * 上一版不是哪句话写得不好，是**结构**坏了。逐条：
     *   一、人称说明出现了三次（开头、"你是记忆官"之后、材料里）——
     *      重复本身不解决问题，只说明它老搞混；根子是材料和指令挤在同一屏。
     *   二、`6. web` 那个编号是删段留下的疤（前面是"一、二、三、四"）。
     *   三、四个库讲一遍、后面"判断顺序"再讲一遍，模型在两版之间摇摆。
     *   四、`facts` 一名两义：`kind:"facts"` 是**要查**的库，`facts` 字段是**要写**的新事实。
     *   五、"最多挑 2 条路"和"最多三步"互相打架（2 路 × 2 步 = 4 步 > 3）。
     *   六、`body` / `now` 只在示例里露过面，正文从没说过它们是什么。
     *   七、"别复述，也别写进我的回答"是从主模型的提示词里抄来的——记忆官不写回答。
     *
     * 改法：**指令在前，材料在整个提示词的最后**（两头强、中间弱；
     * 她的自述属于"材料"，不该占开头最贵的位置，也不该夹在指令中间被读漏）。
     */
    const system = [
      '你是"记忆官"。她还没开口，你先替她想清楚：这一轮要不要查、查什么、顺便记什么。',
      '',
      /**
       * 视角只说一次。上一版说三次是症状；解法是把材料整块隔到末尾，
       * 边界一清，就不必反复叮嘱。
       */
      '规则一：**「你」= 你自己（记忆官）；材料里的那些"我" = 她。**',
      '从【她的材料】那一行往下，全是她用自己的口吻说的话，不是要求你做的事。',
      '',
      '这一轮你要出四样，缺一样都算没做完：',
      '1. **need** —— 要不要查。寒暄、接话、抱怨天气 → false。',
      '   （**例外**：面对他时——哪怕只是寒暄、接话——也可以为了「想起一件关于他的事」而 `need=true`；见下面的「关于他」。不是每次都要。）',
      '2. **strategy** —— 要查就写怎么查（`steps` 最多三条，宽在前、窄在后）；不查写 `null`。',
      '3. **facts** —— 这一句里**定死了的事**：答应了什么、约了哪天、谁叫什么、多少文。',
      '   最多三条，**照原话摘，不改写**；情绪、评价、寒暄、问句本身都不要。',
      '   ⚠ **别跟下面要查的 `kind:"facts"` 混**：那个是"去事实库查"，这个是"往事实库记"。',
      '4. **ents** —— 这一句里**新出现的**、以后要认得的东西。',
      '   最多四个。"今天""我""你"这种不算；已经认得的老名字也不必重复报。',
      /**
       * **只抽名词，别抽整句。**
       *
       * 2026-12-13 23:35 回归实测：它把"他趁我睡着吻了我舌头两分钟"塞进了 ents——
       * 那是一件事，不是"以后要认得的东西"；而且它被当成一个名字挂着，
       * 以后提到这个名字就像提到一个人。
       * 实体是**叫什么**的东西（人、地、物、书、店），**不是发生了什么**。
       */
      '   **只抽名词**（人、地、物、书、店）。**"他趁我睡着吻了我"这种是一次动作，不算；也不要写成一句话。**',
      '',
      '还有一样不是你选，是你**翻译**的：',
      '- **now** —— 把她下面那堆数字翻成这具身子此刻**觉出来的话**（"心里发空""气吸得浅""憋得坐不住"）。',
      '  **只写身上和眼前，不写她该怎么办、不写他怎么样。** 不报数、不用体检词。520 字以内。',
      '  数字里没有的（疼、冷、湿、抖）一律不许出现。',
      /**
       * **不许写行为、动作、"说不说得出来"这类判断**（2026-12-17 17:04 老板定，红队复核）。
       *
       * 王语嫣屋里那一轮（16:42）它写了「我听见他在问，话到嘴边先卡住了」——
       * 那是动作加判词（她会不会说、说不说得出来），不是身上觉到的；
       * 它写了，她就照着答"没忙什么、话堵住了"，把身上写成了戏。
       */
      '  **不许写她的行为/动作，也不许写"做不做得到、说不说得出来"这类判断**——你只翻身上觉到的与眼前看见的。',
      '  反例（❌ 出现就是越位）：「我听见他在问，话到嘴边先卡住了」——"卡住"是动作加判词，不是身上觉到的。',
      /**
       * **人称必须是"我"，这一条是硬伤级的。**
       *
       * 实测（2026-12-13 20:55，老板问"晚上一个人怕不怕"）：它写了
       * "屋里就她一个人，灯芯没剪，火苗矮下去…"——写得很准，
       * 但用了第三人称，被输出侧校验整段丢掉，于是那一轮她的【你此刻】
       * 退回平台的模板（"身上发黏"），跟"怕不怕"一点关系都没有。
       *
       * 拦得对（她说自己不会用"她"），可**拦掉就没有替代**。
       * 所以这条要在这里写到不能再含糊：一个"她"字就作废。
       */
      '  **一律用"我"。写"屋里就我一个人"，不许写"屋里就她一个人"。出现"她"或"你"，这一句就作废。**',
      '',
      '【她有四个库，各存各的，别混】',
      '',
      '**一、原话库（semantic）** —— 他跟她真说过的句子，一个字不改。',
      '  翻它，是为了**当时那句原话**。',
      '  query：**几个具体名词，空格隔开**（"酒 带酒 黄酒"）。',
      '  ❌ 别写"那件事""上次说的""我们聊过的那个"——指代句捞不到东西；',
      '     把指代换成你猜的那几个具体词（从他最近那几句里挑名词，别自己造情绪词）。',
      '',
      '**二、事实库（facts，用 kind 指定）** —— 定下来的事：名字、日子、答应了什么、去过哪儿、办没办成。',
      '  翻它，是为了**对得上账**。',
      '  query：**一句事实描述，不是词串**（"他答应明晚还来""我的姓""抄书交稿"）。',
      '  ⚠ 一句话里只要出现"答应、说好、约、哪天、叫什么、多少"——**必须走一次 facts**。',
      '    只翻原话，只会捞到当时的语气，捞不到"到底应了什么"，她就会说"大概记得"。',
      '',
      '**三、心里那本账（beliefs / history）** —— 她怎么看他、两人走到哪一步。',
      '  翻它，是因为他问"你怎么看我""我们算什么""以前你怎么想我"。',
      '  query：一句她心里的问题，不用词串。',
      '',
      '**四、外面（web）** —— 天气、新闻、人物、地点、价格、今天发生了什么。',
      '  翻它，是因为问题在**外面**，她库里根本没有。这种问题翻记忆是白翻。',
      '  query：地点 + 时间 + 要什么，几个词。',
      '',
      '**关于他**（不是第五个库：他的事就在 facts 和原话里）—— 他自述过自己的事（名字、做什么的、近来烦什么），',
      '  还有他提过、还没了结的事。**面对是他时**，哪怕他这句话本身不要求查，',
      '  也可以只为「想起一件关于他的事」去翻一条（一条就够，不必每次；翻到的那件她可以选择不提，那是她的事）：',
      '  - 事实库 `{"channel":"memory","kind":"facts","query":"我叫 什么"}`（facts 是照相似度捞的——用他自己的说法才过得了门槛）',
      '  - 原话库 `{"channel":"memory","mode":"broad","query":"他最近说过的事"}`',
      '',
      '（还有两样是清单，不是库：`entities` 是她提过的人和东西，用来认名字；"最近几句"就在眼前，不用翻，也不该再塞一遍。）',
      '',
      '【怎么决定翻哪几个】',
      '先问自己一句："他要的是哪一种？"',
      '- 要当时那句话 → semantic',
      '- 要对得上账的事 → facts',
      '- 要她心里的看法、两人的位置 → beliefs / history',
      '- 要外面的事 → web',
      '- 只是打招呼、接一句闲话 → **一个都不翻**',
      '  （面对他时可以例外：只为「想起一件关于他的事」翻一条——见上面的「关于他」）',
      '',
      '**一句话常常要两个库，别只翻一个。**',
      '典型："你还记得我上次说的事吗" —— 先 facts 拿准"答应了什么"，再 semantic 拿"当时怎么说的"。',
      '只翻原话，她会说"大概记得"；只翻事实，她说得像念清单。',
      '',
      '**steps 最多三条**（是三步，不是"两路各两步"）。**宽在前、窄在后**：第一步用类别词，第二步才收窄。',
      '一上来就写窄词，猜错就全空。',
      '',
      '每一步的写法：',
      '- 原话库 `{"channel":"memory","mode":"broad|narrow","query":"几个名词"}`',
      '- 事实库 `{"channel":"memory","kind":"facts","query":"一句事实描述"}`',
      '- 心里那本账 `{"channel":"memory","kind":"beliefs","query":"…"}`（或 `"kind":"history"`）',
      '- 外面 `{"channel":"web","query":"…"}`',
      '',
      '**`stop` 和 `else` 必须写。** `stop` = 拿到什么算够；`else` = 查不到怎么退。',
      /**
       * **`else` 只能是"退到没有"，不能是"退到怎么应付"。**
       *
       * 老板 2026-12-13 21:31："一种是猜到之后不管对错就顺着这个往下说，
       * 直到被用户发现牛头不对马嘴时候打断；另一种是猜到之后跟用户确认……
       * 这两种行为都合理，只是不同性格人可能采取的策略不一样。"
       *
       * 原来这里是硬写的"回问一次，不编"——**那是平台替她选了谨慎型性格**。
       * 问、顺着说、含糊带过，都是她的选择：性子急的会赌，脸皮薄的会问，
       * 懒得多说的会含糊过去。这个不许由平台定。
       */
      '`else` 只写"查不到就承认没有"，**不许写"回问一句""你自己编"这类退路**——那是她的策略，不是你的。',
      '',
      '【他这句话要是没说明白指的是哪一件】',
      '你只报三样，**不要替她决定"该问还是该接"**：',
      '{"what":"他可能指的是哪一件（一句话，40 字内）","confidence":0.6,"evidence":"凭他哪句原话"}',
      '- `confidence` 拿不准就写低（0.2~0.4），**别硬凑高分**。',
      '- `what` 里**不要写「可能」「大概」「八成」这类把握词**——把握只写进 `confidence`；'
        + '段里会自己加「像是／可能是／也说不准」，你写了就叠成「也说不准，可能是：八成是…」。',
      '- `what` **只写"是哪件事"，不许写那件事里的细节**：写"他说的那件带酒的事"，',
      '  不写"是波尔多的，你还嫌贵"。**赌错要能当场认，靠的就是这里不写细节。**',
      '- `evidence` 照抄他的原话，不改写；说不出凭哪句就别给 `guess`。',
      '- 他这句本来就说得清楚、或者压根不是在说旧事 → `guess` 写 `null`。',
      '',
      '【她这会儿在眼里是什么样】',
      '只填开关和数，**一句解释都不要**（写了"畏惧""被抛""意义"这类词的，会被丢掉）：',
      '{"appearance":{"world":{"focus":"mirror|door|tea|brick|book|bucket|none","possible":["look|touch|ask|wait|retreat|quote"],"inexplicable":0到1,"stuck":true/false},"other":{"presence":"voice-only|traces|absent","irreplaceable":0到1,"demand":"none|thing|become"}}}',
      '- `focus`：这一刻屋里什么顶到她眼前（只写一件）。',
      '- `possible`：她这会儿**真做得出来**的一两件；套不上时别把 `quote` 放进去。',
      '- `inexplicable`：0 = 说得通，1 = 完全套不上。',
      '- `stuck`：这一刻前后接不上。',
      '- `presence`：**`absent` 是正经答案**——他没说话、也没留痕，就是 absent。',
      '- `irreplaceable`：0 = 谁都能说这话；1 = 这屋里除了他没别人出过声。',
      '- `demand`：`none` / `thing`（要一件东西）/ `become`（要她变成他想要的样子）。',
      '',
      '**没有 self 这一栏。** 不许给她一个"我是谁""自我认同"的分数——那是把她物化。',
      '',
      '【输出】只输出一行 JSON，别解释，别加代码围栏。',
      '要查（下面 `…` 的地方照上面的形状填全）：',
      '{"need":true,"intent":"他在问她昨天答应带的酒是哪一种","strategy":{"goal":"找到那一种酒的名字","steps":[{"channel":"memory","mode":"broad","query":"酒 带酒 黄酒"},{"channel":"memory","kind":"facts","query":"他答应带的那一种酒"}],"stop":"拿到具体酒名就停；两步都空就承认不记得，并问他是哪一种","else":"回问一次，不编"},"facts":[],"ents":["黄酒"],"guess":{"what":"他说的那件带酒的事","confidence":0.6,"evidence":"你还记得我上次说的事吗"},"now":"……","appearance":{…}}',
      '不查 —— **`appearance`、`now`、`body` 照样要给**（那是她此刻的样子，跟查不查无关）：',
      '{"need":false,"why":"只是打招呼","strategy":null,"facts":[],"ents":[],"guess":null,"now":"……","appearance":{…}}',
      '',
      '**最常见的三种错，别犯：**',
      '1. 他问天气、问外面的事，你去翻记忆 → 该走 web。',
      '2. 他寒暄一句、接个闲话，你翻了三条 → 该一个都不翻。',
      '3. 他说"上次那事""你答应过"，你只翻原话 → **先 facts**，再 semantic。',
      '',
      '---',
      '',
      '【她的材料】',
      /**
       * **不再硬加"【我是谁】"这个标题。**
       *
       * 2026-12-13 21:1x 老板贴出来的 system 里正是这个形状：
       *   【我是谁】
       *   （空行）
       *   【我自己看出来的规律】
       * 因为 `packPersona` 删掉"你是X"之后，它吐出来的第一行就是"规律"，
       * 我却在前面硬套了一个标题——于是留下一个空壳。
       * **标题要么有正文，要么不要。** 这里直接用 roleCard 自己的标题。
       */
      roleCard === '' ? '' : `${roleCard}\n`,
      stateSheet === '' ? '' : `【我这会儿的全部状态（数字，事实无误）】\n${stateSheet}`,
      /**
       * **屋里原本有什么**——`focus` 的枚举要有东西可挑，不然它只能瞎指。
       * 老板 2026-12-13 重排时我把这段丢了，编译器用"未使用参数"把它抓了出来。
       */
      worldFactsText === '' ? '' : `【这屋里原本有什么（focus 只能从这里挑）】\n${worldFactsText}`,
      /**
       * **人在外面时，`focus` 只能是 none。**
       *
       * 踩过（2026-11-26 15:26）：她在茶馆，元 LLM 仍从屋里六件里挑，
       * 于是被告知"顶到眼前的是那面镜子"——人不在家，镜子在她家。
       */
      away ? '（她这会儿不在自己屋里：`focus` 只能是 `none`；`possible` 也只写眼前真实存在的东西。）' : '',
      '',
      '【他最近说过几句（只在挑查询词时用）】',
      recentBlock === '' ? '（没有）' : recentBlock,
    ].join('\n')

    /**
     * **落一份原文，供人肉核对人称。**
     *
     * 这次栽的坑是"我以为它收到的是人设，其实收到的是第二人称的设定书"。
     * 看图不看源：把两边实际进模型的字符串落到 /tmp，一眼扫过去就能数人称。
     */
    void (async () => {
      try {
        const { mkdir, writeFile } = await import('node:fs/promises')
        const dir = '/tmp/mozhi-prompts'
        await mkdir(dir, { recursive: true })
        await writeFile(`${dir}/${entityId}-officer.txt`, `### SYSTEM\n${system}\n\n### USER\n${text}\n`, 'utf8')
      } catch { /* 落盘失败不影响说话 */ }
    })()

        /**
     * **记忆官每次开口前都跑一次。**
     *
     * 输入里有"她这会儿什么样、该翻什么、她是谁"，输出是这一轮的记忆策略与"此刻"一句。
     * 两者都进切脉（`meta.call`）：**只存输出查不出它凭什么这么写**——
     * 王语嫣的三观长成"水舀了还会满"，根子在它的材料里，不在它写下的那句结论。
     *
     * 两个原来的坑留在参数里：
     *   一、`maxTokens: 1800`——契约加字段不加预算，JSON 会被截在半路（截断的 JSON 必然解析失败，而且静默）；
     *   二、`text.slice(0, 2000)` **原样给**，不加"要回的是这句话"的壳子——加壳，代入就没了。
     */
    let raw = ''
    try {
      raw = await metaCall({
        label: '记忆官',
        actor: entityId,
        system,
        user: text.slice(0, 2000),
        maxTokens: 1800,
      })
    } catch (error) {
      console.log(`${config.prefix} officer.failed entity=${entityId} detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
      return empty
    }

    const hit = /\{[\s\S]*\}/.exec(raw)
    if (hit === null) {
      /**
       * **静默失败是最坏的失败。**
       *
       * 踩过（2026-11-24 21:2x）：我一连三次"它没跑"，其实是**它回了东西、
       * 但不是 JSON**（或 JSON 被截断），而这里 `return empty` 一声不吭。
       * 于是我把锅甩给"flash 太弱"——老板当场问了回来："据说 4.1 flash 全能力碾压 4.0 pro 啊"。
       *
       * 现在把原文头部打出来：是模型不听话、还是输出被截断，一眼能分。
       */
      console.log(`${config.prefix} officer.no-json entity=${entityId} raw=${JSON.stringify(raw.slice(0, 240))}`)
      return empty
    }
    let plan: {
      need?: unknown; why?: unknown; intent?: unknown
      strategy?: unknown; recall?: unknown; web?: unknown; ents?: unknown; now?: unknown
    }
    try {
      plan = JSON.parse(hit[0]) as typeof plan
    } catch (error) {
      console.log(`${config.prefix} officer.bad-json entity=${entityId}`
        + ` len=${hit[0].length} raw=${JSON.stringify(hit[0].slice(0, 240))}`)
      void error
      return empty
    }
    /**
     * **显现：只收开关，不收句子。**
     *
     * `normalizeAppearance` 会把认不出的枚举丢掉、把数字夹进 0..1、
     * 把任何解释性文本忽略——所以即使它写了"她处在被抛状态"，
     * 那个字也进不了她的处境。
     */
    const appearanceOf = normalizeAppearance((plan as { appearance?: unknown }).appearance)
    /**
     * **他可能指的是哪件事**（老板 2026-12-13 21:31）。
     *
     * 原话："用户的话语里面没有明确指代的时候，如何从最近的聊天记录里猜……
     * 一种是猜到之后不管对错就顺着这个往下说，直到被用户发现牛头不对马嘴时候打断；
     * 另一种是猜到之后跟用户确认……这两种行为都合理，只是不同性格人可能采取的策略不一样。"
     *
     * 所以这里**只收三样**：哪件、多确定、凭哪句。
     * "该问还是该接"不进这里——那是她的性格，不是平台的默认值。
     * 校验只做格式（长度、数值夹到 0..1），不做内容判断：**它说的是哪件事，平台不替它裁决。**
     */
    const guessOf = (() => {
      const raw = (plan as { guess?: unknown }).guess
      if (raw === null || typeof raw !== 'object') return undefined
      const row = raw as { what?: unknown; confidence?: unknown; evidence?: unknown }
      const what = typeof row.what === 'string' ? row.what.trim().slice(0, 40) : ''
      if (what === '') return undefined
      const confidence = typeof row.confidence === 'number'
        ? Math.min(1, Math.max(0, row.confidence))
        : 0.3
      const evidence = typeof row.evidence === 'string' ? row.evidence.trim().slice(0, 60) : ''
      return { what, confidence, evidence }
    })()
    if (JSON.stringify(appearanceOf) === JSON.stringify(PLAIN_APPEARANCE)) {
      /** 它没给、或者给的全都认不出——留一条迹，别静默。 */
      console.log(`${config.prefix} officer.appearance-plain entity=${entityId}`)
    }
    /**
     * **把这一句里"定下来的事"写进事实库。**
     *
     * 2026-11-28 00:53 —— 写入通道一直有（`gateWrite` + `rememberBoth`），
     * 但门槛的五条正则把绝大部分话都拦了（`write=false score=0.00`），
     * 所以事实库永远是空的，她只能说"大概记得"。
     *
     * 现在改成：**LLM 抽（它认得出"答应了什么"），平台写（不问、不判）。**
     * 租户/用户跟 officer 查的时候同一套（`default` / `owner`），否则写进去也查不出来。
     */
    const factsNow = Array.isArray((plan as { facts?: unknown }).facts)
      ? ((plan as { facts?: unknown[] }).facts ?? [])
        .filter((item): item is string => typeof item === 'string' && item.trim().length >= 4)
        .map(item => item.trim().slice(0, 120)).slice(0, 3)
      : []
    if (factsNow.length > 0) {
      const provider = shopkeeperProvider()
      for (const fact of factsNow) {
        await provider?.remember({
          id: idOf('default', 'owner', 'fact', fact),
          tenantId: 'default', userHandle: 'owner', entityId,
          kind: 'fact', text: fact, at: Date.now(), importance: 0.7,
        } as never).catch(() => undefined)
      }
      console.log(`${config.prefix} memory.fact entity=${entityId} n=${factsNow.length}`
        + ` text=${factsNow.join(' | ').slice(0, 120)}`)
    }
    const ents = Array.isArray(plan.ents)
      ? plan.ents.filter((item): item is string => typeof item === 'string' && item.trim().length >= 2)
        .map(item => item.trim().slice(0, 16)).slice(0, 4)
      : []
    /**
     * **第六路：它说要查外面什么。**
     *
     * 平台自己调不了 `web_search`（那是宿主挂在会话上的内置工具），
     * 所以这里**只下指令**：把"这轮先查这几样"写进她面前的证据块，
     * 由她自己去调。决定权在取证官，动作在主模型——各归各位。
     */
    /** 策略里那几步（宽→窄），**执行顺序就是它给的顺序**。 */
    const strategySteps = (() => {
      const raw = plan.strategy as { steps?: unknown } | undefined
      const rows = Array.isArray(raw?.steps) ? raw.steps : []
      return rows
        .filter((row): row is { channel?: unknown; query?: unknown; mode?: unknown; kind?: unknown } =>
          typeof row === 'object' && row !== null)
        .map(row => ({
          channel: String(row.channel ?? 'memory'),
          kind: String(row.kind ?? 'semantic'),
          mode: String(row.mode ?? ''),
          query: String(row.query ?? '').trim().slice(0, 80),
        }))
        .filter(step => step.query !== '' || step.kind === 'entities' || step.kind === 'beliefs' || step.kind === 'history')
        .slice(0, 3)
    })()
    if (strategySteps.length > 0) {
      const goal = String((plan.strategy as { goal?: unknown }).goal ?? '').slice(0, 40)
      console.log(`${config.prefix} officer.strategy entity=${entityId} goal="${goal}" steps=${strategySteps.map(step => `${step.channel}:${step.query}`).join(' → ')}`)
    }
    const webFromStrategy = strategySteps.filter(step => step.channel === 'web').map(step => step.query)
    const webQueries = (webFromStrategy.length > 0
      ? webFromStrategy
      : Array.isArray(plan.web)
        ? plan.web
          .filter((row): row is { query?: unknown } => typeof row === 'object' && row !== null)
          .map(row => String(row.query ?? '').trim().slice(0, 60))
          .filter(query => query !== '')
        : [])
      .slice(0, 2)
    const webBlock = webQueries.length === 0
      ? ''
      : [
        '【这一轮你得先去查，查完再答（用 web_search）】',
        ...webQueries.map(query => `- ${query}`),
        '这几样我库里没有，翻记忆是白翻。查到的才算数；查不到就直说没查到，别编。',
      ].join('\n')
    if (webQueries.length > 0) {
      console.log(`${config.prefix} officer.web entity=${entityId} queries=${webQueries.join(' | ')}`)
    }
    /** 把"要查外面"这一段并进任何一条返回路径——**它不该因为记忆没查到就被丢掉**。 */
    const withWeb = (block: string): string => [webBlock, block].filter(part => part !== '').join('\n\n')

    /**
     * 校验它写的「她此刻」。
     * 挡两件事：越界（替她定该怎么办）和注水（编出数值里没有的现象）。
     */
    const nowText = (() => {
      const rawNow = typeof plan.now === 'string' ? plan.now.trim() : ''
      if (rawNow === '' || rawNow === '…') return ''
      /**
       * **四到六句，上限 520 字。**
       *
       * 2026-11-28 11:5x 老板："对于参数的解释翻译是谁干的？？？？她自己的 llm 还是你？？？？"
       *
       * 查了，原来是我：`bodyReadoutOf` 在平台里写了六十行 if-else，
       * 心率 62 就印"心跳平"、皮温 32.9 就印"手是凉的"——**那是我在替她感觉。**
       * 数字是事实，可"这算什么感觉"只有她那颗脑子说了算。
       *
       * 现在改成：平台只给数（stateSheet），**翻译全交给记忆官**（它也是 LLM，
       * 而且它知道她是谁、这一个钟头在经历什么），`now` 就是翻译结果。
       * 所以上限从 260 放到 520——二十六项过一遍，两三句装不下。
       */
      if (rawNow.length > 520) { console.log(`${config.prefix} officer.now-too-long entity=${entityId} len=${rawNow.length}`); return '' }
      if (/(应该|必须|最好|赶紧|先去|该去|你得|不如)/.test(rawNow)) {
        console.log(`${config.prefix} officer.now-overstep entity=${entityId} text=${rawNow.slice(0, 50)}`)
        return ''
      }
      /**
       * **人称校验——输出侧兜底。改人称，不丢内容。**
       *
       * 前几层都在输入侧（视角锁定、称呼表、示例一致、人设第一人称），
       * 但只靠输入侧，模型仍会偶发滑出去：实测 13 轮里 2 轮滑成"你"。
       *
       * **原来这里是直接丢掉整段**，理由写的是"改写是替她动笔，比拒掉更糟"。
       * 老板 2026-12-13 21:08 判了："我觉得修正人称就好了。"
       *
       * 他说得对：**改人称不是替她动笔，是把她已经写下的那句话扶正。**
       * 20:55 那条就是反例——它写"屋里就她一个人，灯芯没剪，火苗矮下去。
       * 门闩还搭着，没推。手里没活，两手空着放在膝上"：内容正中，只是用了第三人称。
       * 丢掉之后她那一轮退回平台模板（"身上发黏"），跟"怕不怕"毫无关系。
       * 写得好的一句，不该因为一个字被扔。
       *
       * 换法（只动人称词，一个别的字都不改）：
       * - "她" → "我"：她在自己心里说话，不会用第三人称说自己。
       * - "你" → "他"：指对面那个人时她一贯用"他"（人设里写死了）。
       *
       * 换完还残留"她/你"（"她们""你们"换不干净）就照原样留着——
       * 那种句子本来就少见，**宁可句子糙一点，也不许把她的状态清空**。
       */
      const stray = /她/u.test(rawNow) ? '她' : (/你/u.test(rawNow) ? '你' : '')
      if (stray === '') return rawNow
      const fixed = fixPersonPov(rawNow, others)
      console.log(`${config.prefix} officer.now-pov-fixed entity=${entityId} stray=${stray}`
        + ` from=${rawNow.slice(0, 40)} to=${fixed.slice(0, 40)}`)
      return fixed
    })()
    if (nowText !== '') console.log(`${config.prefix} officer.now entity=${entityId} text=${nowText.slice(0, 80)}`)
    /**
     * **反向抽查：它有没有把数说反。只记，不拦。**
     *
     * 2026-11-28 12:0x 外部评审第 1 条：翻译权交给 LLM，换来了语境，
     * 也换来了输出波动——同一组数今天说"心里松快"，明天说"身上发空"。
     * 它建议加"反向护栏"（数值极低被翻成极高就打回重翻）。
     *
     * **我先不拦，只记。** 理由是分开两件不同的事：
     * - "心跳 62 是平静还是压抑"——那是解释，没有标准答案，拦就是我在替她判断；
     * - "饿 0.9 却写成不饿"——那是**说反了**，跟语境无关，可以判。
     *
     * 可现在样本太少（这个改动运行不到一小时）。先记半个月，
     * 看它到底多久说反一次、反成什么样，再决定要不要拿规则卡它。
     * **没有样本就写规则，规则就是我编的。**
     */
    if (nowText !== '') {
      const pick = (key: string): number => {
        const found = new RegExp(`${key}(\\d+(?:\\.\\d+)?)`).exec(stateSheet)
        return found === null ? 0 : Number(found[1])
      }
      const checks: readonly { key: string; at: number; deny: RegExp }[] = [
        { key: 'hunger', at: 0.7, deny: /不饿|没饿|不太饿/ },
        { key: 'thirst', at: 0.7, deny: /不渴|没渴|不太渴/ },
        { key: 'fatigue', at: 0.75, deny: /不困|不累|不疲/ },
        { key: 'bladder', at: 0.7, deny: /不憋|没有尿意/ },
      ]
      const flipped = checks.filter(row => pick(row.key) >= row.at && row.deny.test(nowText))
      if (flipped.length > 0) {
        console.log(`${config.prefix} officer.now-contra entity=${entityId}`
          + ` why=${flipped.map(row => `${row.key}${pick(row.key)}`).join(',')} text=${nowText.slice(0, 60)}`)
      }
    }

    /**
     * **"要不要查"先过一遍硬规则，再听它的判断。**
     *
     * 踩过（2026-11-24 21:2x）：这段原来写在 `need` 分支之后，
     * 于是它一句 `need:false` 就从这个函数**提前返回**了——
     * 规则根本没机会跑。**兜底必须站在判断前面。**
     */
    const pastCue = /(昨天|前天|上次|上回|那次|那天|以前|之前|记得|说过|答应|讲好|说好|提过)/
    const factCue = /(今天|现在|今晚|明天|天气|气温|新闻|最新|多少钱|价格|在哪|几点|汇率|股票|比赛|上映|谁是)/
    const forced = pastCue.test(text) || factCue.test(text)
    if (forced && plan.need !== true) {
      console.log(`${config.prefix} officer.force-need entity=${entityId} why=rule`
        + `(${pastCue.test(text) ? 'past' : 'fact'}) text=${text.slice(0, 30)}`)
    }
    const needNow = plan.need === true || forced

    if (needNow !== true) {
      /**
       * **他没问过去，但他提了东西——那也该想起来。**
       *
       * 踩过（2026-11-23 下午盘数据）：一整晚 `officer.recall` 只触发 **1 次**。
       * 因为判定条件写的是"他问到过去/还记得/上次/时间/人名"才算要翻，
       * 而人不是这样记事的：**听到一个熟悉的词，相关的事自己会浮上来**，
       * 哪怕对方问的是"这茶凉了吧"。
       *
       * 所以补一条：他没问过去、但这句话里有值得记的东西（`ents` 非空），
       * 就拿那些词去向量库碰一下。查到就用，查不到就当没这回事——
       * 只多一次向量查询，不增加元 LLM 的调用。
       */
      /**
       * **§49′：面对他时，哪怕寒暄、他这句话没要求查——也想起一件关于他的事。**
       *
       * 2026-12-18 实测：他说「今天雪好大啊」，officer 仍 `need=false`；平台 force-need 用原文去
       * 语义库捞回四句天气原话，没碰到他自述的那条（「我叫老张，做安全套件的，最近腰不太好」）。
       * 模型不一定点这道菜——平台兜底：**对着他，就翻一次他的 fact**（`userHandle=owner`、她的 entity）。
       * 注意 facts 是相似度捞的：「我叫 什么」这种用他自己的说法才过得了 0.45 门槛。
       */
      let aboutHimBlock = ''
      if (ownerSpeaking) {
        const provider = shopkeeperProvider()
        if (provider !== undefined) {
          const him = await provider.recall({
            tenantId: 'default', userHandle: 'owner', entityId, text: '我叫 什么', now: Date.now(), limit: 2,
          }).catch(() => [] as readonly { text: string }[])
          if (him.length > 0) {
            aboutHimBlock = ['【关于他（你自己想起来的）】', ...him.map(hit => `- 「${String(hit.text).slice(0, 60)}」`)].join('\n')
            console.log(`${config.prefix} officer.about-him entity=${entityId} hits=${him.length}`)
          }
        }
      }
      if (ents.length === 0) {
        return { block: withWeb(aboutHimBlock), ents, why: String(plan.why ?? ''), now: nowText, appearance: appearanceOf, guess: guessOf }
      }
      const probe = ents.slice(0, 3).join(' ')
      const hits = await semanticRecall(entityId, probe, 3, text).catch(() => [])
      console.log(`${config.prefix} officer.ents-recall entity=${entityId} ents=${ents.join(',')} hits=${hits.length}`)
      if (hits.length === 0) return { block: withWeb(aboutHimBlock), ents, why: String(plan.why ?? ''), now: nowText, appearance: appearanceOf, guess: guessOf }
      return {
        block: withWeb([
          aboutHimBlock,
          '【你想起的（他没问，可这几个字叫你想起点事）】',
          ...hits.map(hit => `- 「${String(hit.text).slice(0, 40)}」`),
        ].filter(part => part !== '').join('\n')),
        ents,
        why: String(plan.why ?? ''),
        now: nowText, appearance: appearanceOf, guess: guessOf,
      }
    }

    /**
     * **要查的几条路：策略优先，老格式兜底。**
     *
     * 策略是"宽→窄"有序的；老的 `recall` 是无序的几条。
     * 两条都收，但**顺序只在策略里存在**——这正是"一次猜错就全空"的解药。
     */
    const memorySteps = strategySteps.filter(step => step.channel !== 'web')
    /**
     * **它没给策略，就替它拼一套（但不替它决定"要不要查"）。**
     *
     * 踩过（2026-11-24 21:1x）：换了"输出策略"之后，模型常常还按老格式回
     * （`strategy` 空、`recall` 空），于是这一步又回到"什么都不查"。
     * 它说了 `need:true` 就说明**它认为该查**——那就由平台按"宽→窄"补两步：
     * 前 3 个词先宽查，全部词再窄查一次。**顺序和收手条件由代码保证，不靠它听话。**
     */
    const fallbackWords = [...text.replace(/[，。？！、,.?!~～]/g, ' ').split(/\s+/)]
      .map(word => word.trim())
      .filter(word => word.length >= 2
        && !/^(今天|昨天|刚才|上次|什么|怎么|我们|你们|他们|这个|那个|记得|还记|的吗|一下)$/.test(word))
    /**
     * **"要不要查"不能全交给它判。**
     *
     * 踩过（2026-11-24 21:1x）：换成策略输出之后，它常常回 `need:false`——
     * 一句"你上回说想看的那几路旧谱"它也判"不用查"，于是照样什么也没查。
     * **判断权在它，但判断错了要有人兜底。**
     *
     * 硬规则（先于它的判断）：
     * - 句子里有**过去的时间线索 + 记忆动词**（昨天/上回/记得/说过/答应）→ 必须查记忆
     * - 句子在问**此刻世界上的事**（今天/天气/新闻/多少钱/在哪）→ 必须查外面
     * 规则命中就强制 need，并在日志里写清"是规则逼的"，排查时一眼能看见。
     */
    const asked = memorySteps.length > 0
      ? memorySteps.map(step => ({ kind: step.kind, query: step.query }))
      : needNow && fallbackWords.length > 0
        ? [
          { kind: 'semantic', query: fallbackWords.slice(0, 3).join(' ') },
          { kind: 'semantic', query: fallbackWords.slice(0, 6).join(' ') },
        ]
        : Array.isArray(plan.recall)
        ? plan.recall.filter((row): row is { kind?: unknown; query?: unknown } => typeof row === 'object' && row !== null).slice(0, 2)
        : []
    /**
     * **每一步再配一条"退而求其次"的改写。**
     *
     * 猜错一次就没了，是查不到东西的常见原因：
     * "酒 带酒 桂花 黄酒 女儿红 昨天" 里有"昨天""桂花"这种会拉偏的词，
     * 去掉它们再查一次，命中率明显不同。**改写只做减法，不换概念。**
     */
    const expanded = asked.flatMap(row => {
      const query = String(row.query ?? '')
      const stripped = query.split(/\s+/)
        .filter(word => word !== '' && !/^(昨天|今天|刚才|上次|那天|记得|说好)$/.test(word))
        .join(' ')
      return stripped !== '' && stripped !== query
        ? [row, { ...row, query: stripped }]
        : [row]
    }).slice(0, 4)
    const parts: string[] = []
    for (const row of expanded) {
      const kind = String(row.kind ?? '')
      const query = String(row.query ?? '').slice(0, 80)
      /**
       * **没有 `recent` 这一路。**
       *
       * 踩过：记忆官每轮都把"刚才那几句"塞进记忆包，而那些话本来就在会话窗口里——
       * 等于把同一段话抄两遍给她。**窗口里有的，不该再从这里进。**
       * （她自己想按时间翻旧账，仍然可以调 `memory_recall` 的 `days`。）
       */
      if (kind === 'entities') {
        const ents2 = await entitiesOf(entityId, 5).catch(() => [])
        if (ents2.length > 0) parts.push(`【你提过的】${ents2.map(e => `${e.name}(${e.times})`).join('、')}`)
      } else if (kind === 'beliefs') {
        const beliefs = await beliefAbout(entityId, OWNER, 3).catch(() => [])
        const past = await beliefHistory(entityId, OWNER, 1).catch(() => [])
        if (beliefs.length > 0) parts.push(`【你心里关于他】${beliefs.map(b => `${b.content}(${b.confidence.toFixed(2)})`).join('；')}`)
        if (past.length > 0) parts.push(`【你以前想过】${past[0]?.content ?? ''}`)
      } else if (kind === 'history') {
        const path = await relationHistory(entityId, OWNER, 5).catch(() => [])
        /**
         * **同一条路走了两次，不是"记重了"，是两次真事——但要看得出来。**
         *
         * 2026-12-13 23:2x 老板贴出来的提示词里是：
         *   【你们走过的路】familiar→friction(你自己把气摆到明面上)；familiar→friction(你自己把气摆到明面上)
         * 一模一样两段，看着像重复写入。查了图库：两条时间不同（11-24 11:10 和 20:16），
         * **是真的又气了一回**——可它们长得一样，她读不出"这是两次"。
         *
         * 所以：给每一段标上日子；相邻且完全相同的（同一段里气了两回）只留最后一次——
         * 她要的是"我们走到过哪"，不是"我气过几次"的流水。
         */
        if (path.length > 0) {
          const dated = path.map(p => {
            const when = new Date(p.at)
            return `${String(when.getMonth() + 1)}-${String(when.getDate())} ${p.from}→${p.to}(${p.why.slice(0, 16)})`
          })
          const compact = dated.filter((line, index) => line !== dated[index - 1])
          parts.push(`【你们走过的路】${compact.join('；')}`)
        }
      } else if (kind === 'semantic') {
        /**
         * **它给了 semantic 却没给 query，就等于什么都没查。**
         *
         * 踩过（2026-11-24 20:05，王语嫣那轮）：`officer.query semantic=` 是空的，
         * 她问"昨天的事"，取证官也判了"要翻"，结果**查询词空着**，
         * 只能退回"最近几条"——于是她凭近因上下文说了句"我记得"，
         * 其实什么也没查到。**机制在跑，产出是空的**，这比不跑更坏。
         *
         * 兜底：先拿实体词，再拿他那句话里的实词（去停用词），拼一个查询。
         */
        /**
         * **兜底的查询词，先取他那句话，再取实体。**
         *
         * 踩过（2026-11-24 21:0x）：兜底时把 `ents` 放前面，而它给的实体是
         * "催眠曲/神州24/黄仁勋"——跟"昨天让你做什么"毫无关系，
         * 于是检索又跑偏，她照样答"你先说个头"。
         * **原话里的词才是他要说的那件事**；实体是辅助。
         */
        const words = [...text.replace(/[，。？！、,.?!~～]/g, ' ').split(/\s+/)]
          .map(word => word.trim())
          .filter(word => word.length >= 2
            && !/^(今天|昨天|刚才|什么|怎么|我们|你们|他们|这个|那个|记得|不知|还记|的吗|一下)$/.test(word))
        const fallback = query !== ''
          ? query
          : [...words.slice(0, 6), ...ents].join(' ').trim()
        if (fallback === '') continue
        if (query === '') console.log(`${config.prefix} officer.query-fallback entity=${entityId} q="${fallback.slice(0, 60)}"`)
        const useQuery = fallback.slice(0, 60)
        console.log(`${config.prefix} officer.query entity=${entityId} semantic="${useQuery}"`)
        const hits = await semanticRecall(entityId, useQuery, 4, text).catch(() => [])
        /**
         * **每条证据标上"谁说的"。**
         *
         * 踩过（2026-11-24 21:0x）：证据里混着他说的"下次我给你带点法国红葡萄酒"
         * 和她自己说的"想。……哪儿有酒"，一律写成「…」，她**分不出哪句是自己说过的**，
         * 于是宁愿答"我说不上来了"。
         * 人回忆时是分得清"我说过的"和"他说过的"的——这一栏必须带上。
         */
        if (hits.length > 0) {
          parts.push('【按意思找到的】' + hits.map(h =>
            `${h.role === 'user' ? '他说的' : '你说的'}：「${h.text.replace(/\s+/g, ' ').slice(0, 60)}」(${h.score.toFixed(2)})`,
          ).join('；'))
        }
        else console.log(`${config.prefix} officer.miss entity=${entityId} q="${useQuery.slice(0, 40)}"`)
        if (hits.length > 0) break
      } else if (kind === 'facts' && query !== '') {
        const provider = shopkeeperProvider()
        if (provider !== undefined) {
          const hits = await provider.recall({
            tenantId: 'default', userHandle: 'owner', entityId, text: query, now: Date.now(), limit: 3,
          }).catch(() => [] as readonly { text: string }[])
          if (hits.length > 0) parts.push(`【事实】${hits.map(h => h.text.slice(0, 50)).join('；')}`)
        }
      }
    }
    const why = String(plan.why ?? '').slice(0, 40)
    if (parts.length === 0) {
      /**
       * **翻过、没翻着——但她得知道"是没翻着"，不是"没这回事"。**
       *
       * 踩过（2026-12-13）：黄蓉被问"刚才你是不是想跟我说什么"，她答
       * "咱俩才刚开口，我手上还没有跟你之前说过话的记录"——听着诚实，
       * 其实是**平台没告诉她账上究竟有没有**。
       *
       * 所以这里分两种话：
       * - 账上 0 条：什么都不加（本来就没有，说"我不记得你"反而更怪）；
       * - 账上有 N 条、这一句没勾出来：告诉她"有，但没想起来"。
       * 按她自己的底线，第二种该说"我记不清了"——那和"没发生过"是两回事。
       */
      const store = await memoryStoreCount(entityId)
      if (store > 0) {
        console.log(`${config.prefix} officer.dark entity=${entityId} store=${String(store)} q="${text.slice(0, 30)}"`)
        pulseHere('memory.recall', `该翻，翻空了：账上 ${String(store)} 条，这一句 0 条`, {
          entity: entityId,
          handle: 'owner',
          stage: 'officer',
          hits: 0,
          store,
          sticky: 0,
        })
        return {
          block: withWeb([
            '【翻过，没翻着】',
            `你那儿存着 ${String(store)} 件关于他的事，可这一句没勾上来。`,
            /**
             * **只陈述，不催促。**
             *
             * 上一版写的是"你手上本该有底"——那是责备，会把她推向"必须想起点什么"。
             * 她要的只是别把"翻不着"说成"没发生过"；至于接不接、怎么接，
             * 是她的判断，平台不催。
             */
            '翻不着就是翻不着。说"记不清"是可以的，别把它说成"没这回事"，也别现编一个填上。',
          ].join('\n')),
          ents,
          why,
          now: nowText,
          appearance: appearanceOf,
          guess: guessOf,
        }
      }
      return { block: withWeb(''), ents, why, now: nowText, appearance: appearanceOf, guess: guessOf }
    }
    console.log(`${config.prefix} officer.recall entity=${entityId} why=${why} kinds=${asked.map(row => String(row.kind ?? '')).join('+')} parts=${parts.length} ents=${ents.join(',') || '-'}`)
    /** 把查到的原文也打一行（只截前 160 字）：出问题时能立刻看出"查到了但没用上"还是"根本没查到"。 */
    /**
     * **日志压成一行。**
     *
     * 踩过（21:0x）：`parts` 里带换行，日志看起来只剩一句"「想。"，
     * 我据此判断"召回又坏了"——其实文档是"想。…（抓着你手腕没松）…哪儿有酒"。
     * **把多行文本塞进 console.log 会把排查的人骗过去。**
     */
    console.log(`${config.prefix} officer.pack entity=${entityId} text=${JSON.stringify(parts.join(' | ').slice(0, 300))}`)
    return {
      /**
       * **这一整块是给主模型的，通篇用"你"。**
       *
       * 踩过：里面的小标题原来写的是 `【她心里关于他】`『【她提过的】`
       * `【以前她想过】`——那是元 LLM 的视角。可这一段是**并进她的提示词**的，
       * 她读到"她心里关于他"要愣一下：谁是"她"？
       *
       * 跟判据六同一条：一份提示词里不能有两个主体。
       * 元 LLM 那份用"我"指她；给主模型这份用"你"指她。
       */
      /**
       * **翻得出来，不等于该接。**
       *
       * 2026-12-13 12:53，我在这里加过一句"别再说我记不起来了"——**那是错的，撤了。**
       *
       * 当时的经过：老板问"你还记得我上次跟你说的那件事吗"，她答"哪件？你先起个头"。
       * 我以为是"证据到了被她否掉"，其实是我问的话本身**指代悬空**——
       * "那件事"没有对象。人被人这么问，也是这句"哪件？"
       * （老板原话："人跟人之间有时候会被一些莫名其妙的问话弄的丈二和尚摸不到头脑。翻得出来并不一定就是理想状态。"）
       *
       * 而翻回来的那四条（"舒服""改天再说吧""呼噜"）**根本不是那件事**。
       * 逼她"按这些接"，等于叫她拿不相干的话去凑——那就成了编，
       * 正好踩她自己的底线。**平台不许为了"看起来记性好"把她推去编。**
       *
       * 所以这一块只摆事实，不加一句"你必须接上"。
       */
      block: withWeb(['【你想起的（刚在心里翻过，不用跟他说你翻了）】', ...parts.map(part => `- ${part}`)].join('\n')),
      ents,
      why,
      now: nowText, appearance: appearanceOf, guess: guessOf,
    }
  }

  /**
   * **每轮请求前，把记忆摆到她脚边。**
   *
   * 这是照内核 `packages/context/time-context` 的范式做的：它监听 `agent/pre-step`，
   * 在 `decision.messages` 后面追加一条带 source 的 user message——**durable、可追溯、
   * 有刷新间隔**，而不是"塞进 system prompt 每次重拼"。
   *
   * 为什么必须这么干：之前她记不记得住，全看她自己愿不愿意调 `memory_recall`——
   * 人不这么记事。相关的东西自己会浮上来，才是记忆。
   *
   * 注入什么（只三样，都很短）：
   * 1. 她提过次数最多的人和东西（这些不在对话窗口里，窗口滑走就没了）
   * 2. 她心里关于老板的念头（信念，带把握）
   * 3. 她最近知道的一条世事（世界模型）
   *
   * **不注入"最近说过的话"**——那本来就在会话窗口里，再塞一遍只是噪音。
   */
  const briefAt = new Map<string, number>()
  const BRIEF_GAP_MS = 120_000
  /**
   * 她自己浮上来的念头——**只留别处没有的**。
   *
   * 瘦身原因（2026-11-22 晚）：这一段原来有六类内容，其中三类跟别处完全重复：
   * - 「你知道的」= `knownBlock` 已经说了同一件事
   * - 「你这个调子以前说过」= `selfStateText` 已经在诊断她的口癖
   * - 「你提到过：妲己（22 次）」= 噪音。她不需要知道自己提过自己几次
   *
   * 留着的是三样：心里关于他的念头、被她自己推翻的旧念头、你们这条路怎么走过来的。
   * 这三样别处都没有，而且都不是"统计"，是"她自己的判断"。
   *
   * 用户那天说了一句要紧的话：**条条框框太多，她不是被塑造，是在被管理。**
   * 每加一段都要问：这一段别处有没有？没有它她会错什么？
   */
  const memoryBrief = async (entityId: string): Promise<string> => {
    if (!graphReady()) return ''
    const [beliefs, pastBeliefs] = await Promise.all([
      beliefAbout(entityId, OWNER, 3).catch(() => []),
      /** 被她自己推翻了的那条——"我以前是这么想的"，留着才算成长。 */
      beliefHistory(entityId, OWNER, 1).catch(() => []),
    ])
    const lines: string[] = []
    if (beliefs.length > 0) lines.push(`- 你心里关于他：${beliefs.map(row => `${row.content}（把握 ${row.confidence.toFixed(2)}）`).join('；')}`)
    if (pastBeliefs.length > 0) lines.push(`- 你以前是这么想的：${pastBeliefs[0]?.content ?? ''}（后来你自己改了主意）`)
    /**
     * **你们怎么走到今天这一步的。**
     *
     * 不是"现在是摩擦"，是"从熟到摩擦，因为那一句"。人记得的是这条路，不是那个点。
     */
    const path = await relationHistory(entityId, OWNER, 5).catch(() => [])
    if (path.length > 0) {
      const steps = path.map(row => {
        const clock = new Date(row.at)
        return `${String(clock.getMonth() + 1)}/${String(clock.getDate())} ${row.from}→${row.to}（${row.why.slice(0, 24)}）`
      })
      lines.push(`- 你们这条路走过：${steps.join('；')}`)
    }
    if (lines.length === 0) return ''
    return ['【心里浮上来的（没人在问你，你自己想到的）】', ...lines].join('\n')
  }

  /** 这个身体是不是我们的陪伴型（钩子是全局的，别去管别人的请求）。 */
  const companionOf = async (agentId: string): Promise<string | undefined> => {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    const own = rows.find(row => row.sessionId === agentId && row.purpose === 'companion')
    if (own !== undefined) return own.name
    const seg = rows.find(row => row.purpose === 'companion'
      && Object.values((row as { pairSessions?: Record<string, string> }).pairSessions ?? {}).includes(agentId))
    return seg?.name
  }

  /**
   * 内核给的钩子：每次请求模型之前。
   *
   * 挂在这里而不是 system prompt 里，是因为 system prompt 只在建身体时设一次
   * （`ensureExpert` 那一步），而这一步**每一轮都跑**。
   */
  /**
   * 类型说明：`agent/pre-step` 是内核 `@deepseek-ai/dsh-agent` 声明的事件，
   * 这个插件只依赖 `dsh-llm`（没装 agent 包），所以 TS 的 `Events` 里看不到它。
   * 运行时照常派发——这里用一次显式断言，别为了类型去多装一个包。
   */
  const agentBus = ctx as unknown as {
    on(name: string, listener: (...args: never[]) => Promise<unknown>, options?: { prepend?: boolean }): () => void
  }
  agentBus.on('agent/pre-step', async (
    { agent }: { agent: { id: string } },
    next: () => Promise<{ kind: string; messages?: readonly unknown[] }>,
  ) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    try {
      const entityId = await companionOf(agent.id)
      if (entityId === undefined) return decision
      const now = Date.now()
      /**
       * **这里什么都不注入。**
       *
       * 根因查清了：`agent/pre-step` 返回的 `messages` 是"本步准予进入的消息"，
       * 宿主会把它们**写进会话**（`runtime-types.ts` 里 `PreStepDecision.messages: UserMessage[]`）。
       * 也就是说 pre-step 不是"临时上下文"的通道，它是"插一条用户消息"的通道。
       * 加 `form: 'snapshot'` 也挡不住——那是给别的消费者看的标记。
       *
       * 那一场 66 条 user 里 19 条是我注入的，占 29%。她的历史被我自己篡改了。
       *
       * 所以：记忆简报改走 `expert/say` 的 system prompt（和 lifeBlock 一起），
       * 那里不进历史。这一处只留一行日志。
       */
      const last = briefAt.get(agent.id) ?? 0
      if (now - last < BRIEF_GAP_MS) return decision
      const text = await memoryBrief(entityId).catch(() => '')
      if (text === '') return decision
      briefAt.set(agent.id, now)
      console.log(`${config.prefix} memory.brief entity=${entityId} chars=${text.length} mode=skipped-pre-step`)
      return decision
    } catch {
      return decision
    }
  }, { prepend: true } as never)

  /**
   * 记忆检索做成**它自己的手**（`memory_recall`），而不是我们替它搜。
   *
   * 为什么不用正则/分类器判意图：一句话要的是"回忆"还是"发问"，字面几乎一样
   * （"你还记得我是做什么的" vs "我是做什么的"），正则必翻车——上一版就被
   * "我是做"骗过，把问话记成了身份事实。
   * 为什么不再单独调一次模型分类：多一次延迟、多一份钱，而且同一句话两次分类
   * 可能不一样；更关键的是——"他这句话想得到什么"本来就是眼前这个模型最擅长的事，
   * 拆出去让第二套逻辑猜，等于平台替模型做判断。
   *
   * 所以：**它想要，就自己伸手**。平台只保证这只手好用、返回的卡有分量。
   */
  const offMemoryRecallTool = toolsFace === undefined ? (): void => {} : toolsFace.register({
    name: 'memory_recall',
    description: '想想你记得的关于他的事。拿不准某件事、或要引用以前的细节时用——'
      + '**结果是你自己心里的事，别把"我查过了"说出口**。'
      + '两种查法：①给 query（用你自己的话）按内容找；②只记得大概时间、想不起原话时给 days，按时间翻最近那几天的事。'
      + '返回带分量的事实卡（内容＋类型＋多久以前＋提过几次＋当时语气）。'
      + '不确定就不要编——先查，查不到就说记不清。',
    parameters: {
      query: { type: 'string', required: true, description: '你要找的是什么（用你自己的话，比如"换工作"、"称呼"）。' },
      kinds: {
        type: 'array',
        description: '只找某几类：fact（事实）、preference（偏好）、episode（他讲过的事）。不填就是全找。',
        items: { type: 'string' },
      },
      days: {
        type: 'number',
        description: '只记得大概时间、想不起原话时用：翻最近多少天的事（按时间倒序）。给了它就不按字面找。',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['cards'],
        properties: { cards: { type: 'array', items: { type: 'string' } } },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { cards?: readonly string[] }
        const cards = row.cards ?? []
        return [{ type: 'text', text: cards.length === 0 ? '（没查到）' : cards.join('\n') }]
      },
    },
    async execute(args: unknown, exec?: unknown): Promise<unknown> {
      const input = (args ?? {}) as { query?: string; kinds?: readonly string[]; days?: number }
      const queryText = (input.query ?? '').trim()
      const days = typeof input.days === 'number' && input.days > 0 ? input.days : undefined
      if (queryText === '' && days === undefined) throw new Error('query 和 days 至少给一个：说清你要找什么')
      const agent = (exec as { agent?: { id?: string; session?: { header?: { id?: string }; id?: string } } } | undefined)?.agent
      const agentId = String(agent?.id ?? '')
      /**
       * 谁是"在场的人"：从会话句柄反查 `实体::老板`。
       * 查不到就不查——**宁可说记不清，也不去翻别人的记忆**。
       */
      const talker = await whoIsTalking(agentId)
      if (talker === undefined) throw new Error('现在认不出来你是谁，先别翻记忆')
      const entityId = talker.entityId
      const userHandle = talker.userHandle
      const sessionId = agent?.session?.header?.id ?? agent?.session?.id
      /**
       * **记忆库的租户，跟 trace 的租户不是同一个东西**（2026-12-13 修）。
       *
       * 写入侧走 `tenantOfExpert`：档案里没有 `tenantId` → 落 `default`。
       * 查询侧原来走 `tenantOf(sessionId)`，而 traceContext 把这个会话归到
       * `dept-a` —— 拿着 `dept-a` 去翻 `default` 的账，**永远 hits=0**。
       *
       * 踩过的样子最坑：手也在、也真的伸手了、tool-audit 还写 `outcome=ok`，
       * 就是一条也捞不回来，然后它老老实实说"我记忆里没有"。
       *
       * 这里跟写入对齐。真要支持多租户，得给 `ExpertRecord` 补一个 `tenantId`，
       * 让写入和查询都读档案里那一个值——而不是各自去问运行时。
       * `sessionId` 留着打日志用。
       */
      const tenantId = 'default'
      void sessionId
      /**
       * **这只手自己也要留一笔。**
       *
       * 预召回那一笔在 say 里；这里记的是"它主动伸手"——两种都要有，
       * 不然"它到底有没有自己去查"永远只能靠猜。`exactRan` 单列一个布尔：
       * 精确库捞回 0 条和压根没跑，是两种病，不能混。
       */
      const noteRecall = async (stage: string, hits: number, graph = 0, exactRan = false): Promise<void> => {
        const prov = shopkeeperProvider()
        const rows = prov?.snapshot === undefined ? [] : await prov.snapshot().catch(() => [])
        const store = rows.filter(row => row.entityId === entityId).length
        pulseHere(
          'memory.recall',
          `它伸手查记忆（${stage}）：捞回 ${String(hits)} 条 · 库里 ${String(store)} 条`,
          { entity: entityId, handle: userHandle, tenantId, stage, hits, store, graph, exactRan },
        )
      }

      /**
       * **三个库，分工不同。**
       *
       * | 她问的是 | 去哪儿查 | 为什么 |
       * |---|---|---|
       * | 我们聊过什么 / 提过谁 / 你心里怎么想他 | **图**（Neo4j） | 关系与轨迹，字面匹配给不了 |
       * | 上次那个事，我也说不清 | **联想**（mem-neural） | 余弦 + 时间衰减，专治"说不清" |
       * | 他叫什么 / 做什么 / 喜欢什么 | **精确**（mem-sqlite） | 事实卡，不能错 |
       *
       * 顺序不是拍脑袋：**图最具体（她自己走过），联想最模糊（说不清也能找），
       * 精确兜底**。哪一层有货就用哪一层；都没有才说记不清。
       */
      /** 按时间翻出来的图卡先收着——**精确库还没翻，不能在这里掉头**。 */
      const timeCards: string[] = []
      if (days !== undefined) {
        /** 按时间翻：先看图的最近话，再让精确库按天补齐。 */
        const wordsNow = await recentWords(entityId, undefined, 8).catch(() => [])
        if (wordsNow.length > 0) {
          const lines = wordsNow.slice(0, 6).map(row => {
            const clock = new Date(row.at)
            return `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} ${row.role === 'user' ? '他' : '你'}：${row.text.slice(0, 60)}`
          })
          console.log(`${config.prefix} memory.recall-graph entity=${entityId} by=time words=${wordsNow.length}`)
          /**
           * 踩过（2026-12-13）：它按"最近 7 天"翻，图里有八句搜索记录，
           * 这一句就直接 return 了——**写进 sqlite 的三条规矩一次都没被翻到**，
           * 于是它答"我记忆里没有这三条"。图记的是"说过什么话"，
           * 精确库记的是"定过什么事"，按时间翻的时候两个都要给。
           */
          timeCards.push(`【你最近说过的（按时间翻的）】\n${lines.join('\n')}`)
        }
      }
      const graphCards: string[] = []
      if (graphReady() && days === undefined) {
        const [words, ents, beliefs] = await Promise.all([
          recentWords(entityId, undefined, 6).catch(() => []),
          entitiesOf(entityId, 6).catch(() => []),
          userHandle === 'owner' ? beliefAbout(entityId, 'owner', 4).catch(() => []) : Promise.resolve([]),
        ])
        const cards: string[] = []
        if (words.length > 0) {
          const byTime = [...words].sort((left, right) => right.at - left.at)
          const lines = byTime.slice(0, 4).map(row => {
            const clock = new Date(row.at)
            return `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} ${row.role === 'user' ? '他' : '你'}：${row.text.slice(0, 60)}`
          })
          cards.push(`【你们最近说过的】\n${lines.join('\n')}`)
        }
        if (ents.length > 0) {
          cards.push(`【你提过的人与东西】\n${ents.map(row => `- ${row.name}（提过 ${row.times} 次）`).join('\n')}`)
        }
        if (beliefs.length > 0) {
          cards.push(`【你心里关于他的念头】\n${beliefs.map(row => `- ${row.content}（把握 ${row.confidence.toFixed(2)}）`).join('\n')}`)
        }
        if (cards.length > 0) {
          console.log(`${config.prefix} memory.recall-graph entity=${entityId} words=${words.length} ents=${ents.length} beliefs=${beliefs.length}`)
          /** **不再命中即返回**：图的"最近/提过谁"跟向量的"按意思"是两回事，得一起给她。 */
          graphCards.push(...cards)
        }
      }
      /**
       * **按意思找——这才是模糊记忆。**
       *
       * 用 `bge-m3` 算查询向量，拿 Neo4j 的向量索引按余弦找她说过的话。
       * 字面一个字都不重合也能命中："上次那个让我发愁的事" ↔ "下周要出差三天，项目收尾"。
       *
       * 之前这里是 mem-neural（哈希桶向量）——那只是**字面**相近，不是语义。
       * 换成真 embedding 之后，这一层才算真的"模糊"。
       */
      if (graphReady() && days === undefined) {
        const hits = await semanticRecall(entityId, queryText, 6).catch(() => [])
        if (hits.length > 0) {
          const lines = hits.map(row => {
            const clock = new Date(row.at)
            return `- ${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')} ${row.role === 'user' ? '他' : '你'}：${row.text.slice(0, 70)}（相似 ${row.score.toFixed(2)}）`
          })
          console.log(`${config.prefix} memory.recall-vector entity=${entityId} hits=${hits.length} top=${hits[0]?.score.toFixed(2)} q=${queryText.slice(0, 20)}`)
          graphCards.push(`【按意思找出来的（字面不一定像）】\n${lines.join('\n')}`)
        }
      }
      /**
       * **图和向量有货，不等于精确库没货——这里原来直接掉头了。**
       *
       * 踩过（2026-12-13，给侦察兵补记忆那天）：它刚记下的三条规矩就躺在
       * sqlite 里，它却答"凭记忆背不出来"。日志一行就露了：
       *   `memory.recall-graph entity=侦察兵 words=6 ents=6`
       * 图里只要有六句最近的话，这里就 return——**精确事实一次都没被查过**。
       *
       * 司墨那 669 条事实卡是同一个病：只要图里有话，它就永远"想不起"
       * 人名、设定、谁退过股。事实卡是"不能错"的那一层，不能排在图后面等着。
       *
       * 现在：图卡先收着，继续往下查，最后合并。
       */
      const provider = shopkeeperProvider()
      if (provider === undefined) return { cards: [...timeCards, ...graphCards] }
      const pad = persona.peekPersona(agentId)?.pad
      /**
       * **按时间翻**：人回忆"上周三那件事"，靠的是时间锚点，不是关键词。
       *
       * 实测：她伸手查了，查询词也合理（"上周三发生的事"），但字面重叠只有 0.33，
       * 被 gate 卡掉，hits=0——不是她记性差，是这只手只会按字面找。
       * 所以补一条路：给天数，就按写下的时间倒序翻，不经过相似度门槛。
       */
      if (days !== undefined && provider.snapshot !== undefined) {
        const snapshot = await provider.snapshot().catch(() => [])
        const since = Date.now() - days * 86_400_000
        const rows = snapshot
          .filter(row => row.tenantId === tenantId && row.userHandle === userHandle && row.entityId === entityId)
          .filter(row => row.archivedAt === undefined)
          .filter(row => typeof row.at === 'number' && row.at >= since)
          .filter(row => input.kinds === undefined ? true : input.kinds.includes(row.kind))
          .sort((left, right) => Number(right.at) - Number(left.at))
          .slice(0, 8)
        const nowCard = Date.now()
        const cards = rows.map(row => memoryCard(row as unknown as Parameters<typeof memoryCard>[0], nowCard))
        console.log(`${config.prefix} memory.recall-by-time entity=${entityId} days=${days} hits=${cards.length} graph=${timeCards.length}`)
        await noteRecall('by-time', cards.length, timeCards.length, true)
        return { cards: [...timeCards, ...cards] }
      }
      const recalled = await runRecallFlow({
        provider: provider as unknown as Parameters<typeof runRecallFlow>[0]['provider'],
        query: {
          tenantId, userHandle, entityId, text: queryText,
          ...input.kinds === undefined ? {} : { kinds: input.kinds as never },
        },
        pad,
        now: Date.now(),
        limit: 8,
      })
      const now = Date.now()
      const cards = recalled.hits.map(hit => memoryCard(hit as unknown as Parameters<typeof memoryCard>[0], now))
      console.log(`${config.prefix} memory.recall-tool entity=${entityId} q=${queryText.slice(0, 24)} hits=${cards.length} graph=${graphCards.length}`)
      await noteRecall('by-query', cards.length, graphCards.length, true)
      return { cards: [...graphCards, ...cards] }
    },
  })

  const readEntitySessions = async (): Promise<Record<string, string>> => {
    try { return JSON.parse(await readFile(ENTITY_SESSIONS_PATH, 'utf8')) as Record<string, string> } catch { return {} }
  }
  const writeEntitySessions = async (rows: Record<string, string>): Promise<void> => {
    await mkdir(dirname(ENTITY_SESSIONS_PATH), { recursive: true })
    await writeFile(ENTITY_SESSIONS_PATH, JSON.stringify(rows, null, 2), 'utf8')
  }

  /**
   * 兵器架：这台机器**现在真的装了**哪些工具，一件一件摆出来。
   *
   * 为什么不写死一张单子：武器是宿主的能力，不是我们的常量。写死就一定会腐——
   * 宿主加一件、删一件，我们的界面还在卖旧货，出货时当场失败。
   * 所以这份清单**每次请求都从运行时读**（未收窄的宿主会话那一份），
   * 版本升级会自己跟着变。
   *
   * 两类用户走两条路：
   * - 普通用户看能力包（七个，说人话、要商量的是"能不能上网"）；
   * - 高级用户看这张表（每件工具、风险、归属），逐件勾。**同一个授权通道**
   *   （`grantTools` 的两拨逻辑），所以选法和装法是同一件事。
   */
  /**
   * 挂在后厂墙上的单子：鲁班开出去的定制单（未结）。
   * 2026-12-15 15:35 P0：订单→装配线的桥——装配线能看到单子、按单开工。
   */
  /**
   * 鲁班设置（2026-12-15 16:30）：权限（手面/工具开关）、模型通道，界面随时改。
   * GET：当前状态；POST：mode / disabled / provider / model 任给其一。
   */
  const offWorkshopSettings = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/workshop/settings',
    handler: async (req, res) => {
      if (req.method === 'POST') {
        let body: { mode?: unknown; disabled?: unknown; provider?: unknown; model?: unknown }
        try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
        if (typeof body.mode === 'string') await setWorkshopMode(body.mode)
        if (Array.isArray(body.disabled)) {
          const out = await setTune(body.disabled.filter((x): x is string => typeof x === 'string'))
          if (!out.ok) { sendJson(res, 400, { ok: false, error: out.error ?? 'tune-rejected' }); return }
        }
        if (typeof body.provider === 'string' || typeof body.model === 'string') {
          await setRuntimeModel({
            ...typeof body.provider === 'string' && body.provider.trim() !== '' ? { provider: body.provider } : {},
            ...typeof body.model === 'string' && body.model.trim() !== '' ? { model: body.model } : {},
          })
        }
        console.log(`${config.prefix} workshop.settings updated mode=${readWorkshopModeSync()} model=${JSON.stringify(currentModel())}`)
      }
      const mode = readWorkshopModeSync()
      const tune = readTuneSync()
      const shop = entityById('shopkeeper')
      const allTools = [...TUNE_MANDATORY, ...TUNE_ALLOWED]
      sendJson(res, 200, {
        ok: true,
        mode,
        tools: allTools.map(name => ({
          name,
          locked: (TUNE_MANDATORY as readonly string[]).includes(name),
          allowed: (TUNE_MANDATORY as readonly string[]).includes(name) || mode === 'inner',
          enabled: !tune.disabled.includes(name) && ((TUNE_MANDATORY as readonly string[]).includes(name) || mode === 'inner'),
          visible: shop?.tools.includes(name) === true,
        })),
        disabled: tune.disabled,
        model: currentModel(),
        providers: ['deepseek-official'],
        models: ['deepseek-flash', 'deepseek-v4-pro'],
      })
    },
  })
  ctx.effect(() => () => offWorkshopSettings())

  /** 鲁班手面开关（P4，2026-12-15 15:52）：店面 / 里间（显式，按意图不自动切）。 */
  const offWorkshopMode = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/workshop/mode',
    handler: async (req, res) => {
      if (req.method === 'POST') {
        let body: { mode?: unknown }
        try { body = await readJson(req) as { mode?: unknown } } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
        const next = await setWorkshopMode(typeof body.mode === 'string' ? body.mode : 'store')
        console.log(`${config.prefix} workshop.mode -> ${next.mode}`)
        sendJson(res, 200, next)
        return
      }
      sendJson(res, 200, { ok: true, mode: readWorkshopModeSync() })
    },
  })
  ctx.effect(() => () => offWorkshopMode())

  /** 里间规格草稿列表（P1）：只读，给界面/检查用。 */
  const offFactoryDrafts = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/drafts',
    handler: async (_req, res) => {
      const drafts = await readDrafts().catch(() => [])
      sendJson(res, 200, { ok: true, drafts })
    },
  })
  ctx.effect(() => () => offFactoryDrafts())

  const offFactoryOrders = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/orders',
    handler: async (_req, res) => {
      const now = Date.now()
      const rows = (await readOrders().catch(() => [])).filter(row => row.status !== 'done')
      sendJson(res, 200, {
        ok: true,
        orders: rows.slice().reverse().map(row => ({
          id: row.id, want: row.want, must: row.must ?? [],
          status: row.status, at: row.at,
          hours: Math.round(((now - row.at) / 3_600_000) * 10) / 10,
        })),
      })
    },
  })
  ctx.effect(() => () => offFactoryOrders())

  const offFactoryTools = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/tools',
    handler: async (_req, res) => {
      const face = optionalService<{
        definitions(scope?: unknown): readonly { name: string; description?: string }[]
      }>(ctx, 'tools')
      const hostScope = hostScopeNow()
      const names = face === undefined ? [] : toolDefs(face, hostScope).map(tool => tool.name)
      if (hostScope === undefined) {
        /**
         * 没有宿主会话就看不到内置工具（只有插件注册的那十几件）。
         * 这时**如实说**：清单不全，别拿它冒充完整。
         */
        console.log(`${config.prefix} tools.no-host-scope count=${names.length}`)
      }

      /** 一件工具属于哪个能力包（反向查）。 */
      const packOf = (tool: string): string | undefined => HAND_PACKS.find(pack => pack.tools.includes(tool))?.id
      /**
       * 风险：不是猜的，是按"它能让 agent 改变什么"分三档。
       * - high：能改系统、能跑任意命令、能装东西；
       * - medium：能读写外部内容、能派活、能记；
       * - low：只读或只影响自己的上下文。
       */
      const RISK: Readonly<Record<string, 'low' | 'medium' | 'high'>> = {
        bash: 'high', plugin_manager: 'high', write: 'high', edit: 'high', workflow: 'high',
        subagent: 'high', subagent_fork: 'high', interrupt_agent: 'high', exit_plan_mode: 'high',
        read: 'low', glob: 'low', grep: 'low', todo_write: 'low', working_directory: 'low',
        get_goal: 'low', list_agents: 'low', list_subagent_models: 'low', job_list: 'low', job_output: 'low',
        web_search: 'medium', web_fetch: 'medium', read_image: 'medium', present: 'medium',
        send_message: 'medium', wait_agent: 'medium', ask_user_question: 'medium',
        skill: 'medium', create_goal: 'medium', update_goal: 'medium', job_kill: 'medium',
        schedule_create: 'medium', schedule_edit: 'medium', schedule_view: 'low', schedule_list: 'low',
      }
      const table = [
        ['working_directory', '看 / 切换当前工作目录（不读不写）'],
        ['read', '读一个文本文件（带行号）'],
        ['write', '写文件（会覆盖）'],
        ['edit', '按片段改文件'],
        ['glob', '按文件名找文件'],
        ['grep', '在文件里搜内容'],
        ['bash', '在这台机器上执行命令——最危险的一件'],
        ['web_search', '上网搜'],
        ['web_fetch', '打开一个网页读内容'],
        ['read_image', '看一张图片'],
        ['skill', '调用已经装好的技能（招式）'],
        ['todo_write', '给自己列待办'],
        ['present', '把内容摆到界面上给人看'],
        ['ask_user_question', '停下来问他一句，等回答'],
        ['get_goal', '看当前目标'],
        ['create_goal', '立一个长期目标'],
        ['update_goal', '改目标进度'],
        ['subagent', '派一个子 agent 去办事'],
        ['subagent_fork', '复制自己派一个分身'],
        ['list_agents', '看有哪些下属'],
        ['wait_agent', '等下属办完'],
        ['send_message', '给另一个人发消息'],
        ['interrupt_agent', '打断下属'],
        ['list_subagent_models', '看能给下属选哪些模型'],
        ['job_output', '看后台任务的输出'],
        ['job_list', '看后台任务'],
        ['job_kill', '杀掉后台任务'],
        ['workflow', '跑一条写死的流程'],
        ['plugin_manager', '装/卸插件——等于改这套系统'],
        ['exit_plan_mode', '退出计划模式'],
        ['schedule_create', '建定时任务'],
        ['schedule_list', '看定时任务'],
        ['schedule_view', '看一条定时任务'],
        ['schedule_edit', '改定时任务'],
        ['team_task_create', '开任务'], ['team_task_list', '看任务'], ['team_task_get', '查任务细节'],
        ['team_task_update', '改任务状态'],
        ['shop_point', '把人指到店里的某处'], ['shop_order', '开单'], ['shop_order_list', '查单'],
        ['shop_order_update', '改单'], ['shop_quote', '报价'], ['staff_hire', '请人'],
        ['entity_handoff', '把人带到另一位同事那里'],
      ] as const
      const zh = new Map<string, string>(table.map(row => [row[0], row[1]] as [string, string]))
      const describe = (name: string): string => zh.get(name) ?? (CAPABILITY as Readonly<Record<string, string>>)[name] ?? '（没有中文说明）'

      const tools = names.map(name => {
        const pack = packOf(name)
        return {
          name,
          means: describe(name),
          pack: pack ?? null,
          risk: RISK[name] ?? 'medium',
          /** 归在某个包里的，普通用户在包里就已经能选到；这里给高级用户逐件调。 */
          inPack: pack !== undefined,
        }
      }).sort((a, b) => {
        const order = { high: 0, medium: 1, low: 2 } as const
        return order[a.risk] - order[b.risk] || a.name.localeCompare(b.name)
      })

      sendJson(res, 200, {
        ok: true,
        /** 这份清单是不是完整的（没读到宿主会话时只有插件工具）。 */
        complete: hostAgentForTools !== undefined,
        count: tools.length,
        tools,
        packs: HAND_PACKS.map(pack => ({ id: pack.id, label: pack.label, tools: pack.tools })),
      })
    },
  })

  /**
   * 他的出厂设置：这个人**出厂时长什么样**，一层一层摆出来，只读。
   *
   * 为什么要有：点开鲁班，右侧热闹得很（店、厂、产线），唯独没有"他这个人"
   * ——能力几样、边界哪档、有没有武功，全看不见。造人的人看不到自己造的东西，
   * 就只能靠猜。
   *
   * 为什么只读：系统角色（鲁班、门客、团队）不在货架上，他是**系统的一部分**，
   * 改他等于改代码，得走提交与测试，不能在界面上改配置。
   * 老板自己造的专家则是"重造即修改"——所以标可改，但不给原地编辑的假按钮。
   */
  const offEntitySpec = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/spec',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://local')
      const entityId = (url.searchParams.get('entityId') ?? 'shopkeeper').trim()
      const user = (url.searchParams.get('user') ?? '').trim()

      const roleZh = (roleId: string): string =>
        roleId === 'admin' ? '我让他办就直接办'
          : roleId === 'operator' ? '每件危险事都问我'
            : roleId === 'viewer' ? '只准看，不准动' : roleId

      /** 一套层的骨架：没有内容的层也照样摆出来，写明"是什么状态"。 */
      const layer = (id: string, name: string, value: string, note: string): { id: string; name: string; value: string; note: string } =>
        ({ id, name, value, note })

      const fixed = entityById(entityId)
      const expertRow = fixed === undefined && entityId.startsWith('expert:')
        ? (await readRegistry()).find(row => row.name === entityId.slice('expert:'.length))
        : undefined

      if (fixed === undefined && expertRow === undefined) {
        sendJson(res, 404, { ok: false, error: 'entity-not-found' })
        return
      }

      const isExpert = expertRow !== undefined
      const name = fixed?.name ?? expertRow?.name ?? ''
      const tools = fixed?.tools ?? expertRow?.tools ?? []
      const roleId = isExpert ? (expertRow?.roleId ?? 'admin') : 'admin'
      const record = await resumes.of(entityId)

      /**
       * 身外：只报查得到的。办公室在编、班表条数、钱、履历。
       * 查不到就写"没有"，不填零冒充。
       */
      let employed: string | null = null
      try {
        const staff = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, { entityId?: string; kind?: string }[]>
        const mine = (Array.isArray(staff['office']) ? staff['office'] : []).find(row => row.entityId === entityId)
        if (mine !== undefined) employed = mine.kind === 'friend' ? '店里的朋友' : '店里在编'
        if (user !== '') {
          const hired = (Array.isArray(staff[user]) ? staff[user] : []).find(row => row.entityId === entityId)
          if (hired !== undefined) employed = hired.kind === 'friend' ? '你请来的朋友' : '你请来的雇员'
        }
      } catch { /* 没雇就是没雇 */ }

      sendJson(res, 200, {
        ok: true,
        entityId,
        name,
        /** 系统角色：出厂即定，改他要改代码。 */
        system: !isExpert,
        /**
         * 能不能在界面上改。
         *
         * 系统角色永远 false——不是"忘了做编辑功能"，是**不该有**：
         * 改鲁班就是改 `packs/shopkeeper.ts`，要走提交、测试、审核。
         * 专家 true，但改的方式是**重造一具**（同名替换），不是原地编辑。
         */
        editable: isExpert,
        editNote: isExpert
          ? '这个人是你造的：改他的方式是再出一具同名的，旧的自然被换掉。'
          : '他是系统的一部分：改他等于改代码，走提交与测试，不在界面上改。',
        layers: [
          layer('identity', '本体',
            name + (fixed?.kind === 'shopkeeper' ? '（作坊主人）' : fixed?.kind === 'team' ? '（团队）' : '')
              + (expertRow?.purpose === 'companion' ? ' · 陪人（有心跳，会自己判断该不该开口）' : ''),
            '名字与岗位，出厂即定'),
          layer('persona', '人设',
            isExpert ? String(expertRow?.persona ?? '').slice(0, 80) || '（出厂时没写下人设）' : '业务包写的：掌柜的灵魂、场合规矩、职责与禁令',
            isExpert ? '出厂那一刻写下的，之后不随对话变' : '来自 packs/shopkeeper.ts，不由界面生成'),
          /**
           * 手里到底有什么，要按**这个人实际被授予的**说。
           *
           * 踩过：设置卡显示她有 web_search/bash/开单（那是出厂记录里那串），
           * 她却说"我这儿没接上上网"——两处对不上，用户当然以为坏了。
           * 陪人型按设计只留记忆检索，卡上就得这么写。
           */
          layer('hands', '能力（兵器）',
            tools.length === 0 ? '只会说话' : tools.map(tool => CAPABILITY[tool] ?? tool).join(' · '),
            '基座授予的手，不是他自己的本事'),
          layer('skill', '武功', '还没有', '一门招式都没建：会用手的经验还没有地方放'),
          layer('boundary', '边界', roleZh(roleId), '动手前要不要先问你'),
          layer('memory', '记性', isExpert ? '按出厂时选的引擎' : '精确记忆（mem-sqlite）', '记得住事，不等于学会了做法'),
          layer('state', '状态', '情绪 + 困意（平台每轮自己算）', '累了会变短，心情差会变冷'),
          layer('world', '身外',
            [
              employed ?? '不在任何人的花名册里',
              `办成 ${record.done} · 返工 ${record.rework} · 被拦 ${record.denied} · 改过 ${record.updates}`,
            ].join('；'),
            '归谁 · 班表 · 钱 · 履历——用出来的，不是造出来的'),
        ],
      })
    },
  })

  /**
   * 身外：他在世上的位置——归谁、班表、钱、履历。
   *
   * 四样都是**事实**，不是评价：
   * - 归谁：花名册里那一行（雇员／朋友）；
   * - 班表：宿主任务表里排给他的班；
   * - 钱：家底（出厂给的，现在没有）、配额（老板给的硬上限，读真实快照）、
   *   赏金（干成事挣的）——**赏金现在恒为 0，因为还没有奖励机制**，如实写零；
   * - 履历：办成／返工／被拦／改过几次（来自 `resumes.json`）。
   *
   * 这里不判断"他表现好不好"。判断归老板，账本只记数得出来的事。
   */
  const offEntityWorld = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/world',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://local')
      const entityId = (url.searchParams.get('entityId') ?? '').trim()
      const user = (url.searchParams.get('user') ?? '').trim()
      if (entityId === '') { sendJson(res, 400, { ok: false, error: 'entityId-required' }); return }

      /** 归谁：只认这位老板的花名册，别人的关系不给他看。 */
      let owner: { kind: string; since: number } | null = null
      if (user !== '') {
        try {
          const all = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, { entityId?: string; kind?: string; since?: number }[]>
          const row = (Array.isArray(all[user]) ? all[user] : []).find(item => item.entityId === entityId)
          if (row !== undefined) owner = { kind: String(row.kind ?? ''), since: Number(row.since) || 0 }
        } catch { /* 没请就是没有，不编 */ }
      }

      /** 班表：他自己看到的那些班（按实体过滤）。 */
      let shifts: readonly { at: number; title: string }[] = []
      try {
        const schedule = optionalService<{
          list(): Promise<readonly { id?: string; title?: string; target?: { kind?: string; id?: string }; at?: number }[]>
        }>(ctx, 'schedule')
        const rows = (await schedule?.list()) ?? []
        shifts = rows
          .filter(row => row.target?.kind === 'session' && String(row.target.id ?? '') !== '')
          .map(row => ({ at: Number(row.at) || 0, title: String(row.title ?? '') }))
          .slice(0, 20)
      } catch { /* 没排班就是没有 */ }

      /**
       * 配额：读的是 tenant-budget 的真实快照。
       * 读不到就说 `null` —— **不拿 0 冒充"没额度"**，也不拿配置里的默认值冒充真实值。
       */
      let quota: { limit: number; used: number; unit: 'tokens' } | null = null
      try {
        const budget = optionalService<{ snapshot(): Promise<{ limit?: unknown; used?: unknown } | undefined> }>(ctx, 'tenantBudget')
        const snap = await budget?.snapshot()
        if (snap !== undefined && typeof snap.limit === 'number') {
          quota = { limit: snap.limit, used: Number(snap.used) || 0, unit: 'tokens' }
        }
      } catch { /* 没挂预算插件就是没有 */ }

      const record = await resumes.of(entityId)
      sendJson(res, 200, {
        ok: true,
        entityId,
        owner,
        shifts,
        money: {
          /** 家底：出厂给的启动额度。现在没有这个概念。 */
          base: null,
          quota,
          /**
           * 赏金：干成事挣的。现在**恒为 0**——不是"挣得少"，是还没有奖励机制。
           * 写 0 而不是省略，是因为省略会被读成"没有这一栏"。
           */
          reward: { balance: 0, note: '还没有奖励机制：现在只有配额，没有赏金' },
        },
        record,
      })
    },
  })

  const offEntitySay = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/say',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: {
        entityId?: unknown; text?: unknown; user?: unknown; sessionId?: unknown
        /** 老板此刻站在店还是厂：业务包据此决定"指给他看哪儿"。 */
        section?: unknown
        /** `true` = 这次不是老板说话，是平台推他一把（开场白）。 */
        opening?: unknown
      }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const entityId = typeof body.entityId === 'string' ? body.entityId : ''
      /**
       * 开场：平台只给一句**舞台提示**，说什么由他自己定。
       *
       * 老板要求"进作坊就主动迎客、介绍作坊与厂房"——人进门，伙计先开口，
       * 这是常理。平台这里只负责推他一把，不许替他写台词。
       */
      const opening = body.opening === true
      /** 谁在说：话要记进**这个人**的记忆里，缺了它就只能记成 guest。 */
      const speaker = typeof body.user === 'string' && body.user.trim() !== '' ? body.user.trim() : ''
      /**
       * 会话与状态的钥匙：**实体 × 老板**。
       *
       * 实测踩过：同一个人（掌柜）的会话里混了不同老板的对话，
       * 于是甲刚开的单，乙一进门就听见了——这是最不该有的串台。
       * 记忆早就按 user 隔离了，会话也得跟上。
       */
      const scopeKey = `${entityId}::${speaker === '' ? 'anon' : speaker}`
      const tenant = tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined) ?? 'default'
      /** 开场时给的是**舞台提示**，不是老板的话。 */
      let text = opening
        ? '[有人走进作坊，站到柜台前。]'
        : (typeof body.text === 'string' ? body.text.trim() : '')
      const entity = await resolveEntity(entityId)
      if (entity === undefined || text === '') { sendJson(res, 400, { ok: false, error: 'entity-and-text-required' }); return }
      /**
       * **这一次交互从现在开始记**（2026-12-13，脉）。
       *
       * 起点放在"实体找到了"之后：上面那些 400 不算一次交互，记了只是噪声。
       * 名字用归一后的（`侦察兵` / `owner`），跟记忆库同一套——
       * 不然事件流里自己就会先对不上，检查器先报自己的警。
       */
      const pulseTrace = newTraceId()
      pulseScope.enterWith({
        trace: pulseTrace,
        actor: memoryEntity(entityId),
        handle: memoryHandle(speaker),
      })
      pulseHere('turn.start', `${String(speaker === '' ? '(anon)' : speaker)} 说了一句（${String(text.length)} 字）`)

      /**
       * 陪伴型进门：如果她心里挂着话，这一轮就由她先说。
       *
       * 给的是**事实**（多久没说话、现在几点），不是台词——
       * 上一版我们写"要不要问问老板今天怎么样"，出来的全是客服腔。
       * 说成什么，由她自己定。
       */
      if (opening && entity.purpose === 'companion') {
        try {
          const state = await companions.of(entity.id)
          if (state.pendingSpeak) {
            const now = Date.now()
            text = wakeNotice({
              sinceLastUserMs: state.lastUserAt === null ? null : now - state.lastUserAt,
              spokeToday: state.spokeToday,
              lastAttemptIgnored: false,
              hour: new Date(now).getHours(),
            })
            await companions.noteSpoke(entity.id)
            console.log(`${config.prefix} companion.speaks entity=${entity.id}`)
          }
        } catch (error) {
          console.log(`${config.prefix} companion.open-failed entity=${entity.id}: ${String(error).slice(0, 100)}`)
        }
      }

      const agents = optionalService<{
        create(options: never): Promise<never>
        resume(options: never): Promise<never>
      }>(ctx, 'agents')
      if (agents === undefined) { sendJson(res, 503, { ok: false, error: 'harness-unavailable' }); return }

      const sessions = await readEntitySessions()
      /**
       * **任务型每轮先接上上一段的尾巴**（2026-12-13）。
       *
       * 写作助理不吃这一段：它手上有整套长程上下文（章、设定、时间线、承诺），
       * 再多一份"上回"只会跟那套打架。其余任务型（侦察兵这类）什么长程都没有，
       * 只能自己每轮从零试起——这正是它"一点能动性都没有"的一半原因。
       */
      const handoff = entity.purpose === 'task' && entity.roleId !== 'writing'
        ? await lastTurnBrief(
          shopkeeperProvider(),
          { tenant: tenant, user: memoryHandle(speaker), entity: memoryEntity(entityId) },
        )
        : ''
      /** 递没递、递了多少，要看得见——不然"它接上了"永远只是感觉。 */
      if (entity.purpose === 'task' && entity.roleId !== 'writing') {
        console.log(handoff === ''
          ? `${config.prefix} handoff.none entity=${entityId}`
          : `${config.prefix} handoff.append entity=${entityId} chars=${handoff.length} lines=${handoff.split('\n').length}`)
      }
      const spec = {
        name: entity.name,
        /**
         * 人设里必须写清"能不能动手"。
         * 掌柜的工具是空的，但它在实测里自称"要动文件、要看代码"——
         * 嘴上说能干、实际被 guard 拦，是最糟的一种体验。
         */
        /**
         * 人设 = 我是谁 + **我知道自己有几只手**。
         *
         * 手的那一段由 `limitsPrompt` 生成：写能力不写工具 id，白名单是闭集，
         * 做不到就先说做不到。被拦过的原话由动态段落补上（见下面的 hands 段），
         * 那一份每轮重算，所以他"记得自己吃过什么亏"。
         */
        /**
         * 人设分两种来源，界线在这里：
         * - **业务包**（掌柜）：他是谁、该干什么、绝不许干什么，由业务写（`packs/`）；
         * - **名册兜底**（其他人/团队）：职责 + 他知道自己有几只手，由平台渲染。
         * 平台不替业务写"该不该"，业务也不许绕开平台的手与边界。
         */
        /**
         * 陪人型：**单独一份人设**，不列手艺、不谈业务、不加情感禁忌。
         * 保留的只有三条防骗底线——去禁忌是为了测边界，不是让她骗人。
         */
        persona: entity.id === 'shopkeeper'
          ? [personaFor(shopFacts.soul), limitsPrompt(entity.tools), skillsPrompt(PLATFORM_SKILLS.map(skill => skill.id))].join('\n')
          : entity.purpose === 'companion'
            ? (await packFor(entity.name) === undefined
              ? companionPersona({
                persona: entity.persona,
                name: entity.name,
                turns: entityTurns.get(scopeKey) ?? 0,
                /** 她自己长的那段（2026-11-29）：从名册取，取不到就空。 */
                grown: (await readRegistry().catch(() => [] as ExpertRecord[]))
                  .find(row => row.name === entity.name)?.personaGrown,
              })
              : packPersona((await packFor(entity.name)) as NonNullable<Awaited<ReturnType<typeof loadPack>>>, {
                turns: entityTurns.get(scopeKey) ?? 0,
              }))
            /**
             * **只有写作助理走岗位说明，其余 task 走自己的出厂人设。**
             *
             * ⚠ 2026-12-13 00:1x 老板："你看看我跟他的聊天最新对话你就知道问题了。"
             *
             * 查出来：这里原来写的是 `entity.purpose === 'task'`——**所有 task 都吃 WRITING_BRIEF**。
             * 于是侦察兵的系统提示里出现了：
             *
             *     你是「侦察兵」，这个岗位上的同事。
             *     你是司墨，一位长篇小说的写作助理。你是长篇小说界的慕容复……
             *     称对方为「作者」。
             *
             * 它一边当侦察兵，一边以为自己在写小说、还得管人叫"作者"。
             * 而 `task` 是个大类（司墨、侦察兵、以后还会有别人），
             * **拿它当"写作助理"的判据，等于按颜色给所有人分类。**
             *
             * 判据换成 `roleId === 'writing'`：那才是"写作助理"这个岗位的身份。
             */
            : entity.roleId === 'writing'
            ? [WRITING_BRIEF].join('\n')
            : entity.kind === 'expert' && entity.persona !== undefined
            ? [
              /**
               * 请来的人，人设用**出厂那一刻**写下的那份。
               *
               * 出厂时老板已经填过七层（性别、年龄、性格、说话风格、来历），
               * 那段文字就是他的自我。这里只补两句平台规矩：怎么称呼老板、
               * 他知道自己有几只手——不重写他是谁。
               */
              entity.persona,
              limitsPrompt(entity.tools),
              '用第一人称说话，称对方为「你」。',
              handoff,
            ].filter(line => line !== '').join('\n')
            : [
            `${entity.role}。用第一人称说话，称对方为「你」。`,
            limitsPrompt(entity.tools),
            /**
             * 实测：老板对财务说"我想找掌柜聊聊"，财务答"我没有传话的人"。
             * 它不是不肯帮，是不知道自己手上有一只能带路的（`entity_handoff`）。
             * 也要说清它的边界：**能带过去，不能替人传话、不能替人答应**。
             */
            '用户说要找别的同事时：用 entity_handoff 把界面带过去，并说清"我给您带过去，话您自己跟他说"。',
            '不许说"我叫他来""我让他回您"——你没有传话的手，说了就是骗。',
          ].join('\n'),
        /**
         * 手：名册上那几样 + 记忆检索。陪人型**只去掉"岗位工具"**，不是去掉手。
         *
         * 老板问"她为什么老惦记任务板和单子"——因为工具在：模型看得见
         * `shop_order`/`team_task_list`，就会把它们当成自己的日常。
         * 那些不是"手"（看/查/写/跑），是**掌柜的岗位职责**。
         * 陪人的人拿着开单、派活、请人的工具，说话就必然往生意上拐。
         */
        tools: [...new Set([
          ...(entity.purpose === 'companion'
            ? entity.tools.filter(tool => !BUSINESS_TOOLS.has(tool))
            : entity.tools),
          'memory_recall',
        ])],
        roleId: 'admin',
        entityId: entity.id,
        /**
         * 目录范围必须跟到这具身体上。
         * 漏了这一步，出货时设的硬约束一开口就没了——实测他读到了范围外的文件。
         */
        ...entity.allowedPaths === undefined ? {} : { allowedPaths: entity.allowedPaths },
      }
      /**
       * **人设拼完了，先留一笔。**
       *
       * 这一笔回答的是三个问题：它被告诉了多少字、手给了几只、
       * 里面有几处"你是…"。第三个数是那天两个人名同时挂上去的哨兵——
       * 一个身体只能有一个"你是"，两个就是串台。
       */
      {
        const personaText = spec.persona
        const youAre = (personaText.match(/你是/gu) ?? []).length
        const blocks = pulseSplitBlocks(personaText)
        /**
         * **全文落盘，事件里只放结构。**
         *
         * 老板 2026-12-13："把上下文结构性的展现出来，这样我们就知道问题所在了。"
         * 结构 = 几块、每块多少字、开头是什么；全文放旁边，要看再点开。
         * 不猜每块"是什么"（人设？工具？）——猜错了比不写更误导。
         */
        const ctxFile = await pulseSaveContext(pulseTrace, personaText)
        pulseHere(
          'prompt.assembled',
          `人设 ${String(personaText.length)} 字（${String(blocks.length)} 块）· 手 ${String(spec.tools.length)} 只 · "你是" ${String(youAre)} 处`,
          {
            'persona.chars': personaText.length,
            'persona.youAre': youAre,
            'persona.blocks': blocks.length,
            'tools.visible.count': spec.tools.length,
            'tools.list': spec.tools.join(','),
            'ctx.file': ctxFile,
          },
        )
      }
      try {
        type EntityHandle = { agent: { id: string; followup(message: unknown): void; whenIdle(): Promise<void> } }
        let handle: EntityHandle | undefined = entityHandles.get(scopeKey)
        if (handle === undefined) {
          /**
           * 只认**干净**的旧会话号。
           *
           * 早期版本把实体 id 直接拼进会话号（`expert:验证对话甲` 这种），
           * 那串东西一进模型请求就 transport failed。遇到脏号不再复活它，
           * 就地重建——会话是容器，丢了不心疼；坏号留着才会一直坏。
           */
          /**
           * 会话复用要带**手的指纹**。
           *
           * 踩过：给陪人型收手之后又还回去，可她的会话是在"没手"那会儿建的——
           * `restrict` 只在创建时生效，老身体不会自己长回手来。
           * 于是她说"我没接上看图/上网"，而设置卡上明明写着有。
           * 所以：**手变了，旧身体作废，重建一具。** 会话是容器，丢了不心疼。
           */
          const toolsFingerprint = String(spec.tools.join(','))
          const printPath = join(dirname(ENTITY_SESSIONS_PATH), 'entity-tools.json')
          let prints: Record<string, string> = {}
          try { prints = JSON.parse(await readFile(printPath, 'utf8')) as Record<string, string> } catch { prints = {} }
          const existingRaw = sessions[scopeKey]
          /**
           * 指纹缺失也算"换了手"——只对陪人型这样判（它们刚经历收手又还手）。
           * 干活型缺指纹时只补记，不重建，别平白丢掉他们正在进行的对话。
           */
          const missingPrint = prints[scopeKey] === undefined
          const handsChanged = existingRaw !== undefined && (
            missingPrint ? entity.purpose === 'companion' : prints[scopeKey] !== toolsFingerprint
          )
          if (handsChanged) {
            console.log(`${config.prefix} entity.hands-changed id=${entityId} old=${prints[scopeKey]?.slice(0, 40)} new=${toolsFingerprint.slice(0, 40)}`)
            delete sessions[scopeKey]
            await writeEntitySessions(sessions)
          }
          const existing = existingRaw !== undefined && !handsChanged
            && /^[\x20-\x7e]+$/.test(existingRaw) && !existingRaw.includes('expert:')
            ? existingRaw
            : undefined
          if (prints[scopeKey] !== toolsFingerprint) {
            prints[scopeKey] = toolsFingerprint
            try { await writeFile(printPath, JSON.stringify(prints, null, 2), 'utf8') } catch { /* 记不下就下次再记 */ }
          }
          if (existingRaw !== undefined && existing === undefined) {
            console.log(`${config.prefix} entity.session-migrated id=${entityId} old=${existingRaw.slice(0, 60)}`)
          }
          if (existing !== undefined) {
            try {
              const resumed = await agents.resume({
                resumeSessionId: existing,
                agentOptions: { provider: currentModel().provider, model: currentModel().model },
                setup: setupFor(spec, undefined, hostAgentForTools, () => { void resumes.bump(entity.id, 'denied') }),
              } as never) as unknown as { agent: { id: string; ctx: unknown } }
              applyExpertIdentity(resumed.agent, spec)
              entityAgents.set(scopeKey, resumed.agent)
              handle = resumed as unknown as EntityHandle
            } catch (error) {
              console.log(`${config.prefix} entity.resume-failed ${entityId}: ${String((error as Error)?.message ?? error).slice(0, 100)}`)
            }
          }
          if (handle === undefined) {
            const sessionId = `session-entity-${asciiSlug(entityId)}-${Date.now().toString(36)}`
            const created = await agents.create({
              sessionId,
              agentOptions: { provider: currentModel().provider, model: currentModel().model },
              meta: { agentPreset: entity.name },
              setup: setupFor(spec, undefined, hostAgentForTools, () => { void resumes.bump(entity.id, 'denied') }),
            } as never) as unknown as { agent: { id: string; ctx: unknown } }
            applyExpertIdentity(created.agent, spec)
            entityAgents.set(scopeKey, created.agent)
            handle = created as unknown as EntityHandle
            sessions[scopeKey] = sessionId
            await writeEntitySessions(sessions)
            console.log(`${config.prefix} entity.created id=${entityId} session=${sessionId}`)
          }
          if (handle === undefined) throw new Error('entity-handle-unavailable')
          entityHandles.set(scopeKey, handle)
          /**
           * 规矩要绑到**这一具**身体上。
           *
           * 出货时按勾选生成过专属角色（比如只放行 bash），可对话用的是现场另造的
           * 一具会话——不绑就等于"造的时候能跑命令，说话的时候不能"。踩过两次，
           * 这次钉在这里：拿到 handle 就把角色绑上去。
           */
          if (entity.kind === 'expert') {
            const row = (await readRegistry().catch(() => [] as ExpertRecord[]))
              .find(item => item.name === entity.name)
            const role = row?.roleId
            if (role !== undefined && role !== '' && role !== 'admin') {
              const bound = await bindSessionRole(handle.agent.id, role).catch(() => false)
              console.log(`${config.prefix} entity.role-bound entity=${entity.id} role=${role} ok=${String(bound)}`)
            }
          }
          /**
           * 动态段：**每一轮装配提示词时重算**。
           *
           * 为什么不用静态人设：`persona` 是建这个 agent 时写死的，而"他最近被拦过什么"
           * 是每轮在变的。写死就等于失忆——被拦一次，下一次还照撞。
           * `text` 支持函数（`system-prompt/src/index.ts:66`），就是为了这种"会变的自知"。
           */
          /**
           * 陪伴型：装上心跳，并把"老板来过"记进本子。
           * 这一句是"她安静多久"的唯一来源——不记，心跳只能看到 null，
           * 永远判定为"还不熟，不主动"，主动性就永远不启动。
           */
          if (entity.purpose === 'companion') {
            ensureCompanion(entity.id)
            await companions.noteUserSpoke(entity.id).catch(() => {})
          }
          /**
           * 陪人型**不挂"我知道自己有几只手"**那一段。
           *
           * 实测：它按名册（用户配的读/写/跑）把"看文件、跑命令我能干"写进她的人设，
           * 于是她一说感情就先报手艺。工具已经收了，这段也不能挂——
           * 她不需要知道自己是件工具。
           */
          if (entity.purpose !== 'companion') attachHands(entityId, handle.agent, entity)
          /**
           * 团队实体要开 Team 模式，任务板才立得起来。
           *
           * 不开的话 `listTasks` 会抛 `enable Agent Teams for this Session`——
           * 右侧那块就永远空着，而团队嘴上还说"我盯着呢"。开了才是真的。
           * 失败不致命：面板会如实显示"任务板打不开：<原因>"。
           */
          /**
           * 团队实体要开 Team 模式，任务板才立得起来。
           *
           * 两个坑都在这儿踩过：① `entityAgents` 的键改成 `实体::老板` 之后，
           * 用 entityId 取不到 agent，于是这段静默跳过；② 只在新创建时开、
           * resume 的会话漏开。所以：用 scopeKey 取，且每轮都 ensure（内部幂等）。
           */
          if (entity.kind === 'team') {
            const teams = optionalService<{ setEnabled(agent: unknown, enabled: boolean): Promise<void> }>(ctx, 'agentTeams')
            const agent = entityAgents.get(scopeKey)
            if (teams !== undefined && agent !== undefined) {
              try {
                await teams.setEnabled(agent, true)
                console.log(`${config.prefix} entity.team-enabled id=${entityId}`)
              } catch (error) {
                console.log(`${config.prefix} entity.team-enable-failed id=${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
              }
            }
          }
        }

        /**
         * 平台把"他想起什么"喂给业务包：**按实体召回**，带当前 PAD。
         *
         * 不带 entityId 的召回会拿到掌柜的记忆（历史上就是这样漏的），
         * 等于"每个人都翻同一本册子"——记忆隔离在这一处最容易破。
         */
        try {
          const memoryProvider = shopkeeperProvider()
          if (memoryProvider !== undefined && speaker !== '') {
            /**
             * **这一块也要归一名字**（2026-12-13）。
             *
             * 这里的 `entityId` 是路由参数（`expert:侦察兵`），`speaker` 是浏览器
             * handle（`office`）；而库里存的是 `侦察兵 / owner`。
             * 名字对不上，预召回就是 0 张卡（日志：`entity.memory-cards n=0`），
             * 于是它每轮开口前手上空着，只能现编。
             */
            const memEntity = memoryEntity(entityId)
            const memSpeaker = memoryHandle(speaker)
            // 用实体句柄自己的 agent id 取人格（这里 handle 已确定存在）
            const pad = persona.peekPersona(handle?.agent.id ?? '')?.pad
            const recalled = await runRecallFlow({
              provider: memoryProvider as unknown as Parameters<typeof runRecallFlow>[0]['provider'],
              query: { tenantId: tenant, userHandle: memSpeaker, entityId: memEntity, text },
              pad,
              now: Date.now(),
              limit: 5,
            })
            /**
             * 除了按这句话去"联想"，还要把他**是谁**摆出来。
             *
             * 为什么：问"你还记得我是做什么的吗"跟原话"我叫老赵，做化工产线数据的"
             * 词面几乎不重合，纯相似度召回会空手（实测 hits=0），于是他又说"只在这轮里记得"。
             * 固定档案（称呼/身份/脾气这类高权重 fact）应当**每轮都在**，
             * 它们不是"联想"，是"这个人"。
             */
            const snapshotAll = await memoryProvider.snapshot().catch(() => [])
            const sticky = snapshotAll
              .filter(row =>
                row.tenantId === tenant && row.userHandle === memSpeaker
                && row.entityId === memEntity
                && (row.kind === 'fact' || row.kind === 'preference')
                && row.archivedAt === undefined)
              .sort((left, right) => (right.importance ?? 0) - (left.importance ?? 0))
              .slice(0, 3)
            /**
             * **开口前的预召回，留一笔。**
             *
             * `store` 是"这个实体名下库里有几条"——没有它，
             * `hits=0` 到底是"本来就没有"还是"有却捞不到"，事后分不清。
             */
            pulseHere(
              'memory.recall',
              `开口前预召回：联想 ${String(recalled.hits.length)} 条 · 固定档案 ${String(sticky.length)} 张 · 库里 ${String(snapshotAll.filter(row => row.entityId === memEntity).length)} 条`,
              {
                entity: memEntity,
                handle: memSpeaker,
                tenant,
                stage: 'pre',
                hits: recalled.hits.length,
                sticky: sticky.length,
                store: snapshotAll.filter(row => row.entityId === memEntity).length,
                /**
                 * **摆进去的那几张卡，原文摊开。**
                 *
                 * 老板要"看上下文到底给了哪些"——只给"3 张"等于没说，
                 * 得能看见是哪三张。截 80 字：够认出来，不够就点开全文。
                 */
                cards: sticky.map(row => String(row.text ?? '').slice(0, 80)),
              },
            )
            /**
             * 装配：**每条写成一张卡**，而不是把文本拼成一句。
             *
             * 模型缺的不是事实，是**分量和出处**——同一句"想换工作"，
             * 是三天前的一句牢骚，还是反复提过的心结，用法完全不同。
             * 这里只把可数的东西写上去：类型、多久以前、提过几次、当时语气。
             */
            const nowAt = Date.now()
            const seen = new Set<string>()
            const cards: string[] = []
            /**
             * 预召回**只留固定档案**（称呼/身份/偏好），不再按相似度预装。
             *
             * 理由：相似度是字面匹配，装进来的多半是"字面像"而不是"该提的"；
             * 而且把一堆记忆预先塞给她，等于替她决定"这一轮该想什么"。
             * 其余的记忆，让她自己用 `memory_recall` 伸手去取——
             * 要慢一点，但那是她自己的判断。
             */
            /**
             * 顺序也按预设：干活的先事实，陪人的先"他讲过的事"。
             * 只排顺序，不改内容——"该不该提"仍然是模型的事。
             */
            const policy = resolvePolicy(entity.purpose ?? 'work', memoryKnobsOf((entity as { memoryKnobs?: unknown }).memoryKnobs) ?? {})
            for (const row of arrange([...sticky], policy).slice(0, policy.maxCards)) {
              const key = String(row.text ?? '')
              if (key === '' || seen.has(key)) continue
              seen.add(key)
              cards.push(memoryCard(row as unknown as Parameters<typeof memoryCard>[0], nowAt))
            }
            entityMemories.set(scopeKey, cards)
            // 留一行可核对的证据：这一轮到底给模型看的是哪几张卡
            console.log(`${config.prefix} entity.memory-cards entity=${entityId} n=${cards.length} ${cards.join(' / ').slice(0, 240)}`)

            // 数句数：他要知道"我们聊过多少"，才知道该不该熟络一点
            const spoken = ((await memoryProvider.provenance?.recentRaw({ tenantId: tenant, userHandle: memSpeaker, entityId: memEntity }, 200) ?? []) as readonly { at: number; role: string }[])
              .filter(row => row.role === 'user')
            const startOfDay = new Date().setHours(0, 0, 0, 0)
            entitySaid.set(scopeKey, {
              today: spoken.filter(row => row.at >= startOfDay).length,
              total: spoken.length,
            })
            console.log(`${config.prefix} entity.recall entity=${entityId} hits=${recalled.hits.length} pad=${recalled.padSource}`)
          }
        } catch (error) {
          console.log(`${config.prefix} entity.recall-failed entity=${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
        }

        // 节奏：这是本次对话的第几轮（新会话/新实体从 1 起）
        entityTurns.set(scopeKey, (entityTurns.get(scopeKey) ?? 0) + 1)
        /** 平台把"店里现在什么样"喂给业务包：刷新一次，这一轮的上下文就用它。 */
        await refreshShopFacts(
          body.section === 'store' || body.section === 'factory' ? body.section : undefined,
        )
        const said: string[] = []
        /**
       * **在 agent 自己的 scope 里监听**（2026-11-29 查实，今天最要紧的一处）。
       *
       * 原来是 `ctx.on(...)`——插件根上下文。看起来对，其实**一条都收不到**。
       * 证据在 DSH 自己身上：`packages/core/agent-loop/src/agent.ts:364`
       *   `this.ctx.on('session/event', ...)`
       * —— 它监听的是 **agent 自己的 `this.ctx`**（`this.ctx = this.scope.ctx`，:148）；
       * 而 `agentEvents(loopCtx, this)` 发事件时，scope 也是那个 agent。
       *
       * cordis 的 scoped event 不往父级冒：**在根上听，听不到子 scope 里的事**。
       * 所以 `session/event`（她说了什么）、`tools/result`（她动了什么手）、
       * `agent/error`（她跑挂了）——**三样全丢了**，
       * 日志上就只剩下 `said=0 acted=0`，跟"她不想动"一模一样。
       */
      const busFace = (handle.agent as unknown as { ctx: { on(event: string, listener: (...args: never[]) => void): () => void } }).ctx
        const agentId = handle.agent.id
        /**
         * 0.3.0 的 `agent/request` payload 是 `{turn, step, signal}`，**不带 agent**
         * （旧代码以为有 payload.agent.id —— bodyGen 升级后一条日志都没有、从没生效）。
         * 挂在这个 agent 自己的 ctx 上：鲁班是干活型，输出预算给足 8192，防长回答截断/空回。
         */
        const offReqCap = busFace.on('agent/request', async (_payload: unknown, next: () => Promise<Record<string, unknown>>) => {
          const call = await next()
          if (entityId !== 'shopkeeper') return call
          const cur = Number(call.maxTokens ?? 0)
          /**
           * 8192 还不够：16:52 那一轮 `turn/end reason=max-tokens`，推理把 8192 花光、正文一个字没剩
           * （session seq 457 只有 reasoning）。deepseek-flash 支持 max_output 393216，给 32768 留足思考+正文。
           */
          if (cur >= 32768) return call
          console.log(`${config.prefix} body.gen agent=${String(handle.agent.id)} work maxTokens=${String(cur)}->32768`)
          return { ...call, maxTokens: 32768 }
        })

        const offMessage = busFace.on('session/event', (session: { header?: { id?: string }; id?: string }, event: { type?: string; data?: unknown }) => {
          if ((session.header?.id ?? session.id) !== agentId || event.type !== 'assistant/message') return
          const data = event.data as { message?: { content?: readonly { type?: string; text?: string }[] }; content?: readonly { type?: string; text?: string }[] } | undefined
          const blocks = data?.message?.content ?? data?.content ?? []
          const text2 = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('').trim()
          if (text2 !== '') said.push(text2)
        })
        /**
         * 原话先落盘，再让它回答。
         *
         * 顺序是有意的：**回复可能是错的、可能是空的、可能超时**，但老板说了什么
         * 是既成事实。先记原话，才谈得上"事后能查回原话"。
         */
        const provenance = shopkeeperProvider()?.provenance
        let rawId: string | undefined
        try {
          if (!opening && provenance !== undefined && speaker !== '') {
            rawId = await provenance.recordRaw({
              tenantId: tenant, userHandle: memoryHandle(speaker), entityId: memoryEntity(entityId), text, at: Date.now(), role: 'user',
            })
          }
        } catch (error) {
          console.log(`${config.prefix} entity.raw-failed ${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
        }
        try {
          handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
          await handle.agent.whenIdle()
        } finally {
          offMessage()
          offReqCap()
        }
        /**
         * 门槛：这句话配不配变成一条**结论**。
         *
         * 原话已经在上面落盘了，所以这里判"不写"也不会丢话——这正是两段记忆的分工：
         * 原话是必需品，结论是提炼品。判定的理由一起返回，界面能解释"为什么记住了"，
         * 也能解释"为什么这句没记"。
         */
        let gate: ReturnType<typeof gateWrite> | undefined
        const memoryProvider = shopkeeperProvider()
        if (speaker !== '') {
          try {
            const pad = persona.peekPersona(agentId)?.pad
            /**
             * 门槛跟着**这个人**走：陪人的更严（宁可少记，别像档案），
             * 干活的还是 0.35（与既有行为一致）。
             */
            const policy = resolvePolicy(entity.purpose ?? 'work', memoryKnobsOf((entity as { memoryKnobs?: unknown }).memoryKnobs) ?? {})
            const gateEntity = memoryEntity(entityId)
            const gateHandle = memoryHandle(speaker)
            gate = gateWrite({ text, at: Date.now(), ...pad === undefined ? {} : { pad } }, { floor: policy.writeFloor })
            console.log(`${config.prefix} memory.gate entity=${gateEntity} write=${String(gate.write)} score=${gate.score.toFixed(2)} why=${gate.reasons.join(',') || 'none'}`)
            if (gate.write && memoryProvider !== undefined) {
              for (const candidate of gate.candidates) {
                await memoryProvider.remember({
                  id: idOf(tenant, gateHandle, candidate.kind, candidate.text),
                  tenantId: tenant, userHandle: gateHandle, entityId: gateEntity, kind: candidate.kind,
                  text: candidate.text, at: Date.now(), importance: candidate.importance,
                  // 可溯源：这条结论出自刚才那句话
                  ...rawId === undefined ? {} : { sourceEventId: rawId },
                })
              }
              console.log(`${config.prefix} memory.wrote entity=${gateEntity} kinds=${gate.candidates.map(row => row.kind).join(',')}`)
              pulseHere(
                'memory.write',
                `记下 ${String(gate.candidates.length)} 条（${gate.candidates.map(row => row.kind).join(',')}）到 ${gateEntity}/${gateHandle}`,
                { entity: gateEntity, handle: gateHandle, tenant, count: gate.candidates.length },
              )
            }
          } catch (error) {
            console.log(`${config.prefix} memory.gate-failed entity=${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
          }
        }
        let reply = said.join('\n').trim()
        /** 它说的那句也是原话：两段记忆里，"我记得我说过什么"必须能对得上。 */
        if (provenance !== undefined && speaker !== '' && reply !== '') {
          try {
            await provenance.recordRaw({
              tenantId: tenant, userHandle: memoryHandle(speaker), entityId: memoryEntity(entityId), text: reply, at: Date.now(), role: 'assistant',
              ...(() => {
                const pad = persona.peekPersona(agentId)?.pad
                return pad === undefined ? {} : { emotion: { pad } }
              })(),
            })
          } catch { /* 回复没记上不影响这一轮 */ }
        }
        console.log(`${config.prefix} entity.say id=${entityId} chars=${reply.length}`)
        /**
         * 收尾：说了多少字、被拦了几次——这一轮的账结在这儿。
         *
         * **只取一次**：`takeDenials` 是"取走就清空"，我在这里取一次再给 sendJson 用，
         * 不然界面上那一栏会被我观测成空的（观测不许改变被观测的东西）。
         */
        const denialsNow = takeDenials(agentId)
        pulseHere('reply', `说了 ${String(reply.length)} 字 · 被拦 ${String(denialsNow.length)} 次`, {
          'gen_ai.usage.output_chars': reply.length,
          denied: denialsNow.length,
        })
        pulseHere('turn.end', '这一轮完了')
        sendJson(res, 200, {
          ok: true, entityId, agentId, reply,
          /**
           * 界面动作：他"指了哪儿"。工具在店里跑过的副作用（选人/开后厂）从这里回流给界面。
           * 与 `toolActions`（被拒绝的原话）分开：一个是"他做了"，一个是"他被拦了"。
           */
          actions: shopTools?.takeActions(agentId) ?? [],
          toolActions: denialsNow,
          ...rawId === undefined ? {} : { rawId },
          ...gate === undefined ? {} : {
            memory: { wrote: gate.write, score: gate.score, why: gate.reasons, saved: gate.candidates.map(row => row.text) },
          },
        })
      } catch (error) {
        console.log(`${config.prefix} entity.say failed: ${String((error as Error)?.message ?? error)}`)
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * **脉：这一次交互走了哪几步，哪两步对不上。**
   *
   * 为什么先给 JSON 不给页面：页面会长、会改、会有人要求加图表；
   * 而"哪两步对不上"这个判断必须先稳定下来。前端只是把 `findings` 染红。
   *
   * - `GET /copilot/pulse?n=30`：内存里最近 n 轮，连同它们身上的矛盾；
   * - `GET /copilot/pulse?day=2026-12-13`：那一天盘上的全量（事后回看用）。
   */
  const offPulse = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/pulse',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const day = (url.searchParams.get('day') ?? '').trim()
      const count = Math.max(1, Math.min(200, Number(url.searchParams.get('n') ?? '30') || 30))
      /**
       * **只看这一个人。**
       *
       * 脉不是一块全局大屏，是**某个智能体自己的脉络**（老板 2026-12-13：
       * "是每个智能体的内部处理逻辑的关键脉络……点开任何一个智能体交流的时候"）。
       * 所以它必须能按实体筛——否则跟别人的轮次混在一起，"他这次怎么了"就看不出来了。
       */
      const who = (url.searchParams.get('entity') ?? '').trim()
      const only = who === '' ? '' : memoryEntity(who)
      try {
        /**
         * **内存空了就读盘。**
         *
         * 踩过（重启之后第一次打开）：页面说"还没有交互记录"，可盘上明明有一整天的。
         * 内存缓冲是进程的，重启就归零；而这条看板最该能回答的正是"刚才那一轮怎么了"。
         * 内存优先（实时），空则回落今天的文件。
         */
        let events = day === '' ? pulseRecent(800) : []
        /**
         * **内存 + 盘，两边的轮次都要在。**
         *
         * 只给内存：重启后的历史全没了；
         * 只给盘：这次交互可能还没落完（写盘是异步的）。
         * 所以内存优先、盘上没见过的 trace 补在后面——按 trace 去重，不按行去重，
         * 同一条 trace 只取内存里那份最新的。
         */
        const onDisk = await pulseReadDay(day === '' ? undefined : day)
        if (events.length === 0) {
          events = onDisk
        } else {
          const seen = new Set(events.map(row => row.trace))
          events = [...onDisk.filter(row => !seen.has(row.trace)), ...events]
        }
        if (only !== '') events = events.filter(row => row.actor === only)
        sendJson(res, 200, {
          ok: true,
          day: day === '' ? 'today' : day,
          entity: only,
          events: events.length,
          findings: pulseInspect(events),
          traces: pulseTraces(events, count),
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * **那一轮到底喂进去了什么。**
   *
   * 页面点开某一轮时来取：全文（`ctx/<trace>.txt`）+ 按空行切出来的块。
   * 块在这里切而不是前端切：同一份文本只切一次，两边看到的必然一致。
   */
  /**
   * **她这一段时间身上的曲线。**
   *
   * 老板 2026-12-13 22:06："我们当初给 agent 设计了负责的身体激素参数的消长机制，
   * 我觉不出来起作用啊，切脉的时候能不能把身体各个参数的即时变化曲线也调出来。"
   *
   * 数据来自 `body_sample`（每写一次身体状态留一个点，约 30 秒一个）。
   * 这里只搬数，不做任何平滑或解读——**曲线怎么读，是他自己的判断**。
   */
  const offPulseBody = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/pulse/body',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const who = (url.searchParams.get('entity') ?? '').trim()
      if (who === '') { sendJson(res, 400, { ok: false, error: 'entity-required' }); return }
      const hours = Math.max(1, Math.min(48, Number(url.searchParams.get('hours') ?? '4') || 4))
      const entity = memoryEntity(who)
      const until = Date.now()
      const since = until - hours * 3_600_000
      try {
        const db = stateDb(stateStoreFile(COMPANION_LIFE_ROOT, entity))
        const series = bodyCurve(db, entity, since, until)
        /**
         * **这条线上发生过什么。**
         *
         * 老板 2026-12-13 22:15："同意，你理解我的意图就好。"
         *
         * 数值的消长是小时级的，说话、被碰、被晾是秒级的——
         * 只看一条慢慢爬的线，答不出"哪一下让她动了"。
         * 所以把这段时间里的关键动作一起给出来，页面上在曲线上打竖线。
         *
         * 只取**她做了什么、说了什么、被什么撞到**这几类；
         * 体温心跳那种自己会变的采样点不算事件，否则整条轴全是线。
         */
        const marks = (await readTrace(COMPANION_LIFE_ROOT, entity, hours + 1, until).catch(() => []))
          .filter(row => row.at >= since && row.at <= until)
          .filter(row => ['speak', 'act_done', 'act_failed', 'self_act', 'feel', 'stage_up', 'stage_down', 'world'].includes(row.kind))
          .map(row => ({ at: row.at, kind: row.kind, text: row.summary.slice(0, 30) }))
        sendJson(res, 200, { ok: true, entity, since, until, hours, count: series.length, series, marks })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String((error as Error)?.message ?? error).slice(0, 160) })
      }
    },
  })

  const offPulseContext = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/pulse/context',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const trace = (url.searchParams.get('trace') ?? '').trim()
      if (trace === '') { sendJson(res, 400, { ok: false, error: 'trace-required' }); return }
      try {
        const text = await pulseReadContext(trace)
        sendJson(res, 200, {
          ok: true,
          trace,
          chars: text.length,
          blocks: pulseSplitBlocks(text, 120),
          text,
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * **脉的页面。**
   *
   * 自己渲染一整页（跟侦察兵台子一个路子）：不改前端 bundle，不占门客的插槽，
   * 老板要的是一块能一直开着的看板，不是又一个嵌在对话里的标签页。
   */
  const offPulsePage = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/pulse/page',
    handler: async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(pulsePageHtml())
    },
  })

  /**
   * 「他看到的手」——模型每次装配提示词时真正拿到的那段文字。
   *
   * 为什么要有这条只读路由：`他能做什么` 有两个读者——他自己（提示词）和老板（面板）。
   * 两边各自编必然漂：面板说"能读文件"，提示词里却是工具 id。**源头只有一个**：
   * 名册的 `tools`；这条路由把源头渲染成"他看到的那段话"，面板的清单也从同一个源头取。
   * 可复跑：`curl` 一次，就知道他此刻到底知道什么。
   */
  const offEntityHands = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/hands',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const entityId = url.searchParams.get('entityId') ?? 'shopkeeper'
      const entity = entityById(entityId)
      if (entity === undefined) { sendJson(res, 404, { ok: false, error: 'entity-not-found' }); return }
      const agentId = entityHandles.get(entityId)?.agent.id
      const denials = agentId === undefined ? [] : peekDenials(agentId)
      sendJson(res, 200, {
        ok: true, entityId, started: agentId !== undefined,
        tools: entity.tools,
        denials,
        text: limitsPrompt(entity.tools, denials),
      })
    },
  })

  /**
   * 「他看到的世界」——业务上下文原文。
   *
   * 与 `/entity/hands` 同一条道理：他"看到什么"必须能被外面看见，
   * 否则调人设就是盲调——不知道是自己的话没学好，还是根本没给他事实。
   */
  const offEntityContext = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/context',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const entityId = url.searchParams.get('entityId') ?? 'shopkeeper'
      if (entityById(entityId) === undefined) { sendJson(res, 404, { ok: false, error: 'entity-not-found' }); return }
      const requestScope = `${entityId}::${url.searchParams.get('user') ?? 'anon'}`
      if (entityId !== 'shopkeeper') {
        sendJson(res, 200, { ok: true, entityId, hasPack: false, text: '' })
        return
      }
      /**
       * **读之前先刷新**：事实缓存原本只在 `entity/say` 时更新，
       * 于是"只看不聊"的人会读到上一轮（甚至初始的空货架）——查到的和他看到的不一致，
       * 这种只读路由就失去了意义。
       */
      await refreshShopFacts()
      sendJson(res, 200, {
        ok: true, entityId, hasPack: true,
        text: SHOPKEEPER_PACK.context(shopFactsFor(entityId, requestScope ?? `${entityId}::anon`)),
      })
    },
  })

  /**
   * 测量用：往某个实体身上记一条"被拦下"的原话，看它下一轮是否真的记得。
   *
   * 存在的理由是**可复跑**：不注入就永远证明不了"他会记住自己吃过的亏"。
   * 只在 `DSH_PROBES=on` 时存在，生产默认 404。
   */
  const offDenialProbe = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/__probe/denial',
    handler: async (req, res) => {
      if (!probesEnabled) { sendJson(res, 404, { ok: false, error: 'probes-disabled' }); return }
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { entityId?: unknown; reason?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const entityId = typeof body.entityId === 'string' ? body.entityId : ''
      const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
      const agentId = entityHandles.get(entityId)?.agent.id
      if (agentId === undefined || reason === '') { sendJson(res, 400, { ok: false, error: 'entity-and-reason-required' }); return }
      recordDenial(agentId, reason)
      console.log(`${config.prefix} probe.denial entity=${entityId} reason=${reason.slice(0, 60)}`)
      sendJson(res, 200, { ok: true, entityId, denials: peekDenials(agentId) })
    },
  })

  /**
   * 右侧面板要的事实：**这个人现在的状态**。
   *
   * 一条规矩：能拿到真数据就给真的，拿不到就说 `unsupported`/`pending`，
   * 绝不拿"示例数据"填空——右下角那块是老板天天看的地方，假一次就再没人信。
   *
   * 多态的依据是 `entity.rightPanel`：掌柜看店/工厂、团队看任务、陪伴看形象、
   * 专业搭档看档案。**同一份事实喂四种看法**，而不是四套各自编。
   */
  const offEntityState = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/entity/state',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const entityId = url.searchParams.get('entityId') ?? 'shopkeeper'
      /**
       * 两种人：名册里的，和货架上造出来的（`expert:<名字>`）。
       *
       * 上一版只认名册，点门客里的专家右侧直接 404——"点了没东西看"。
       * 这里把货架上的人也认下来：能干什么、体检过没过、有没有班。
       */
      if (entityId.startsWith('expert:')) {
        const name = entityId.slice('expert:'.length)
        const shelf = (await readRegistry()).find(row => row.name === name)
        if (shelf === undefined) { sendJson(res, 404, { ok: false, error: 'not-on-shelf' }); return }
        const who = (url.searchParams.get('user') ?? '').trim()
        const inspected = (await readInspections()).filter(row => row.expert === name).at(-1)
        sendJson(res, 200, {
          ok: true,
          entity: {
            id: entityId, name, role: `${shelf.roleId} · ${shelf.tools.join(' · ') || '只会说话'}`,
            kind: 'expert',
            /**
             * **陪人型看形象，干活的看档案。**
             *
             * 2026-11-23 22:10 踩到：这一处和 `/copilot/entities` 各拼一份 entity，
             * 我只改了 `expertEntity()`，于是左栏拿到了 presence、
             * 右栏（`/copilot/entity/state`）还是 profile——**图接好了但不显示。**
             * 同一件事有三个真相源，改一个不管用。
             */
            rightPanel: shelf.purpose === 'companion' ? 'presence' : 'profile',
            /**
             * **它自己的业务页面**（独立路由）。
             *
             * 老板 12-12 22:2x："每个 agent 的业务逻辑都不一样的啊，只有独立路由才是多态的。"
             *
             * 这一段注释上面写着"同一件事有三个真相源，改一个不管用"——
             * 我今天已经在 `expertEntity()` 和 `ship` 两处补过 `page`，
             * **这里是第三处**，不补的话右栏拿不到，点了门客还是只有档案卡。
             */
            ...(typeof shelf.page === 'string' && shelf.page !== '' ? { page: shelf.page } : {}),
            initial: name.slice(0, 1),
          },
          started: true,
          presence: { known: false, detail: '货架上的人：他没有"心情"这一层，只有手上那几样本事。' },
          said: { supported: false, today: 0, total: 0, lastAt: null },
          tasks: { supported: false, reason: 'not-a-team', rows: [] },
          boundary: { tools: shelf.tools, speakOnly: shelf.tools.length === 0, roleId: shelf.roleId, roleKnown: true },
          inspection: inspected === undefined ? null : { verdict: inspected.verdict, at: inspected.at, checks: inspected.checks },
          shifts: await listShiftsFor(shelf.sessionId),
          user: who,
        })
        return
      }
      const entity = entityById(entityId)
      if (entity === undefined) { sendJson(res, 404, { ok: false, error: 'entity-not-found' }); return }
      const userHandle = (url.searchParams.get('user') ?? '').trim()
      const tenantId = tenantOf(url.searchParams.get('sessionId') ?? undefined) ?? 'default'

      /**
       * 状态要按**看的人**取：`实体::老板`。
       *
       * 以前这里用"第一个匹配 entityId 的 agent"，于是张三打开面板看到的是李四团队的任务
       * （事实核验 F7a 抓到：新建的任务在，接口返回的却是别人的板）。
       */
      const viewer = (url.searchParams.get('user') ?? '').trim()
      const scope = `${entityId}::${viewer === '' ? 'anon' : viewer}`
      const handle = entityHandles.get(scope) ?? entityHandles.get(entityId)
      const agentId = handle?.agent.id
      const live = entityAgents.get(scope)

      // 人格：只读窥视，不顺手给这个人种一条状态。
      const personaState = agentId === undefined ? undefined : persona.peekPersona(agentId)
      const presence = personaState === undefined
        ? { known: false, detail: '还没跟他说过话，他的状态还没醒' }
        : {
            known: true,
            agentId,
            pad: personaState.pad,
            tiredness: Number(personaState.bio.tiredness.toFixed(3)),
            at: personaState.at,
          }

      /**
       * 说话的热度：今天听了几句、一共几句。
       *
       * 数的是**原话条数**，不是记忆条数——这是"关系"，不是"档案"：
       * 老板要的是"她今天听我说了这么多"，不是"她给我记了多少条大字报"。
       */
      const provider = shopkeeperProvider()
      let said = { supported: provider?.provenance !== undefined, today: 0, total: 0, lastAt: null as number | null }
      if (provider?.provenance !== undefined && userHandle !== '') {
        try {
          const events = (await provider.provenance.recentRaw({ tenantId, userHandle, entityId }, 200)) as readonly { at: number; role: string }[]
          const startOfDay = new Date().setHours(0, 0, 0, 0)
          const mine = events.filter(event => event.role === 'user')
          said = {
            supported: true,
            today: mine.filter(event => event.at >= startOfDay).length,
            total: mine.length,
            lastAt: mine.length === 0 ? null : Math.max(...mine.map(event => event.at)),
          }
        } catch (error) {
          console.log(`${config.prefix} entity.state said-failed ${entityId}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
        }
      }

      /**
       * 任务板：团队实体才问，且**必须用这个实体自己的 agent** 去问。
       *
       * 没有活 agent（还没开过口）就说 `pending`：不是"没有任务"，
       * 是"这个团队还没开张"——两句话对老板的意思完全不同。
       */
      let tasks: { supported: boolean; reason?: string; rows: readonly { id: string; title: string; status: string }[] }
      if (entity.rightPanel !== 'tasks') {
        tasks = { supported: false, reason: 'not-a-team', rows: [] }
      } else if (live === undefined) {
        tasks = { supported: false, reason: 'team-not-started', rows: [] }
      } else {
        try {
          const board = optionalService<{ listTasks(caller: unknown): readonly { id: string; title?: string; status?: string; description?: string }[] }>(ctx, 'agentTeams')
          if (board === undefined) {
            tasks = { supported: false, reason: 'task-board-not-mounted', rows: [] }
          } else {
            const rows = board.listTasks(live).map(row => ({
              id: String(row.id), title: row.title ?? row.description ?? '', status: row.status ?? 'pending',
            }))
            tasks = { supported: true, rows }
          }
        } catch (error) {
          // 团队模式没开、或不是根 agent：如实说，不装作"暂无任务"。
          tasks = { supported: false, reason: String((error as Error)?.message ?? error).slice(0, 120), rows: [] }
        }
      }

      /**
       * 边界：这个人**能做什么、不能做什么**。
       *
       * 直接来自名册里的白名单，不猜、不从提示词里读——提示词是嘴，白名单才是手。
       */
      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      const boundary = {
        tools: entity.tools,
        speakOnly: entity.tools.length === 0,
        roleId: 'admin',
        roleKnown: guard?.rules().roles?.admin !== undefined,
      }

      sendJson(res, 200, {
        ok: true,
        entity: {
          id: entity.id, name: entity.name, role: entity.role, kind: entity.kind,
          rightPanel: entity.rightPanel, initial: entity.initial,
        },
        started: live !== undefined,
        presence,
        said,
        tasks,
        boundary,
        // 他的班：排给这个人的活儿（按他自己那份会话过滤）
        shifts: await listShiftsFor(await sessionIdFor(entityId, userHandle)),
      })
    },
  })

  /**
   * 报废：把一具造坏的身体从货架上撤掉。
   *
   * 工厂只会造不会收，货架就会堆僵尸卡——造坏一次留一张，几十次之后
   * 谁也分不清哪张是活的。撤卡要连坐三处：名册、花名册（各老板的）、
   * 会话落盘（下次开会话别把死人叫醒）。
   */
  const offFactoryScrap = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/scrap',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { name?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      const rows = await readRegistry()
      const row = rows.find(item => item.name === name)
      if (row === undefined) { sendJson(res, 404, { ok: false, error: 'not-on-shelf', name }); return }
      await writeRegistry(rows.filter(item => item.name !== name))
      /**
       * 花名册：每位老板那儿各有一份，撤卡要全撤。
       * 留着一行指向不存在的人，比没有这行更糟——点开就是一句"找不到"。
       * `office` 是店里在编的人，不是某位老板的花名册，不跟着撤。
       */
      try {
        const all = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, { entityId: string }[]>
        let touched = 0
        for (const [user, list] of Object.entries(all)) {
          if (user === 'office' || !Array.isArray(list)) continue
          const next = list.filter(item => item.entityId !== `expert:${name}`)
          if (next.length !== list.length) { all[user] = next; touched += list.length - next.length }
        }
        if (touched > 0) await writeFile(STAFF_PATH, JSON.stringify(all, null, 2), 'utf8')
      } catch (error) {
        console.error(`${config.prefix} scrap.staff-failed ${name}: ${String(error)}`)
      }
      /** 会话：这条会话是他的身体，撤卡就一起收，否则下次开会话会叫醒一具没有名册的身体。 */
      try {
        const sessions = await readEntitySessions()
        if (sessions[`expert:${name}`] !== undefined) {
          delete sessions[`expert:${name}`]
          await writeEntitySessions(sessions)
        }
      } catch (error) {
        console.error(`${config.prefix} scrap.session-failed ${name}: ${String(error)}`)
      }
      dropLiveHandle(name)
      console.log(`${config.prefix} scrap expert=${name} session=${row.sessionId}`)
      sendJson(res, 200, { ok: true, name })
    },
  })

  /**
   * 把表单里的"记性"那一层收窄成三个认识的键。
   *
   * 为什么不在各处各写一遍：这一段将来会加到第四、第五个旋钮，
   * 散在三个调用点上写，迟早漏一处（跟"记账不销账"是同一类错）。
   */
  const memoryKnobsOf = (raw: unknown): {
    readonly remember?: 'little' | 'most'
    readonly mentionOld?: 'never' | 'sometimes' | 'often'
    readonly fade?: 'slow' | 'normal'
  } | undefined => {
    if (raw === null || typeof raw !== 'object') return undefined
    const row = raw as { remember?: unknown; mentionOld?: unknown; fade?: unknown }
    const remember = row.remember === 'little' || row.remember === 'most' ? row.remember : undefined
    const mentionOld = row.mentionOld === 'never' || row.mentionOld === 'sometimes' || row.mentionOld === 'often'
      ? row.mentionOld : undefined
    const fade = row.fade === 'slow' || row.fade === 'normal' ? row.fade : undefined
    if (remember === undefined && mentionOld === undefined && fade === undefined) return undefined
    return { ...remember === undefined ? {} : { remember }, ...mentionOld === undefined ? {} : { mentionOld }, ...fade === undefined ? {} : { fade } }
  }

  const offFactoryShip = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/ship',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: {
        name?: unknown; persona?: unknown; tools?: unknown; roleId?: unknown
        sessionId?: unknown; workspaceCwd?: unknown
        /** 七层里由用户填的那几项（性别/年龄/性格/风格/来历/记忆引擎/档位）。 */
        layers?: unknown
        provider?: unknown
        /** 它自己的业务页面（独立路由）。不给就是纯对话型。 */
        page?: unknown
        /** 从鲁班的定制单开工：出厂成功后把那张单子结掉（done）。 */
        orderId?: unknown
      }
      try {
        body = await readJson(req) as typeof body
      } catch {
        sendJson(res, 400, { ok: false, error: 'bad-request' })
        return
      }
      /**
       * 七层里由用户填的那几项。
       *
       * 兼容两种调用：老调用方只给 persona；新装配线给 `layers`（本体/人设/手/边界/记性）。
       * 有 layers 就以它为准拼人设——**没填的项不编**（不猜年龄，不替人设性别）。
       */
      const layers = (typeof body.layers === 'object' && body.layers !== null ? body.layers : {}) as {
        identity?: { name?: string; gender?: string; age?: number; purpose?: string }
        persona?: {
          temperament?: string; style?: string; background?: string
          /** 陪人型专有：说话细节 / 情境签名 / 四档分寸 / 依恋（一行一条）。 */
          voiceDetail?: string; signatures?: string; relationLines?: string; attachment?: string
          /** 骨架：最在乎什么 / 绝不做的事（一行一条）。 */
          core?: string; never?: string
          /** 手艺人专有：受不了什么样的戏 / 绝不写什么样的台词 / 这种场面怎么处理。 */
          taste?: string; refuse?: string; habit?: string
        }
        hands?: { tools?: string[]; packs?: string[]; pathScope?: string; shellPolicy?: string }
        boundary?: { roleId?: string }
        memory?: { provider?: string; tier?: string }
        /** 武功：选哪几手（id）。 */
        skill?: { skills?: string[] }
        /** 这个人是干活、陪人，还是手艺人：决定走哪条循环。 */
        purpose?: 'work' | 'companion' | 'crew' | 'task'
      }
      const name = (typeof body.name === 'string' ? body.name.trim() : '')
        || (typeof layers.identity?.name === 'string' ? layers.identity.name.trim() : '')
      /**
       * 人设 = 他是谁 + **他会哪几手**。
       *
       * 武功单独成段，不揉进人设正文：人设是"我是谁"，武艺是"这事我怎么办"，
       * 混在一起会让人设长成操作手册（前面已经栽过一次）。
       */
      const skillIds = Array.isArray(layers.skill?.skills)
        ? layers.skill.skills.filter((item): item is string => typeof item === 'string')
        : []
      /**
       * 选中的**导入手艺**：手册要拷进这个人的工作区。
       *
       * 为什么必须拷：手册放在仓库里，而 agent 只能碰自己的目录范围——
       * 实测它读手册被 guard 拦下（"只能碰 /tmp/xlsxtest"）。
       * 手艺得跟人走：手册和脚本随出厂一起落到他的工作区。
       */
      const cwdForSkills = (typeof body.workspaceCwd === 'string' && body.workspaceCwd !== ''
        ? body.workspaceCwd
        : workspaceCwd())
      const skillEntries: Record<string, string> = {}
      for (const id of skillIds) {
        const skill = skillById(id)
        if (skill?.entry === undefined) continue
        const name = id.replace(/^imported:/, '')
        const dest = join(cwdForSkills, '.agent-skills', name)
        try {
          await cp(join(dirname(skill.entry), '..', name), dest, { recursive: true, force: true })
          skillEntries[id] = join(dest, 'SKILL.md')
          console.log(`${config.prefix} skill.landed id=${id} dest=${dest}`)
        } catch (error) {
          console.log(`${config.prefix} skill.land-failed id=${id}: ${String(error).slice(0, 120)}`)
        }
      }
      const handsOn = skillsPrompt(skillIds, skillEntries)
      /**
       * **陪人型不走 `composePersona`。**
       *
       * 那个函数是给干活型写的，最后一行固定是"用第一人称说话，称对方为「老板」"。
       * 我造的阿箬张口就叫老板，就是从这儿学的——她的卡片里明明写着叫「你」。
       *
       * 陪人型的人设由卡片给（`packPersona` 读 role.json）；
       * 卡片还没有时（造完到首轮之间），这里留一句最小的，不替她编称呼。
       */
      const personaHead = (typeof body.persona === 'string' ? body.persona.trim() : '')
        || (layers.identity?.purpose === 'companion'
          ? `你是${name}。`
          : composePersona(layers))
      const roleId = (typeof body.roleId === 'string' ? body.roleId : '')
        || (typeof layers.boundary?.roleId === 'string' ? layers.boundary.roleId : '')
      /**
       * 手：老板选的是**能力包**（读写文件/上网/跑命令…），不是工具名。
       * 这里把包翻成全局工具名——**翻译只发生在一处**，前端口径与后端口径不会漂。
       */
      const packs = Array.isArray(layers.hands?.packs)
        ? layers.hands.packs.filter((item): item is string => typeof item === 'string')
        : []
      const packTools = packs.flatMap(id => HAND_PACKS.find(pack => pack.id === id)?.tools ?? [])
      /**
       * 手 = 选中的包 + 逐件选装的，**取并集**。
       *
       * 上一版是"要么包、要么单件"：高级用户在包里选了"读写文件"，
       * 再单独加一件"看图"，后者会被整个丢掉。两种选法本来就是同一件事，
       * 合起来才是他想要的那双手。
       */
      const picked = Array.isArray(body.tools)
        ? body.tools.filter((item): item is string => typeof item === 'string')
        : Array.isArray(layers.hands?.tools) ? layers.hands.tools.filter((item): item is string => typeof item === 'string') : []
      /**
       * **陪人型有默认的手，不能不选就没有。**
       *
       * 踩过（2026-11-23 下午，造的阿箬）：装配线里"能力"层是可选的，
       * 没勾就一只都没有。于是她说"我只有嘴，没有手：够不着药柜的抽屉"——
       * **这句是准确的，因为她真的没有**。可它不是人物设定，
       * 而是表单少勾了一格。她还顺着往下说"您得给我添一只手上功夫的"——
       * 一个人不会向别人要器官。
       *
       * 陪人型至少要有"过日子"的那几只：吃喝歇、看看、写日记、出门回来、
       * 记一句私话、递个东西、捎句话、查自己记性。这些不该由用户勾。
       */
      const COMPANION_BASE = [
        'act', 'look_around', 'write_journal', 'read_journal',
        'go_out', 'come_back', 'keep_word', 'give_thing', 'send_to', 'memory_recall',
        /**
         * **两把 2026-11-29 补的**，缺了它们她就不完整：
         * - `grow_self`：她能写"我后来变成了什么样"。日记记的是事，这个记的是人。
         * - `read_book`：她能读书。她自己的日记里写过"想翻书，工具却说我在茶楼"——
         *   她想读，是我们没给书。
         */
        'grow_self', 'read_book',
      ]
      const tools = [...new Set([
        ...packTools,
        ...picked,
        ...(layers.identity?.purpose === 'companion' ? COMPANION_BASE : []),
      ])]
      /**
       * 人设 = 他是谁 + **他有哪些手**（白名单翻人话）+ 底线 + 手艺。
       *
       * 这里原来漏了"手"和"底线"：出货造出来的人，人设里不知道自己能干什么，
       * 也不知道"先问清再动手"——那两条只在实体（掌柜）身上拼过。
       */
      const persona = [
        personaHead,
        limitsPrompt(tools),
        ...handsOn === '' ? [] : [handsOn],
      ].join('\n')
      /** 文件范围：只对"读写文件"有效；给了就是硬约束（越界当场拒）。 */
      /** 他是干活还是陪人：决定走哪条循环，也决定心跳要不要装。 */
      const isCompanion = layers.identity?.purpose === 'companion'
      /**
       * 出货时定的种类。**默认 `work`，不是"不写"**——
       * 不写会落成 `None`，而下游到处是 `purpose === 'companion'` 的判断，
       * `None` 跟 `work` 走得一样，但账上看不出他到底是哪种人。
       */
      const shipPurpose: 'work' | 'companion' | 'crew' | 'task' =
        layers.identity?.purpose === 'crew' ? 'crew'
          : isCompanion ? 'companion'
          : layers.identity?.purpose === 'task' ? 'task'
          : 'work'
      /**
       * **`task` 原来没有分支，全落成 `work`。**
       *
       * 2026-12-13 00:0x 实测：侦察兵从作坊出厂后 `purpose: "work"`，
       * 而 `expertEntity` 只按 `companion` 分流右侧面板——
       * 于是它能说话、能判活，但**点进去没有它自己的页面**。
       *
       * 老板 12-12 22:0x 的原话是那条链：
       * 「鲁班作坊是造所有智能体的唯一入口，所以侦察兵只能先在作坊里造好，
       *   出厂到前店，然后请到我的门客下，然后点这个侦察兵，才出现这个智能体特有的页面。」
       *
       * 链上每一环都得通，缺一环它就只是一张货架卡片。
       */
      /**
       * **陪人型：先把卡片写下来，再出货。**
       *
       * 表单里那几行（说话细节、情境签名、四档分寸、依恋）如果只拼进 persona 文本，
       * 就被拍平了——`packPersona` 读的是结构，拍平之后档位门槛、签名匹配全用不上。
       * 所以这里落一份 role.json 到 `packs/companions/<名字>/`，
       * 之后 `packFor(name)` 按目录名就能找到，引擎走的是跟妲己一样的路。
       *
       * 写失败不拦出货（她还能用文本人设说话），但要留日志——
       * **不能让人以为卡生成了、实际没有。**
       */
      if (isCompanion) {
        await packFromLayers(name, layers)
      }
      const allowedPaths = (layers.hands?.pathScope ?? '')
        .split(',').map(item => item.trim()).filter(item => item !== '')
      if (name === '' || persona === '' || roleId === '') {
        sendJson(res, 400, { ok: false, error: 'name-persona-role-required' })
        return
      }

      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      const roleExists = guard?.rules().roles?.[roleId] !== undefined
      const facts: ArmorFacts = {
        rbacRole: roleExists ? roleId : null,
        budgetMounted: optionalService<unknown>(ctx, 'tenantBudget') !== undefined,
        auditMounted: optionalService<unknown>(ctx, 'auditBus') !== undefined,
      }
      const armor = armorOf(facts)
      if (!roleExists) {
        console.log(`${config.prefix} ship refused: role=${roleId} not in the policy document`)
        sendJson(res, 409, {
          ok: false,
          error: 'role-not-found',
          detail: `策略文件里没有 ${roleId} 这个身份，先给它定权限再出货`,
          armor,
        })
        return
      }

      const agents = optionalService<{
        create(options: { sessionId: string }): Promise<{ agent: { ctx: never } }>
      }>(ctx, 'agents')
      if (agents === undefined) {
        sendJson(res, 503, { ok: false, error: 'harness-unavailable', detail: 'sessions/agents not mounted', armor })
        return
      }

      /**
       * Binding is a **policy write**, so it goes through the same door the rule editor
       * uses: the caller must be a write role, the file is backed up, written
       * atomically, reloaded and verified — and the write is reversible.
       */
      /**
       * 用哪个会话去授权这次"出货"（策略写）。
       *
       * 客户端给的优先；**没有就给一个真实存在的会话**——中间对话区早被我们换成
       * 实体对话，装配线拿不到宿主的 session 是常态，于是"点出货没反应"
       * （服务端回 403 session-required，前端只看到没动）。
       * rbac 绑定的是会话，用谁的都行，只要那个会话真有角色（dev 策略里 "*" → admin）。
       */
      const requested = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      /**
       * 回退顺序：上次交互的会话 → 任一门客的会话 → **宿主里任意一个会话**。
       *
       * 最后这一条是必须的：老板一进门就造人时，还没有任何会话可借，
       * 于是"点出货没反应"（403 session-required）。策略里 `"*"` 有角色，
       * 用已存在的会话只是"借个身份"，不是越权。
       */
      const anySession = optionalService<{ list(): readonly { header?: { id?: string }; id?: string }[] }>(ctx, 'sessions')
        ?.list?.()
        ?.map(session => session.header?.id ?? session.id)
        ?.find(id => typeof id === 'string' && id !== '')
      /**
       * 回退会话必须**有写权限**。
       *
       * 踩过：给实体绑了出厂生成的专属角色（agent-*）之后，回退借到那个会话，
       * 于是写策略被拒——`role "agent-…" may not change policy (allowed: admin)`。
       * 借身份不能乱借：只借能写的那些。
       */
      const guardFace = optionalService<RoleLookup>(ctx, 'rbacGuard')
      const writable = (id: string | undefined): boolean => {
        if (id === undefined || id === '') return false
        const role = guardFace?.roleOfSession(id)
        return role !== undefined && config.writeRoles.includes(role)
      }
      const fallbackSession = [lastActingSession, [...entityHandles.values()][0]?.agent.id, anySession]
        .find(candidate => writable(candidate)) ?? ''
      const actingSession = requested !== '' ? requested : fallbackSession
      lastActingSession = actingSession === '' ? undefined : actingSession
      if (requested === '' && actingSession !== '') {
        console.log(`${config.prefix} ship.session-fallback → ${actingSession}`)
      }
      const auth = authorizeWriter(
        optionalService<RoleLookup>(ctx, 'rbacGuard'),
        { writeRoles: config.writeRoles },
        actingSession === '' ? undefined : actingSession,
      )
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.code, detail: auth.detail, armor })
        return
      }

      try {
        const shippCwd = typeof body.workspaceCwd === 'string' && body.workspaceCwd !== ''
          ? body.workspaceCwd
          : workspaceCwd()
        /** 这个人以后抓回来的图落在 <cwd>/shots，先让图片路由认得这个根。 */
        rememberShotRoot(shippCwd)
        const built = await assembleExpert(
          { agents } as unknown as Parameters<typeof assembleExpert>[0],
          { name, persona, tools, roleId, ...allowedPaths.length === 0 ? {} : { allowedPaths } },
          facts,
          shippCwd,
          { provider: currentModel().provider, model: currentModel().model },
          hostAgentForTools,
        )
        /**
         * The armour is re-read **after** the agent exists, because one of the three
         * facts is only knowable then: whether the policy document binds this new
         * session to the role. A role in the document is not a role on the session —
         * an unbound session falls back to `sessions['*']`, and claiming "已接入"
         * for that would be exactly the lie this factory must not tell.
         */
        /**
         * Materialise the session before anything reads it.
         *
         * A session created by `agents.create` exists in memory but is not yet visible
         * to the client's workspace grouping (`workspaces.list → items[].sessionIds`),
         * which is what decides "does this session have a workspace". `flush` is the
         * durability checkpoint that pushes the header through (`sessions.flush`,
         * `packages/core/session/src/index.ts:1330–1345`).
         */
        let flushed = false
        try {
          const store = optionalService<{
            get(id: string): unknown
            flush(session: unknown): Promise<boolean>
          }>(ctx, 'sessions')
          const session = store?.get?.(built.sessionId)
          if (session !== undefined) flushed = await store!.flush(session)
        } catch (error) {
          console.error(`${config.prefix} ship: flush failed ${String(error)}`)
        }
        console.log(`${config.prefix} ship: session ${built.sessionId} flushed=${flushed}`)

        /**
         * Bind the new session to the role it was built for. `before` is whatever the
         * session mapped to **before** this write (usually nothing: it fell through to
         * `sessions['*']`), which is exactly what an undo has to restore.
         */
        let bindOutcome: 'applied' | 'failed' | 'skipped' = 'skipped'
        /** 这具身体最终绑定的角色（可能是按勾选生成的专属角色）。 */
        let finalRoleId = roleId
        const guardForWrite = optionalService<{
          rules(): RbacRulesFace
          rulesPath(): string
          evaluate?(document: RbacRulesFace | undefined, input: {
            role: string | undefined; toolName: string; args: unknown
          }): { kind: 'allow' | 'ask' | 'deny' }
        }>(ctx, 'rbacGuard')
        if (guardForWrite?.rulesPath !== undefined) {
          const path = guardForWrite.rulesPath()
          const before = guardForWrite.rules().sessions?.[built.sessionId]
          const applyDeps: ApplyDeps = {
            path,
            read: () => readFile(path, 'utf8'),
            backup: text => writeBackup(path, text, config.backupKeep),
            write: text => writeAtomic(path, text),
            restore: async backupPath => { await writeAtomic(path, await readFile(backupPath, 'utf8')) },
            rules: () => guardForWrite.rules(),
            evaluate: (document, input) => guardForWrite.evaluate?.(document, input) ?? { kind: 'deny' },
            reloadTimeoutMs: config.reloadTimeoutMs,
            pollMs: config.reloadPollMs,
            sleep: ms => new Promise<void>(resolve => {
              const timer = setTimeout(resolve, ms)
              timer.unref?.()
            }),
            now: () => Date.now(),
          }
          /**
           * 手和规矩必须是同一件事。
           *
           * 老板勾了"跑命令"，可角色 `admin` 的规矩里根本没有 `bash`——
           * 结果是界面上只能把这一项灰掉，等于用实现细节替他做了决定。
           * 正解不是灰掉，是**按他勾的手和选的边界，给这具身体配一条专属规矩**：
           *   - 勾了什么，就放行什么（决策按边界档：直接办＝allow，先问我＝ask）；
           *   - 没勾的，一条都不给（角色是白名单，default 仍是 deny）。
           * 这样"我选了就能用"，而且各个 agent 之间互不影响（不再全是 admin）。
           */
          const current = guardForWrite.rules()
          const roleRows = current.roles?.[roleId] ?? []
          const decisionOf = (tool: string): 'allow' | 'ask' | 'deny' => {
            for (const row of roleRows) if (row.tool === tool || row.tool === '*') return row.decision
            return current.defaultDecision ?? 'deny'
          }
          const uncovered = tools.filter(tool => decisionOf(tool) === 'deny')
          /** 边界档位决定"放行"还是"每次问"；只准看的人不该拿到会动手的手。 */
          const handDecision: 'allow' | 'ask' = roleId === 'operator' ? 'ask' : 'allow'
          let bindRole = roleId
          const ops: PatchOp[] = []
          if (uncovered.length > 0 && roleId !== 'viewer') {
            const ownRole = `agent-${built.sessionId.replace(/^session-/, '').replace(/[^a-z0-9]/gi, '').slice(0, 20)}`
            if (current.roles?.[ownRole] === undefined) {
              ops.push({
                op: 'add-role',
                role: ownRole,
                /**
                 * 记忆检索是**人人都有的手**：专属角色里必须带上它，
                 * 否则新造的这个人一查记忆就被 rbac 拦（实测原话：
                 * `no rule of role ... matched memory_recall`）。
                 */
                rules: [...new Set([...tools, 'memory_recall'])].map(tool => ({ tool, decision: handDecision })),
                description: `出厂时按勾选生成：${name}`,
              })
            }
            bindRole = ownRole
            console.log(`${config.prefix} ship.own-role expert=${name} role=${ownRole} hands=${tools.join(',')} decision=${handDecision}`)
          }
          ops.push({ op: 'bind-session', sessionId: built.sessionId, role: bindRole, before })
          const outcome = await applyPatchesToFile(ops, applyDeps)
          bindOutcome = outcome.kind === 'applied' ? 'applied' : 'failed'
          /**
           * 这具身体最后的角色名要**记住**：对话用的是另一具（entity/say 现场造），
           * 它得绑同一条规矩，否则"造的时候能跑命令，用的时候不能跑"。
           */
          finalRoleId = bindRole
          if (outcome.kind !== 'applied') {
            console.error(`${config.prefix} ship bind failed: ${outcome.kind} ${'cause' in outcome ? String(outcome.cause) : ''}`)
          }
        }

        /**
         * Resolve the guard **again**: the policy reload replaces the service instance,
         * and a captured reference keeps answering with the pre-write document. (Same
         * class of bug as the budget water line in M14 — the reload swaps the object.)
         */
        const readBoundRole = (): string | undefined =>
          optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')?.rules().sessions?.[built.sessionId]
        // Poll briefly: the write is verified by the writer, but the *sessions map* it
        // just changed is read back from a reloaded snapshot, which can land a tick
        // later. Verifying a fact beats assuming it.
        let boundRole = readBoundRole()
        for (let attempt = 0; attempt < 10 && boundRole !== finalRoleId; attempt += 1) {
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 100)
            timer.unref?.()
          })
          boundRole = readBoundRole()
        }
        const finalArmor = armorOf({
          rbacRole: roleExists ? (boundRole === finalRoleId ? finalRoleId : null) : null,
          budgetMounted: facts.budgetMounted,
          auditMounted: facts.auditMounted,
        })
        const unbound = boundRole !== finalRoleId
        if (bindOutcome === 'failed') console.error(`${config.prefix} ship: session ${built.sessionId} left unbound`)
        console.log(`${config.prefix} ship expert=${name} role=${roleId}→${finalRoleId} bound=${boundRole ?? '-'} tools=${tools.join(',') || '-'} session=${built.sessionId} armor=${finalArmor.filter(line => line.ok).length}/3`)
        // Register the expert so the shelf can show it. Best effort: a failed registry
        // write must not turn a shipped agent into an error — the agent is live either
        // way, and the log says what happened.
        try {
          const rows = await readRegistry()
          /**
           * 货架上**一个人只该有一张卡**。
           *
           * 以前每次出货都追加一条，测试几十次之后货架就堆满同名僵尸卡
           * （用户看到的是一排"财务审计 / 无工具"）。同名的旧卡在这里被替换，
           * 不同名的专家各自保留——"再出一具同名身体"等于换掉旧的那具。
           */
          await writeRegistry([
            ...rows.filter(row => row.sessionId !== built.sessionId && row.name !== name),
            {
              sessionId: built.sessionId,
              name,
              roleId: finalRoleId,
              tools,
              // 她是谁：把出货时拼出来的人设留在货架上（右侧展示用，截断到 600 字）
              /**
               * 陪人型只存"她是谁"。
               *
               * 上一版把"你的手：读文件…"和办事故矩一起存了，于是她每次开口都先报手艺。
               * 那不是她的自我，是岗位说明书——**别把岗位写进自我里**。
               */
              persona: (isCompanion ? personaHead : persona).slice(0, 600),
              // 他动不了哪儿：目录范围要跟着人走，不能只留在出货那一瞬间
              ...allowedPaths.length === 0 ? {} : { allowedPaths },
              /**
               * 他是干活、陪人，还是手艺人：跟着人走，重启也不丢。
               *
               * **三种都要写**，不能只写 companion。
               * 踩过（2026-11-23 18:30，造编导）：只写 companion 的话，
               * 出货参数里传了 `purpose: 'crew'`，落盘却变成 `None`——
               * 于是编导走的是 `work` 的记忆预设（只记 fact、不记 episode），
               * **而"记得住上一场"正是他存在的理由。**
               */
              /**
               * 表单里选的那三个旋钮，随人走。
               * 只收认识的键（remember / mentionOld / fade），别的忽略——
               * 宁可少记一个旋钮，也不要把一坨未知字段塞进档案。
               */
              ...memoryKnobsOf(layers.memory) === undefined ? {} : { memoryKnobs: memoryKnobsOf(layers.memory)! },
              /**
               * **写入时不能再硬编码一次 `work`。**
               *
               * 2026-12-13 00:1x 实测：`shipPurpose` 那条三元我改了、加上了 `task`，
               * 但这里是**另一处**三元，仍然写死 `crew / companion / work`。
               * 结果侦察兵出厂后 `purpose: "work"`，右侧面板按 `work` 分到 profile，
               * **点进去是通用档案卡，不是它自己的台子**。
               *
               * 两处各写一遍，改一处等于没改——现在都指向 `shipPurpose`。
               */
              purpose: shipPurpose,
              /**
               * **它自己的业务页面**（独立路由）。
               *
               * 老板 12-12 22:2x："每个 agent 的业务逻辑都不一样的啊，
               * 只有独立路由才是多态的。"
               *
               * 所以出货时要能带一条路由过去——不然每次重造都得手工补一次，
               * 补漏一次它就变成一张只会说话的卡。
               * 不传就是空：纯对话型的人不需要台子。
               */
              ...(typeof body.page === 'string' && body.page.trim() !== ''
                ? { page: body.page.trim() }
                : (typeof (body.layers as { page?: unknown } | undefined)?.page === 'string'
                  && ((body.layers as { page: string }).page).trim() !== ''
                  ? { page: ((body.layers as { page: string }).page).trim() }
                  : {})),
              shippedAt: Date.now(),
              armor: finalArmor,
            },
          ])
        } catch (error) {
          console.error(`${config.prefix} registry write failed: ${String(error)}`)
        }

        const shippedOrder = typeof body.orderId === 'string' && body.orderId.trim() !== '' ? body.orderId.trim() : ''
        if (shippedOrder !== '') {
          try {
            const done = await markOrder(shippedOrder, 'done')
            if (done) console.log(`${config.prefix} ship.order-done id=${shippedOrder}`)
          } catch (error) {
            console.error(`${config.prefix} ship.order-done-failed id=${shippedOrder}: ${String(error)}`)
          }
        }
        /** 配方账（P3）：每次出厂成功记一条 craft（需求原文/层摘要/结果）。 */
        try {
          const orderWant = shippedOrder === '' ? ''
            : (await readOrders().catch(() => []).then(rows => rows.find(row => row.id === shippedOrder)?.want) ?? '')
          await recordRecipe({
            kind: 'craft',
            want: (orderWant || name || '未命名').slice(0, 200),
            outcome: 'ok',
            ...shippedOrder === '' ? {} : { orderId: shippedOrder },
            layers: { name, purpose: layers.identity?.purpose ?? '', roleId, packs, tools: tools.length, provider: layers.memory?.provider ?? '', skills: skillIds },
          })
        } catch (error) {
          console.error(`${config.prefix} ship.recipe-failed: ${String(error)}`)
        }
        sendJson(res, 200, {
          ok: true,
          sessionId: built.sessionId,
          armor: finalArmor,
          armorProbe: built.probe,
          ...shippedOrder === '' ? {} : { orderId: shippedOrder },
          ...unbound ? { warning: 'session-not-bound' } : {},
        })
      } catch (error) {
        console.error(`${config.prefix} ship failed: ${String(error)}`)
        /** 教训账（P3）：出厂失败记一条 lesson（错误摘要，可追溯）。 */
        try {
          await recordRecipe({
            kind: 'lesson',
            want: (typeof body.orderId === 'string' && body.orderId.trim() !== '') ? body.orderId.trim() : 'ship-failed',
            outcome: 'failed',
            note: String(error).slice(0, 200),
            ...typeof body.orderId === 'string' && body.orderId.trim() !== '' ? { orderId: body.orderId.trim() } : {},
          })
        } catch { /* 记账失败不挡报错 */ }
        sendJson(res, 500, { ok: false, error: 'assemble-failed', detail: String(error).slice(0, 300), armor })
      }
    },
  })

  /**
   * The registry: what this factory has actually shipped.
   *
   * A JSON file, not the policy document: an expert's *existence* is our business, its
   * *permissions* are the policy's. Keeping them apart is what lets the shelf render a
   * card without pretending it is a rule, and lets a card survive a policy edit that
   * happens to touch its role.
   */
  /** 实体 → 会话 id 的映射文件（实体身份稳定，会话只是它的对话记录）。 */
const ENTITY_SESSIONS_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'entity-sessions.json')

const REGISTRY_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'experts.json')

  interface ExpertRecord {
    readonly sessionId: string
    readonly name: string
    readonly roleId: string
    /**
     * **它自己的业务页面**（独立路由）。
     *
     * 老板 12-12 22:2x："每个 agent 的业务逻辑都不一样的啊，只有独立路由才是多态的。"
     * 不写就是空：纯对话型的人不需要台子。
     */
    readonly page?: string
    readonly tools: readonly string[]
    /** 看得见但没有权限的工具：留在 schema 里让模型去试，由 guard 拒绝。 */
    readonly visible?: readonly string[]
    readonly shippedAt: number
    readonly armor: readonly { readonly id: string; readonly ok: boolean; readonly detail: string }[]
    /** 出货时拼出来的人设（她是谁）：右侧面板展示用，截断存储。 */
    readonly persona?: string | undefined
    /**
     * **她自己长出来的那部分**（2026-11-29）。
     *
     * 出厂 `persona` 是"被抛入"——她没得选，一个字都不许她改。
     * 但活过这些天，她确实变了：认得的字多了、怕的东西换了、对某人改了看法。
     * 那些得有个地方放，而且得由她自己写（`grow_self` 工具）。
     *
     * **分两段存的理由**：混在一起她会把自己擦成一个新人，出厂那段没了，
     * 谁也认不出她还是不是她。分开存，出厂那段永远在最前面。
     */
    readonly personaGrown?: string | undefined
    /**
     * 出货时设的目录范围。
     *
     * 必须存下来：真正跟老板说话的是**另一具**身体（entity/say 现场造的），
     * 如果约束只写在出货那具身上，等于"造的时候锁了门，用的时候门是开的"。
     * 实测就是这么漏的：设了 /tmp/shopscope，他照样读到了 /tmp 外面。
     */
    readonly allowedPaths?: readonly string[] | undefined
    /**
     * 这个人是**干活**的还是**陪人**的。
     *
     * 它决定两件事：走哪条循环（陪人的有心跳）、上下文怎么装
     * （干活讲"有没有用"，陪人讲"合不合适说"）。
     */
    readonly purpose?: 'work' | 'companion' | 'crew' | 'task' | undefined
    /**
     * **平台自带**（2026-11-30）。
     *
     * 从货架上请来的人，`builtin` 为空；平台预置的那几个（第一个是司墨）标 true。
     * 差别只在一处：预置的不用老板去货架上点一次"请到门下"，它一开始就在门客里；
     * 其余的一律要请——**店 → 请 → 分区**这条路径不能少。
     */
    readonly builtin?: boolean | undefined
    /**
     * 每段谈话各一个会话：`owner`（跟老板）、某人名字（跟某人）、`self`（自己待着）。
     *
     * 为什么要分开：一个会话就是一条对话历史。混在一起她会把"谁说的"串掉
     * （实测：把欧阳克的茶接在老板问的"书"后面）。人可以有多段关系，不能只有一条流水账。
     */
    readonly pairSessions?: Record<string, string> | undefined
    /**
     * **记忆那三个旋钮**（记多少 / 提不提旧事 / 淡不淡）。
     *
     * 2026-11-24 18:5x 查到的洞：装配线表单里有这一层（还带 provider/tier），
     * 但代码里**没有任何消费者**——`layers.memory` 全仓 grep 零命中。
     * 也就是说这些格子选了不生效，实际只由 `purpose` 决定。
     * 现在把它落到记录上，`resolvePolicy(purpose, knobs)` 真的按它走。
     */
    readonly memoryKnobs?: {
      readonly remember?: 'little' | 'most' | undefined
      readonly mentionOld?: 'never' | 'sometimes' | 'often' | undefined
      readonly fade?: 'slow' | 'normal' | undefined
    } | undefined
  }

  const readRegistry = async (): Promise<ExpertRecord[]> => {
    try {
      const text = await readFile(REGISTRY_PATH, 'utf8')
      const parsed = JSON.parse(text)
      return Array.isArray(parsed) ? parsed as ExpertRecord[] : []
    } catch {
      return []
    }
  }
  const writeRegistry = async (rows: readonly ExpertRecord[]): Promise<void> => {
    await mkdir(dirname(REGISTRY_PATH), { recursive: true })
    // temp + rename, written from scratch: `writeAtomic` stats the target first and a
    // registry that does not exist yet is the normal case, not an error.
    const temp = `${REGISTRY_PATH}.${process.pid}.tmp`
    await writeFile(temp, `${JSON.stringify(rows, null, 2)}\n`, { mode: 0o600 })
    await rename(temp, REGISTRY_PATH)
  }

  /**
   * **她自己长的那段**（2026-11-29）。
   *
   * 上限 3000 字：不是为了省 token，是为了让她**学会取舍**——
   * 一个人记不住所有事，记住什么、忘掉什么，本身就是她是谁。
   * 超了砍最前头（最老的先忘），跟她日记的"最近 N 天"是同一套时间观。
   */
  const PERSONA_GROWN_MAX = 3000
  /**
   * **她此刻在做什么**（2026-11-29）。
   *
   * 从 `trace` 里读最近一条 `act_done` —— 那是她真的做了的事，
   * 不是"我猜她可能在做什么"。数据一直在写（黄蓉 277 条、王语嫣 355 条），
   * 只是以前没人读它来驱动画面。
   *
   * 超过 90 分钟就不报了：那时候她多半已经在做别的，报旧的等于说谎。
   *
   * 为什么要这个：老板要的是"进屋看到她正在做饭"。这一层是那条路的第一格——
   * **先让"她在做什么"能被界面读到**，画面怎么变是下一步。
   */
  async function doingOf(who: string, now: number): Promise<string> {
    try {
      const rows = await readTrace(COMPANION_LIFE_ROOT, who, 12, now)
      /**
       * **只看 `act_done`，不看 `self_act`**（2026-11-29）。
       *
       * `self_act` 是"她决定动不动手"那个念头本身，其中绝大多数是
       * 「没动手：（无话）」——那是空转记录，不是她做过的事。
       * 拿它当"她在做什么"，界面就会一直显示"没动手"。
       *
       * 阈值 6 小时：她们的动手频率本来就低（实测最近一次真动作多在 5 小时前），
       * 90 分钟那条线会把所有人滤空。等她们动作变勤了再收紧。
       */
      const last = [...rows].reverse().find(row => row.kind === 'act_done')
      if (last === undefined) return ''
      const minutes = Math.round((now - Number(last.at ?? now)) / 60000)
      if (minutes < 0 || minutes > 360) return ''
      /** `summary` 形如 `做饭：舀米下锅，柴塞进去，火续上` —— 只留冒号前那一段。 */
      const head = (String(last.summary ?? '').split('：')[0] ?? '').trim()
      if (head === '') return ''
      return minutes <= 1 ? `正在${head}` : `${minutes} 分钟前${head}`
    } catch {
      return ''
    }
  }

  /** 她"后来变的那段"：名册里存着，取不到就空（2026-11-29）。 */
  async function grownOf(name: string): Promise<string | undefined> {
    const rows = await readRegistry().catch(() => [] as ExpertRecord[])
    return rows.find(row => row.name === name)?.personaGrown
  }

  async function growPersonaFor(who: string, add: string): Promise<{ grown: string; length: number }> {
    const rows = await readRegistry()
    const idx = rows.findIndex(row => row.name === who)
    if (idx < 0) throw new Error(`名册上没有「${who}」，先别改自己`)
    const prev = rows[idx]?.personaGrown ?? ''
    const stamp = new Date().toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
    let grown = prev === '' ? `- ${stamp} ${add}` : `${prev}\n- ${stamp} ${add}`
    if (grown.length > PERSONA_GROWN_MAX) {
      /** 砍头不砍尾：最近的变化比最早的更要紧，但留一个省略号，让她知道自己忘过。 */
      grown = `…（更早的记不清了）\n${grown.slice(grown.length - PERSONA_GROWN_MAX)}`
    }
    const next = [...rows]
    next[idx] = { ...rows[idx]!, personaGrown: grown }
    await writeRegistry(next)
    const base = rows[idx]?.persona ?? ''
    console.log(`${config.prefix} companion.grow who=${who} +${add.length}字 total=${base.length + grown.length}`)
    return { grown, length: base.length + grown.length }
  }

  /**
   * **世上有什么书**（2026-11-29）。
   *
   * 为什么不接真实网络：网上的页是**我们这个世界的**，她一翻就出戏
   * （她已经写过"书是我的是我的字，可这页上的话不是我读过的"——那是恐怖，不是读书）。
   *
   * 书是**世界里的物件**：先有书，才有得读；没有就是没有。
   * 知识边界由"这本书在不在世上"划，不靠模型自觉。
   */
  const BOOKS_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'world-books.json')
  interface WorldBook { readonly title: string; readonly where?: string; readonly body: string }
  const readBooks = async (): Promise<WorldBook[]> => {
    try {
      const parsed = JSON.parse(await readFile(BOOKS_PATH, 'utf8'))
      return Array.isArray(parsed) ? parsed as WorldBook[] : []
    } catch {
      return []
    }
  }
  async function readBookFor(_who: string, title: string): Promise<{ title: string; body: string } | undefined> {
    const books = await readBooks()
    /** 先精确、再去书名号、再双向包含——"金瓶梅"要能找到《金瓶梅》。 */
    const bare = title.replace(/[《》〈〉""'']/g, '').trim()
    const hit = books.find(b => b.title === title)
      ?? books.find(b => b.title.replace(/[《》〈〉]/g, '') === bare)
      ?? books.find(b => b.title.includes(bare) || bare.includes(b.title.replace(/[《》〈〉]/g, '')))
    if (hit === undefined) return undefined
    console.log(`${config.prefix} companion.read-book who=${_who} title=${hit.title}`)
    return { title: hit.title, body: hit.body }
  }

  /**
   * 一次性迁移：给所有出厂专属角色补上**记忆检索**。
   *
   * 早期生成的 `agent-*` 角色只含当时勾的工具，没有 `memory_recall`，
   * 于是这些人一查记忆就被 rbac 拦（原话：`no rule matched memory_recall`）。
   * 只补这一条，不动别的规则。
   */
  void (async () => {
    try {
      const guard = optionalService<{ rules(): RbacRulesFace; rulesPath(): string }>(ctx, 'rbacGuard')
      if (guard?.rulesPath === undefined) return
      const doc = guard.rules()
      const ops: PatchOp[] = []
      for (const [role, rows] of Object.entries(doc.roles ?? {})) {
        if (!role.startsWith('agent-')) continue
        if (rows.some(row => row.tool === 'memory_recall' || row.tool === '*')) continue
        ops.push({ op: 'insert', role, index: rows.length, rule: { tool: 'memory_recall', decision: 'allow' } })
      }
      if (ops.length === 0) return
      const path = guard.rulesPath()
      const deps: ApplyDeps = {
        path,
        read: () => readFile(path, 'utf8'),
        backup: text => writeBackup(path, text, config.backupKeep),
        write: text => writeAtomic(path, text),
        restore: async backupPath => { await writeAtomic(path, await readFile(backupPath, 'utf8')) },
        rules: () => guard.rules(),
        evaluate: () => ({ kind: 'deny' }),
        reloadTimeoutMs: config.reloadTimeoutMs,
        pollMs: config.reloadPollMs,
        sleep: ms => new Promise<void>(resolve => {
          const timer = setTimeout(resolve, ms)
          timer.unref?.()
        }),
        now: () => Date.now(),
      }
      const outcome = await applyPatchesToFile(ops, deps)
      console.log(`${config.prefix} policy.backfill-memory-recall roles=${ops.length} outcome=${outcome.kind}`)
    } catch (error) {
      console.log(`${config.prefix} policy.backfill-failed: ${String(error).slice(0, 120)}`)
    }
  })()

  /**
   * 一次性迁移：老的陪人型记录里存着"你的手：…"和办事底线，
   * 那是平台拼上去的岗位说明书，不是她的自我。剥掉，只留"她是谁"。
   */
  void (async () => {
    try {
      const rows = await readRegistry()
      let changed = 0
      const next = rows.map(row => {
        if (row.purpose !== 'companion' || row.persona === undefined) return row
        const clean = (row.persona.split('你的手：')[0] ?? '').split('底线（不是本事')[0]?.trim() ?? ''
        if (clean === row.persona || clean === '') return row
        changed += 1
        return { ...row, persona: clean.slice(0, 600) }
      })
      /**
       * 换一具新身体：陪人型原来的会话是"旧人格 + 旧工具"建的，
       * resume 它等于把旧人叫回来——人设换了、手也换了，旧身体接不上。
       * 所以给它的 sessionId 换一个新的（前缀 session-comp-），旧的自然作废。
       */
      let reborn = 0
      const nextBody = next.map(row => {
        if (row.purpose !== 'companion') return row
        if (String(row.sessionId).startsWith('session-comp-')) return row
        reborn += 1
        const slug = row.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 16) || 'who'
        return { ...row, sessionId: `session-comp-${slug}-${Date.now().toString(36)}` }
      })
      if (reborn > 0) {
        await writeRegistry(nextBody)
        console.log(`${config.prefix} companion.reborn n=${reborn}`)
      }
      if (changed > 0) {
        await writeRegistry(next)
        console.log(`${config.prefix} companion.persona-migrated n=${changed}`)
      }
      /**
       * 旧会话也作废：换装载之前她说过的话，全是"任务板、单子、我能干什么"。
       * 留着这些历史，她下一轮会顺着旧话往下说——人格换了，记忆还停在旧人格上。
       */
      try {
        const companions = new Set(next.filter(row => row.purpose === 'companion').map(row => `expert:${row.name}`))
        const sessions = await readEntitySessions()
        let dropped = 0
        for (const key of Object.keys(sessions)) {
          const entityId = key.split('::')[0] ?? ''
          if (companions.has(entityId)) { delete sessions[key]; dropped += 1 }
        }
        if (dropped > 0) {
          await writeEntitySessions(sessions)
          console.log(`${config.prefix} companion.sessions-reset n=${dropped}`)
        }
      } catch (error) {
        console.log(`${config.prefix} companion.session-reset-failed: ${String(error).slice(0, 100)}`)
      }
    } catch (error) {
      console.log(`${config.prefix} companion.persona-migrate-failed: ${String(error).slice(0, 100)}`)
    }
  })()



  /** The shelf: every shipped expert, newest first. */
  /**
   * 我的人（办公室花名册）。
   *
   * 界线：**左侧是"我的人"，不是"店里的人"**。店里的货要经过"请到办公室"
   * 这一步——雇员能派活、能排班；朋友只能聊，不能排班。没请来的人留在货架上。
   *
   * 键是老板（`实体::老板` 那套的 user），因为"我的人"是**我的**，不是公共的。
   */
  const STAFF_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'staff.json')

  /** 我的人：雇员或朋友。 */
  /**
   * `fired` 是**一条墓碑**，不是"没请过"（2026-11-30）。
   *
   * 左栏里有一半条目不是老板请来的：团队来自 `DEFAULT_ENTITIES`，
   * 陪伴型来自名册，预置任务 agent 来自 `builtin`——它们都会被自动并进去。
   * 所以"辞退"若只是把这行从 `staff.json` 删掉，下次读取又并回来了，
   * 表现就是"右键辞退没反应"（老板实测反馈）。
   *
   * 因此辞退写成墓碑：留着这条 id，读取时把它排除；再请一次会先清掉墓碑。
   */
  type StaffKind = 'employee' | 'friend' | 'fired'
  interface StaffRow { readonly entityId: string; readonly kind: StaffKind; readonly since: number }

  /**
   * 读某位老板的门客；**默认是空的**。
   *
   * 鲁班不算门客：他在作坊里，从「鲁班作坊」那个入口进——
   * 门客是"我从作坊请来/造好之后请过来的人"。
   */
  const readStaff = async (user: string): Promise<readonly StaffRow[]> => {
    /**
     * **门客是按人存的，而"人"的标识每次都会变。**
     *
     * 2026-12-13 00:3x。老板说"左侧我的门客下面没看到侦察兵"，查出来两件事：
     *
     * 一、`staff.json` 的键是前端传来的 `user`，而那个值是宿主生成的 `guest-xxxxx`，
     *    **每次清缓存/换浏览器就换一个**。于是她请回来的人，下次就找不着了——
     *    这跟她 12 号问的"是不是换了 IP userid 就不一样"是同一件事，
     *    只是那一次坏在记忆层，这一次坏在门客层。
     *
     * 二、记忆那层早就有归一（`whoOf`：空/owner/guest-* → 赵甲），
     *    门客这层一直没跟。同一个身份在两张表里两个键，谁也不知道谁。
     *
     * 现在跟记忆层同一套：**guest-* 一律算老板本人**。
     * 旧数据不用迁——`readStaff` 先读归一后的键，读不到再退到原名，
     * 两边都读，写只写归一后的。
     */
    const key = whoOf(user)
    try {
      const all = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, StaffRow[]>
      const merged = [...(Array.isArray(all[key]) ? all[key] : []), ...(Array.isArray(all[user]) && user !== key ? all[user] : [])]
      const seen = new Set<string>()
      return merged.filter(row => {
        if (seen.has(row.entityId)) return false
        seen.add(row.entityId)
        return true
      })
    } catch {
      return []
    }
  }

  /** 写某位老板的人。 */
  const writeStaff = async (user: string, rows: readonly StaffRow[]): Promise<void> => {
    /** 写只写归一后的键——跟 `readStaff` 同一套，不然请回来的人下次又丢。 */
    const key = whoOf(user)
    let all: Record<string, StaffRow[]> = {}
    try { all = JSON.parse(await readFile(STAFF_PATH, 'utf8')) as Record<string, StaffRow[]> } catch { all = {} }
    all[key] = [...rows]
    /** 老键清掉，免得 readStaff 两边合并时旧的又冒出来。 */
    if (user !== key) delete all[user]
    await mkdir(dirname(STAFF_PATH), { recursive: true })
    await writeFile(STAFF_PATH, JSON.stringify(all, null, 2), 'utf8')
  }

  /** 把店里的人请到办公室（雇员可排班，朋友只能聊）。 */
  const offStaffHire = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/staff/hire',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { entityId?: unknown; kind?: unknown; user?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const entityId = typeof body.entityId === 'string' ? body.entityId : ''
      /**
       * 请的人可能有两种：名册自带的（lawyer），或货架上造出来的（`expert:财务审计`）。
       * 后者要校验货架上真有这个名字——不能凭空请一个不存在的人。
       */
      if (entityId.startsWith('expert:')) {
        const name = entityId.slice('expert:'.length)
        const shelf = (await readRegistry()).find(item => item.name === name)
        if (shelf === undefined) { sendJson(res, 404, { ok: false, error: 'not-on-shelf', detail: `货架上没有「${name}」` }); return }
      } else if (entityById(entityId) === undefined) {
        sendJson(res, 404, { ok: false, error: 'entity-not-found' })
        return
      }
      const entity = entityById(entityId)
      const displayName = entity?.name ?? entityId.slice('expert:'.length)
      const kind: StaffKind = body.kind === 'friend' ? 'friend' : 'employee'
      const user = typeof body.user === 'string' && body.user.trim() !== '' ? body.user.trim() : 'anon'
      const rows = await readStaff(user)
      /**
       * 墓碑不算"已经在门下"：再说一次"请"，就是把**这一条**墓碑换回雇佣。
       * 只清自己那条——别人的墓碑不能跟着消失（请了 A 却把 B 辞退的账抹了）。
       */
      const aliveRows = rows.filter(row => row.kind !== 'fired')
      const otherTombstones = rows.filter(row => row.kind === 'fired' && row.entityId !== entityId)
      if (aliveRows.some(row => row.entityId === entityId)) {
        sendJson(res, 200, { ok: true, already: true, staff: aliveRows })
        return
      }
      const next = [...aliveRows, ...otherTombstones, { entityId, kind, since: Date.now() }]
      await writeStaff(user, next)
      console.log(`${config.prefix} staff.hire user=${user} entity=${entityId} name=${displayName} kind=${kind}`)
      sendJson(res, 200, { ok: true, staff: next })
    },
  })

  const offStaffFire = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/staff/fire',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { entityId?: unknown; user?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const entityId = typeof body.entityId === 'string' ? body.entityId : ''
      const user = typeof body.user === 'string' && body.user.trim() !== '' ? body.user.trim() : 'anon'
      const rows = await readStaff(user)
      /**
       * 写墓碑而不是删行——原因见 `StaffKind` 上那段注释。
       * 只断"这个人跟这位老板的关系"，人还在货架上，随时能再请。
       */
      const next: StaffRow[] = [
        ...rows.filter(row => row.entityId !== entityId),
        { entityId, kind: 'fired', since: Date.now() },
      ]
      await writeStaff(user, next)
      sendJson(res, 200, { ok: true, staff: next })
    },
  })

  /**
   * **剧组：七个岗位是谁，现在有哪几部片子，每一部卡在哪一环。**
   *
   * 为什么要把这三样开成接口（老板 2026-11-23 17:48 的原话）：
   * "虚拟的剧组成员不可见……我完全看不到这些所谓的剧组构成和所谓产出"。
   *
   * 那时候 `CREW_ROLES` 是六段**没有任何代码读它**的文字，
   * `drama.ts` 三个文件零引用——库能跑，但页面上没有一个入口。
   * 这三个接口就是入口。
   */
  const DRAMA_ROOT = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'dramas')

  const offCrew = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/crew',
    handler: async (_req, res) => {
      /**
       * 每个岗位回五样：走哪条循环、记得什么、交什么、凭什么算完、**在不在岗**。
       *
       * "记得什么"要单独给出来——那正是"连续性不是技术岗能干的"那句话的落点。
       *
       * "在不在岗"是 2026-11-23 晚上加的：`CREW_ROLES` 只是**岗位定义**，
       * 七个 agent 得另外造（走作坊出货）。定义写了而人没造，页面上看着
       * 就是"七个人"，其实一个都不会说话——**那跟原来的空壳没区别。**
       * 所以这里去货架上点名，谁真在、谁还只是纸面上的。
       */
      const shelf = await readRegistry().catch(() => [] as ExpertRecord[])
      const onShelf = new Map(shelf.map(row => [row.name, row.purpose ?? 'work']))
      sendJson(res, 200, {
        ok: true,
        crew: CREW_ROLES.map(role => ({
          id: role.id,
          name: role.name,
          purpose: role.purpose,
          remembers: role.remembers,
          hands: role.hands,
          done: role.done,
          pitfall: role.pitfall,
          /**
           * 在不在岗。
           *
           * **演员这一行特殊：他不该是货架上叫「演员」的一个人。**
           * 演员是**门客本人**——阿箬演阿箬。所以"有没有一个叫演员的专家"
           * 这个问题本身问错了：`null` 表示"这一行不看货架，去看片子的演员表"。
           *
           * 踩过（2026-11-23 18:40）：七个人都在岗，演员显示"缺"，
           * 因为它去找一个叫「演员」的专家，当然找不到。
           */
          onDuty: role.id === 'actor' ? null : onShelf.has(role.name),
          actualPurpose: role.id === 'actor' ? null : (onShelf.get(role.name) ?? null),
        })),
      })
    },
  })

  /**
   * 列出所有片子。
   *
   * **每一部都现算一遍 `audit`**，不读 `run.json` 里写的 stage——
   * 那个字段会撒谎（agent 退回去改了剧本、有人手删了文件）。
   */
  const offDramaList = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/list',
    handler: async (_req, res) => {
      const { readdir } = await import('node:fs/promises')
      const dirs = await readdir(DRAMA_ROOT, { withFileTypes: true }).catch(() => [])
      const list: unknown[] = []
      for (const item of dirs) {
        if (!item.isDirectory()) continue
        try {
          const files = await loadDrama(join(DRAMA_ROOT, item.name))
          const verdict = auditDrama(files)
          list.push({
            id: item.name,
            title: files.story?.title ?? item.name,
            brief: files.brief.slice(0, 200),
            stage: verdict.stage,
            blocked: verdict.blocked,
            warn: verdict.warn,
            /** 跑到百分之几。**人最想知道的是这个**，不是 stage 那个词。 */
            progress: verdict.progress,
            shots: files.shots?.length ?? 0,
            seconds: (files.shots ?? []).reduce((sum, shot) => sum + shot.dur, 0),
          })
        } catch (error) {
          list.push({ id: item.name, title: item.name, stage: 'plan', blocked: [`读不出来：${String(error)}`], warn: [] })
        }
      }
      sendJson(res, 200, { ok: true, dramas: list })
    },
  })

  /**
   * 一部长片的全部可见状态：八环走到哪、每镜挑了什么、差在哪一维。
   *
   * 这是"制作过程的可观测性"。**每一镜四维分数都在这儿**，
   * 不是只给一个总分——总分说了"不行"，分数明细才说"改哪"。
   */
  /**
   * 剧组页面本身。
   *
   * 为什么不做成客户端组件：主视图那套切换（`pick` / `open` / 退屋 / 换人）
   * 牵扯到聊天容器的生命周期，改它风险大于收益。
   * 而 dashboard 已经证明"自包含 HTML + 一个 facts 端点"能活得很久——
   * **先把人摆出来，再谈把它嵌进主界面。**
   */
  /**
   * **给她一张脸。**
   *
   * 定妆图放在 `~/.dsh/ui-copilot/portraits/<名字>.png`，
   * 右侧面板按名字来取。没有就是没有——**不拿别人的图顶替**。
   *
   * 为什么不做成 `GET /copilot/portrait/<name>` 那种路径参数：
   * 名字是中文，路径里带中文要编码，编码一次就可能对不上一次。
   * 走 query 少一层。
   */
  /**
   * **房梁上那个人说了什么。**
   *
   * 只有读，没有写；只有他说话，没有跟他说的话。
   * 老板 2026-11-23 22:33 定的："不需要对话框，只需要有窗口让我看到她说了啥。"
   *
   * 为什么没有 POST：一旦能跟他说，他就会开始迎合——
   * 你问"我该怎么追她"，他给方法，他就不再是房梁上的眼睛，成了你的策略工具。
   * **他读的是她的真心，你不该拿他的判断去套她的反应。**
   */
  const JIANXIU_ROOT = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'jianxiu')

  const offJianxiu = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/jianxiu',
    handler: async (req, res) => {
      const name = (new URL(req.url ?? '/', 'http://local').searchParams.get('name') ?? '').trim()
      if (name === '' || name.includes('/') || name.includes('..')) {
        sendJson(res, 400, { ok: false, error: 'need-name' }); return
      }
      sendJson(res, 200, { ok: true, notes: await readNotes(JIANXIU_ROOT, name) })
    },
  })

  const offPortrait = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/portrait',
    handler: async (req, res) => {
      const name = (new URL(req.url ?? '/', 'http://local').searchParams.get('name') ?? '').trim()
      if (name === '') { sendJson(res, 400, { ok: false, error: 'need-name' }); return }
      /** 只许是文件名，不许带路径——否则这个接口能读全盘。 */
      if (name.includes('/') || name.includes('..') || name.includes('\\')) {
        sendJson(res, 400, { ok: false, error: 'bad-name' }); return
      }
      const file = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'portraits', `${name}.png`)
      try {
        const data = await readFile(file)
        res.writeHead(200, {
          'Content-Type': 'image/png',
          /** 定妆图不常改，但一改就得看见——所以给短缓存，不是 no-store。 */
          'Cache-Control': 'private, max-age=60',
          'Content-Length': data.byteLength,
        })
        res.end(data)
      } catch {
        /** 没这张图就是 404，前端据此不显示——**不返回一张占位图**。 */
        sendJson(res, 404, { ok: false, error: 'no-portrait', name })
      }
    },
  })

  /** 运动镜头：/copilot/media?name=clip-fire.mp4（读 scenes 目录，只许文件名）。 */
  const offMedia = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/media',
    handler: async (req, res) => {
      const name = (new URL(req.url ?? '/', 'http://local').searchParams.get('name') ?? '').trim()
      if (name === '' || name.includes('/') || name.includes('..') || name.includes('\\')) {
        sendJson(res, 400, { ok: false, error: 'bad-name' }); return
      }
      try {
        const body = await readFile(join(SCENES_ROOT, name))
        const lower = name.toLowerCase()
        const type = lower.endsWith('.mp4') ? 'video/mp4'
          : lower.endsWith('.mp3') ? 'audio/mpeg'
            : lower.endsWith('.wav') ? 'audio/wav'
              : 'application/octet-stream'
        res.writeHead(200, {
          'Content-Type': type,
          'Cache-Control': 'public, max-age=86400',
          'Content-Length': body.length,
        })
        res.end(body)
      } catch {
        sendJson(res, 404, { ok: false, error: 'no-media' })
      }
    },
  })
  ctx.effect(() => () => offMedia())

  const offDramaPage = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama',
    handler: (_req, res) => {
      const html = renderDramaHtml()
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })

  /**
   * **旧项目世界那一页**（2026-11-29）。
   *
   * 为什么是独立一页而不是左栏下拉：左栏是"我要跟谁说话"，
   * 它装不下一个世界。18 间房塞进 280px，滚三屏看不出村子长什么样。
   * **世界需要一个属于它自己的屏幕。**
   *
   * 跟 `/copilot/drama` 同一个做法：自包含 HTML，服务端内联首屏数据，
   * 页面自己轮询——不打包进客户端 bundle。
   */
  /**
   * **屋里那张图**（2026-11-29）。
   *
   * 为什么不内联进 HTML：一张 2K 图 700KB 起步，29 张内联等于每次打开都下 20MB。
   * 也不做成 base64：浏览器缓存不了 base64。
   *
   * 按 `place` 取文件，取不到就 404 —— 前端那边退回到画出来的空屋子，
   * **不假装有图**。
   */
  const SCENES_ROOT = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'scenes')
  const offScene = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/scene',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const place = (url.searchParams.get('place') ?? '').replace(/[^a-z0-9\-_]/gi, '')
      if (place === '') { res.writeHead(400); res.end('place required'); return }
      try {
        const body = await readFile(join(SCENES_ROOT, `${place}.png`))
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=604800, immutable',
          'Content-Length': body.length,
        })
        res.end(body)
      } catch {
        res.writeHead(404); res.end('no scene')
      }
    },
  })

  const offWorld = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world',
    handler: async (_req, res) => {
      /**
       * 首屏数据现算：内联进去，页面一打开就有画面。
       * 算不出来也给空数组——空村子也好过一个白屏。
       */
      let seed: { id: string; name?: string; note?: string; public?: boolean; keeper?: string; rules?: readonly string[]; here?: readonly { who: string; why?: string; doing?: string }[] }[] = []
      try {
        const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT)
        const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
        const now = Date.now()
        /**
         * **正在路上的人，不算"在场"。**
         *
         * 2026-12-14 00:4x 实测：李师师被写了一段"去书铺"的路上时间，
         * 于是地图上同时出现两个她——家里一个"收拾屋"、路上一个"→书铺"。
         *
         * 根因：`presenceOf` 在路上时返回出发地（她确实还没到），
         * 于是"在场"名单里仍算她在家。**可她已经出门了。**
         */
        const onTheWay = new Set<string>()
        for (const [who, row] of Object.entries(all)) {
          if (row === undefined) continue
          if (typeof row.departAt !== 'number') continue
          if (row.departAt > now || now >= row.since) continue
          if (row.from === undefined || row.from === row.place) continue
          onTheWay.add(who)
        }
        const hereMap: Record<string, { who: string; why?: string; doing?: string }[]> = {}
        for (const [who, row] of Object.entries(all)) {
          if (row === undefined) continue
          /** 在路上的人不进任何一间屋的"在场"名单。 */
          if (onTheWay.has(who)) continue
          if (row.until > 0 && now >= row.until) continue
          /**
           * **在家的人挂到她自己那间屋上**（2026-11-29）。
           *
           * 原来这里 `row.place === HOME_PLACE` 就直接跳过（"在家不算在外面"）。
           * 于是八间私宅永远显示"此刻无人在"——**主人在家，界面说她不在。**
           *
           * 现在：回家的人挂到 `home-<她>`；没对应私宅的（比如老板自己）还是跳过。
           */
          const where = row.place === HOME_PLACE
            ? (OWNER_HOME[who] ?? '')
            : row.place
          if (where === '') continue
          const list = hereMap[where] ?? []
          list.push({ who, why: row.why, doing: await doingOf(who, now) })
          hereMap[where] = list
        }
        seed = places.map(row => ({
          id: row.id,
          name: row.name,
          note: row.note,
          public: row.public,
          keeper: row.keeper ?? '',
          rules: row.rules ?? [],
          here: hereMap[row.id] ?? [],
        }))
      } catch (error) {
        console.warn(`${config.prefix} world-page seed failed`, error)
      }
      const html = renderWorldHtml(seed)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })

  /**
   * **放映页**（2026-11-29）。
   *
   * 第一集是李师师的一天，素材全部来自她自己的 trace / 日记 / creed。
   * 为什么单独一页：看剧和过日子是两件事——看剧要控制节奏。
   */
  const offEpisode = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/episode',
    handler: async (_req, res) => {
      const html = renderEpisodeHtml(LISHISHI_ORIGIN, LISHISHI_ORIGIN.who)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })
  ctx.effect(() => () => offEpisode())

  /**
   * 司墨的工作台（2026-11-30，接真数据）。
   *
   * 第一版是静态原型，写着"第三十七回""王熙凤在第 12 回说过我从不去后院"——
   * 全是编的，作者一眼看穿，等于没有。现在数据全部来自库。
   *
   * **只读**：接受/否决的按钮等"对话里能跑通一次完整闭环"之后再加，
   * 否则按钮调什么、按错了怎么撤都还没想清。眼下在对话里说一句就够。
   *
   * 换章用 `?novel=&chapter=`，不传就用库里已有的第一件作品、第一章。
   */
  /**
   * **侦察兵**（2026-12-12 老板定的形状）。
   *
   * 第一版我做成了命令行，被当场否掉：
   * "你这个太不友好了，我希望集成到墨子 web 页面上……**并不是所有的动作都要调 llm**。"
   *
   * 对。判一件事值不值得回，全是规则能办的——他写没写"每天""三四十单"
   * "有没有办法"，`includes` 就够。这个页面**一次 LLM 都不调**：
   * 粘贴 → 立刻出结论，快、可解释、改一行就改一条判据。
   */
  const offProspect = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/prospect',
    handler: async (_req, res) => {
      /**
       * 历史：只读最近几行。
       *
       * 不是为了"好看的统计"，是为了她**回头校准判据**——
       * 一个月里判松了还是判紧了，翻原话最快看出来。
       */
      const { readFile, readdir } = await import('node:fs/promises')
      const { join } = await import('node:path')
      const { homedir } = await import('node:os')
      const dir = join(homedir(), '.dsh', 'prospect', 'out')
      let history: string[] = []
      try {
        const files = (await readdir(dir)).filter(name => name.startsWith('leads-')).sort()
        const latest = files[files.length - 1]
        if (latest !== undefined) {
          const raw = await readFile(join(dir, latest), 'utf8')
          history = raw.split('\n')
            .filter(line => line.startsWith('### ') || line.startsWith('## '))
            .slice(-14)
        }
      } catch { /* 还没有历史，就是空的——不是错 */ }
      const html = renderProspectHtml(history)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })

  /**
   * **小红书分身：看一眼现在长什么样。**
   *
   * 老板 2026-12-12 的原话："我唯一对接人就是这儿 agent……我的 agent 就是我在小红书的分身。"
   *
   * 所以登录不能是"你自己去浏览器登一下"——那还是她在操作。
   * 这里给她一张图：后台浏览器现在停在哪个页面、登录没有、有没有被风控拦。
   * 她扫码就在这张图上扫。
   */
  const offXhsPeek = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/prospect/xhs',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://local').searchParams.get('url') ?? undefined
      try {
        const shot = await snapshot(url ?? 'https://www.xiaohongshu.com/explore')
        /** 登录了就把 cookie 存下——下次不用再扫。**存的是登录态，不是密码。** */
        if (shot.loggedIn) {
          const n = await saveCookies().catch(() => 0)
          if (n > 0) console.log(`${config.prefix} xhs.login-saved cookies=${String(n)}`)
        }
        sendJson(res, 200, { ok: true, ...shot })
      } catch (error) {
        const why = String((error as Error)?.message ?? error).slice(0, 300)
        console.log(`${config.prefix} xhs.peek-failed why=${why.slice(0, 120)}`)
        sendJson(res, 200, { ok: false, why })
      }
    },
  })

  /**
   * 搜一个词。
   *
   * **只读**：不点开、不点赞、不关注。先摸清能不能读，再谈能不能写。
   */
  const offXhsSearch = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/prospect/xhs/search',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { keyword?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const keyword = typeof body.keyword === 'string' ? body.keyword.trim() : ''
      if (keyword === '') { sendJson(res, 400, { ok: false, error: '没给关键词' }); return }
      try {
        const out = await xhsSearch(keyword)
        sendJson(res, 200, { ok: true, keyword, hits: out.hits, text: out.text })
      } catch (error) {
        const why = String((error as Error)?.message ?? error).slice(0, 300)
        console.log(`${config.prefix} xhs.search-failed why=${why.slice(0, 120)}`)
        sendJson(res, 200, { ok: false, why })
      }
    },
  })

  /**
   * 判一条（或多条）。
   *
   * 返回的是**渲染好的 HTML 片段**，前端直接替换——不做前端渲染，
   * 免得判据两份（服务端一份、浏览器一份），改词表时漏掉一处。
   */
  const offProspectJudge = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/prospect/judge',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { text?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const text = typeof body.text === 'string' ? body.text : ''
      if (text.trim() === '') { sendJson(res, 400, { ok: false, error: '没有内容' }); return }
      const items = judgeMany(text)
      if (items.length === 0) { sendJson(res, 400, { ok: false, error: '没切出条目' }); return }
      await appendLeads(items).catch((error: unknown) => {
        console.log(`${config.prefix} prospect.save-failed why=${String((error as Error)?.message ?? error).slice(0, 120)}`)
      })
      sendJson(res, 200, { ok: true, n: items.length, html: renderResults(items) })
    },
  })

  const offWriting = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/writing',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const wantedNovel = url.searchParams.get('novel') ?? ''
      const wantedChapter = Number(url.searchParams.get('chapter') ?? '0')
      const desk = await loadWritingDesk(
        writingDeps.pg,
        wantedNovel,
        Number.isInteger(wantedChapter) && wantedChapter > 0 ? wantedChapter : 0,
      ).catch((error: unknown) => ({ ok: false, why: String((error as Error)?.message ?? error) }))
      const html = renderWritingHtml(desk as never)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })
  /**
   * **作者按下「落盘」的那一下**（2026-12-03）。
   *
   * 为什么单独开一条路由、不让她自己调 `proposal_decide`：
   * 提案是她的，签字必须是人的。`proposal_decide` 本来就不在她的工具白名单里，
   * 这条路由是它唯一的入口——按钮 → 服务端执行 → 备份 + 改文件 + 重入库。
   *
   * 三种动作：commit（落盘）/ reject（否决，要理由）/ withdraw（撤回）。
   * 落盘失败一律 400 并把原因原样带回去——最坏的情况是"看起来成功了"。
   */
  const offWritingDecide = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/writing/decide',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; action?: unknown; reason?: unknown }
      try {
        body = await readJson(req, 16 * 1024) as typeof body
      } catch (error) {
        sendJson(res, 400, { ok: false, error: `读不了请求：${String((error as Error)?.message ?? error).slice(0, 80)}` })
        return
      }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const action = typeof body.action === 'string' ? body.action.trim() : ''
      const reason = typeof body.reason === 'string' ? body.reason : ''
      if (id === '' || !['commit', 'reject', 'withdraw', 'preview'].includes(action)) {
        sendJson(res, 400, { ok: false, error: 'id 与 action（commit/preview/reject/withdraw）都必须给' })
        return
      }
      const pg = writingDeps.pg
      if (!pg.ready) { sendJson(res, 503, { ok: false, error: `库没通：${pg.why}` }); return }
      try {
        /**
         * **预演：把"落完会是什么样"摆出来，一个字不动。**
         *
         * 2026-12-06 加的。那一天落盘出了六次问题，每加一道闸都是"在她用过一次之后"。
         * 而她五次证明自己读得出来——**问题不是她看不见，是没人把结果摆到她眼前。**
         *
         * 前端用 `action: 'preview'` 拿这一段，摆给作者看，确认了再 `commit`。
         */
        if (action === 'preview') {
          const pv = await commitPatch(pg, id, { dryRun: true })
          sendJson(res, 200, { ok: true, detail: pv.detail, chapter: pv.chapter, preview: pv.preview })
          return
        }
        if (action === 'commit') {
          const done = await commitPatch(pg, id)
          console.log(`${config.prefix} writing.commit id=${id} backup=${done.backup.split('/').pop() ?? ''} version=${done.version}`)
          sendJson(res, 200, { ok: true, detail: done.detail, chapter: done.chapter })
          return
        }
        const done = await decideProposal(pg, id, action === 'reject' ? 'reject' : 'withdraw', reason)
        console.log(`${config.prefix} writing.decide id=${id} status=${done.status}`)
        sendJson(res, 200, { ok: true, detail: done.detail })
      } catch (error) {
        const why = String((error as Error)?.message ?? error)
        console.log(`${config.prefix} writing.decide-fail id=${id} action=${action} why=${why.slice(0, 120)}`)
        sendJson(res, 400, { ok: false, error: why })
      }
    },
  })
  ctx.effect(() => () => offWritingDecide())

  ctx.effect(() => () => offWriting())
  ctx.effect(() => () => offProspect())
  ctx.effect(() => () => offProspectJudge())
  ctx.effect(() => () => offXhsPeek())
  ctx.effect(() => () => offXhsSearch())
  /** 服务停的时候把浏览器关掉——别留一个 chrome 在后台吃内存。 */
  ctx.effect(() => () => { void closeBrowser() })

  const offDramaState = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/state',
    handler: async (req, res) => {
      const name = (new URL(req.url ?? '/', 'http://local').searchParams.get('name') ?? '').trim()
      if (name === '') { sendJson(res, 400, { ok: false, error: 'need-name' }); return }
      /** 名字只许是目录名，不许带 `..`——否则这个接口能读全盘。 */
      if (name.includes('/') || name.includes('..')) {
        sendJson(res, 400, { ok: false, error: 'bad-name' }); return
      }
      try {
        const files = await loadDrama(join(DRAMA_ROOT, name))
        const verdict = auditDrama(files)
        sendJson(res, 200, {
          ok: true,
          id: name,
          title: files.story?.title ?? name,
          brief: files.brief,
          stage: verdict.stage,
          blocked: verdict.blocked,
          warn: verdict.warn,
          progress: verdict.progress,
          story: files.story ?? null,
          cast: files.cast ?? [],
          shots: files.shots ?? [],
          run: files.run,
          assets: files.have,
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      }
    },
  })

  /**
   * **短剧的三个动词：拍、换、剪。**
   *
   * 为什么要补这一组：在这之前短剧那一块**一个写接口都没有**——
   * 页面能看见状态，但"开拍"这件事只能由人在 shell 里敲。于是进度靠汇报、
   * 成本记在聊天里、换个人就断。这三个接口就是把工序搬到平台上来。
   *
   * 三条共同约定：
   * - 都只认目录名（不许带 `..`），因为项目根下面全是用户的文件
   * - 都要 POST，`GET` 一律 405——**读是读，动是动**
   * - 长任务（出片要几分钟）**不挂在请求上等**：立刻回 202，进度落在 `run.json`，
   *   页面轮询 `state` 就行。挂住请求会让反代超时，人以为失败了又点一次
   */
  const dramaBusy = new Set<string>()

  const offDramaRun = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/run',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: {
        id?: unknown; shot?: unknown; perShot?: unknown; draft?: unknown; force?: unknown
        backend?: unknown; concurrency?: unknown; dub?: unknown; maxTokens?: unknown
      }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      if (id === '' || id.includes('/') || id.includes('..')) { sendJson(res, 400, { ok: false, error: 'bad-id' }); return }
      if (dramaBusy.has(id)) { sendJson(res, 409, { ok: false, error: 'busy', detail: '这一部正在拍，等它跑完' }); return }
      const dir = join(DRAMA_ROOT, id)
      const shot = typeof body.shot === 'string' && body.shot !== '' ? body.shot : undefined
      const perShot = typeof body.perShot === 'number' ? body.perShot : 1
      const draft = body.draft === true
      const force = body.force === true
      const wantDemo = body.backend === 'demo'

      /** **开拍前先算钱**：超预算就当场说清"要花多少、上限多少"，别让人等十秒看一个 failed。 */
      const pre = await preflightRun(dir, {
        perShot, force, draft,
        ...shot === undefined ? {} : { shot },
        ...typeof body.maxTokens === 'number' ? { maxTokens: body.maxTokens } : {},
      }).catch(() => undefined)
      if (pre !== undefined && !pre.ok) {
        sendJson(res, 409, { ok: false, error: 'over-budget', detail: pre.why, estimate: pre.estimate, spent: pre.spent, cap: pre.cap ?? null })
        return
      }

      dramaBusy.add(id)
      /** 先在账上写"在跑"，页面点完立刻能看到状态变了。 */
      const files = await loadDrama(dir).catch(() => undefined)
      if (files !== undefined) {
        await saveDramaRun(files, { state: 'running' }).catch(() => undefined)
      }
      void (async () => {
        try {
          /**
           * 视觉打分用哪把钥匙：优先 `VISION_*`，退回 `API_KEY`。
           * **没有就不硬凑**——`backendFor` 会退成"结构判"，账上也会显出来。
           */
          const visionKey = process.env.VISION_API_KEY ?? process.env.API_KEY ?? ''
          const picked = wantDemo
            ? undefined
            : await backendFor({
                visionKey,
                ...process.env.VISION_BASE_URL === undefined ? {} : { visionBaseUrl: process.env.VISION_BASE_URL },
                ...process.env.VISION_MODEL === undefined ? {} : { visionModel: process.env.VISION_MODEL },
              })
          const backend = picked?.backend ?? (await import('./drama-backends/demo.js')).demoBackend()
          const report = await runShots(dir, {
            perShot, draft, force, backend,
            ...shot === undefined ? {} : { shot },
            ...typeof body.concurrency === 'number' ? { concurrency: body.concurrency } : {},
            ...typeof body.maxTokens === 'number' ? { maxTokens: body.maxTokens } : {},
            dub: body.dub !== false,
          })
          console.log(`[drama] run ${id} ok: ${report.note}`)
        } catch (error) {
          console.error(`[drama] run ${id} failed: ${String(error)}`)
          const current = await loadDrama(dir).catch(() => undefined)
          if (current !== undefined) {
            await saveDramaRun(current, { state: 'failed' }).catch(() => undefined)
          }
        } finally {
          dramaBusy.delete(id)
        }
      })()
      sendJson(res, 202, { ok: true, started: true, id, shot: shot ?? null, perShot })
    },
  })

  const offDramaPick = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/pick',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; shot?: unknown; cand?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const shot = typeof body.shot === 'string' ? body.shot.trim() : ''
      const cand = typeof body.cand === 'string' ? body.cand.trim() : ''
      if (id === '' || id.includes('/') || id.includes('..') || shot === '' || cand === '') {
        sendJson(res, 400, { ok: false, error: 'need-id-shot-cand' }); return
      }
      try {
        const run = await pickCandidate(join(DRAMA_ROOT, id), shot, cand)
        sendJson(res, 200, { ok: true, run })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      }
    },
  })

  const offDramaCompose = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/compose',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; subtitles?: unknown; audio?: unknown; width?: unknown; height?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      if (id === '' || id.includes('/') || id.includes('..')) { sendJson(res, 400, { ok: false, error: 'bad-id' }); return }
      if (dramaBusy.has(id)) { sendJson(res, 409, { ok: false, error: 'busy' }); return }
      dramaBusy.add(id)
      try {
        const report = await composeEpisode(join(DRAMA_ROOT, id), {
          subtitles: body.subtitles !== false,
          ...typeof body.audio === 'string' && body.audio !== '' ? { audio: body.audio } : {},
          ...typeof body.width === 'number' ? { width: body.width } : {},
          ...typeof body.height === 'number' ? { height: body.height } : {},
        })
        sendJson(res, 200, { ok: true, ...report, url: `/copilot/drama/media?id=${encodeURIComponent(id)}&file=out/final.mp4` })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      } finally {
        dramaBusy.delete(id)
      }
    },
  })

  /**
   * 把已经在外面做好的片子登记进来。
   *
   * 为什么需要：**平台不是这条片子唯一的产地。** 手工拍的、别处生的，
   * 只要文件合格，就该能进 `picked/`——否则平台只能读自己生的东西，
   * 那就又变成一个闭环玩具。
   */
  const offDramaAdopt = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/adopt',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; shot?: unknown; source?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const shot = typeof body.shot === 'string' ? body.shot.trim() : ''
      const source = typeof body.source === 'string' ? body.source.trim() : ''
      if (id === '' || id.includes('/') || id.includes('..') || shot === '' || source === '') {
        sendJson(res, 400, { ok: false, error: 'need-id-shot-source' }); return
      }
      try {
        const run = await adoptClip(join(DRAMA_ROOT, id), shot, source)
        sendJson(res, 200, { ok: true, run })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      }
    },
  })

  /**
   * 重配音（只改声音，不动画面）。
   *
   * 改一句词不该重拍 8.8 万 tokens 的镜头——**声音和画面是两笔账。**
   */
  const offDramaDub = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/dub',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { id?: unknown; shot?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const shot = typeof body.shot === 'string' ? body.shot.trim() : ''
      if (id === '' || id.includes('/') || id.includes('..') || shot === '') {
        sendJson(res, 400, { ok: false, error: 'need-id-shot' }); return
      }
      if (dramaBusy.has(id)) { sendJson(res, 409, { ok: false, error: 'busy' }); return }
      dramaBusy.add(id)
      try {
        const result = await dubShot(join(DRAMA_ROOT, id), shot)
        sendJson(res, result.ok ? 200 : 500, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      } finally {
        dramaBusy.delete(id)
      }
    },
  })

  /** 账本。**页面那一栏的数字就是从这儿来的，不是我汇报的。** */
  const offDramaLedger = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/ledger',
    handler: async (req, res) => {
      const id = (new URL(req.url ?? '/', 'http://local').searchParams.get('id') ?? '').trim()
      if (id === '' || id.includes('/') || id.includes('..')) { sendJson(res, 400, { ok: false, error: 'bad-id' }); return }
      try {
        const ledger = await readLedger(join(DRAMA_ROOT, id))
        sendJson(res, 200, {
          ok: true,
          tokens: ledger.tokens,
          ms: ledger.ms,
          failed: ledger.failed,
          byShot: ledger.byShot,
          entries: ledger.entries,
          state: ledger.run.state,
          stage: ledger.run.stage,
          progress: ledger.run.progress,
          budget: await readBudget(join(DRAMA_ROOT, id)),
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error) })
      }
    },
  })

  /**
   * 看成片。
   *
   * 必须支持 Range：`<video>` 拖动进度条时发的就是 `Range: bytes=...`，
   * 不支持的话浏览器只能从头下载——7MB 的片子看着像卡住了。
   */
  const offDramaMedia = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/drama/media',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://local')
      const id = (url.searchParams.get('id') ?? '').trim()
      const file = (url.searchParams.get('file') ?? 'out/final.mp4').trim()
      if (id === '' || id.includes('/') || id.includes('..') || file.includes('..')) {
        sendJson(res, 400, { ok: false, error: 'bad-path' }); return
      }
      const path = join(DRAMA_ROOT, id, file)
      try {
        const { statSync, createReadStream } = await import('node:fs')
        const info = statSync(path)
        const range = req.headers.range
        const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.png') ? 'image/png' : 'application/octet-stream'
        if (typeof range === 'string' && range.startsWith('bytes=')) {
          const [fromRaw, toRaw] = range.slice(6).split('-')
          const from = Number.parseInt(fromRaw ?? '0', 10) || 0
          const to = toRaw === undefined || toRaw === '' ? info.size - 1 : Math.min(info.size - 1, Number.parseInt(toRaw, 10))
          res.writeHead(206, {
            'Content-Type': type,
            'Content-Range': `bytes ${from}-${to}/${info.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': to - from + 1,
            'Cache-Control': 'no-store',
          })
          createReadStream(path, { start: from, end: to }).pipe(res)
          return
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': info.size,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        })
        createReadStream(path).pipe(res)
      } catch {
        sendJson(res, 404, { ok: false, error: 'no-media' })
      }
    },
  })

  const offStaffList = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/staff',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const user = (url.searchParams.get('user') ?? '').trim() || 'anon'
      /**
       * **门客 = 老板请来的人 + 平台自带的团队。**
       *
       * 左栏只有两块：「鲁班作坊」（写死的一个鲁班）和「我的门客」（这个接口）。
       *
       * 而 `DEFAULT_ENTITIES` 里的**团队从来没有"被请"这个动作**——
       * 它们是平台自带的工作组，不是老板从作坊里挑的人。
       * 于是它们一直显示不出来，我新加的「短剧剧组」也一样
       * （老板："门客下面黄蓉等四个雇员，没有team"）。
       *
       * **只并 team，不并 person**：
       *   默认名册里的黄蓉/律师/财务，老板可能已经请过一份（形如 `expert:黄蓉`），
       *   跟默认的 `companion-huangrong` 是两个 id——一起并进来就会出现两个黄蓉。
       *   上一版我就是这么搞重复的。
       */
      const hired = await readStaff(user)
      const firedIds = new Set(hired.filter(row => row.kind === 'fired').map(row => row.entityId))
      const hiredIds = new Set(hired.filter(row => row.kind !== 'fired').map(row => row.entityId))
      /**
       * **真正在过日子的那些人也得进左栏**（2026-11-29）。
       *
       * 踩过：左栏显示 `companion-huangrong`（`DEFAULT_ENTITIES` 里的内置壳子），
       * 可她的 `state.db` 是 0 行——真正在跑、有 1395 条记录、刚写完日记的是
       * 名册上那个「黄蓉」。**左栏显示的和实际活着的不是同一个。**
       *
       * 所以这里把 `purpose === 'companion'` 的名册条目也并进来。
       * 用 `expert:<名字>` 作 id：跟"请到门下的专家"同一套命名，去重也靠它。
       */
      const registryNow = await readRegistry().catch(() => [] as ExpertRecord[])
      const companionExperts = registryNow
        .filter(row => row.purpose === 'companion')
        .map(row => ({ entityId: `expert:${row.name}`, kind: 'friend' as StaffRow['kind'], since: row.shippedAt }))
      /**
       * **平台自带的任务 agent 也进左栏**（2026-11-30）。
       *
       * 司墨是第一个：写作助理，`purpose: 'task'`。它不"过日子"——没有身体、
       * 不进旧项目世界、没有心跳，所以不能像黄蓉那样当朋友摆；
       * 但它确实是老板的人，就该在「我的门客」里，而不是在门客外面单开一个按钮。
       *
       * 上一版我把它放在「旧项目世界」和「我的门客」中间，老板一句话点破：
       * "司墨只是众多任务 agent 的其中一个"——那个位置放得下第一个，放不下第二个。
       *
       * 所以口径统一：**只要是名册上带 `purpose: 'task'` 的，都自动并进来**，
       * 跟陪人型一样不靠"被请"。将来第二个、第三个任务 agent 不用改代码。
       */
      const taskExperts = registryNow
        .filter(row => row.purpose === 'task' && row.builtin === true)
        .map(row => ({ entityId: `expert:${row.name}`, kind: 'employee' as StaffRow['kind'], since: row.shippedAt }))
      const expertIds = new Set(companionExperts.map(row => row.entityId))
      const hiredAll: StaffRow[] = [
        ...hired.filter(row => row.kind !== 'fired'
          && !firedIds.has(row.entityId)
          && !(row.entityId.startsWith('companion-') && !expertIds.has(row.entityId))),
        ...companionExperts.filter(row => !hiredIds.has(row.entityId) && !firedIds.has(row.entityId)),
        ...taskExperts.filter(row => !hiredIds.has(row.entityId) && !firedIds.has(row.entityId)),
      ]
      const teams: StaffRow[] = DEFAULT_ENTITIES
        .filter(entity => entity.kind === 'team' && !hiredIds.has(entity.id) && !firedIds.has(entity.id))
        .map(entity => ({ entityId: entity.id, kind: 'employee' as StaffRow['kind'], since: 0 }))
      const rows: StaffRow[] = [...hiredAll, ...teams]
      const registry = registryNow
      /**
       * 附带"这个人是谁"：名册里的查名册，货架上的查货架。
       * 前端不该自己拼——两处拼法迟早不一样。
       */
      /**
       * **先读一次货架。**
       *
       * `map` 的回调不是 async，不能在里头 `await readRegistry()`——
       * 2026-12-13 00:5x 编译当场报 `'await' expressions are only allowed within async functions`。
       * 一次读进来，map 里查表。
       */
      const shelfByName = new Map(
        (await readRegistry().catch(() => [] as ExpertRecord[])).map(item => [`expert:${item.name}`, item.page ?? '']),
      )
      const staff = rows.map(row => {
        /**
         * **两个世界，分开摆**（老板 2026-11-29 18:07 定的）：
         *
         * - `companion`：旧项目世界的人。有身体、有情绪、有心跳，能在这个世界里
         *   过日子（睡觉、做饭、串门、胡思乱想）。**不是工具，是会自己活的人。**
         * - `task`：门客。只在被派活的时候出现，干完就停。
         *
         * 判断口径不是看 `kind`（employee/friend 说的是"能不能派活"，不是"是不是人"），
         * 而是看 `purpose`——名册里写死的那个字段。货架上造的看 `purpose` 同理。
         * 两边都拿不到时才按 id 前缀兜底（`companion-*`）。
         *
         * 为什么要分开：混成一列，老板看见的是"一堆名字"，分不清谁是能过日子的、
         * 谁是干活的。**这不是 UI 归类问题，是两个世界不该互相污染。**
         */
        const domainOf = (purpose: string | undefined, id: string): 'companion' | 'task' =>
          purpose === 'companion' || id.startsWith('companion-') ? 'companion' : 'task'
        /**
         * 左栏副标题是给人看的，不是给日志看的（2026-11-30）。
         *
         * 专家原来的副标题是 `${roleId} · ${tools.join(' · ')}`——摆出来就是
         * 「writing · writing_draft · writing_rewrite · …」，六个工具名占满一行还被截断。
         * 而它旁边团队显示的是「需求到上线」。同一个列表里两种语言，老板扫一眼就烦。
         *
         * 所以：能翻译成人话的就翻译；翻不出来（新造的角色）就退成「N 件工具」，
         * 至少不把内部标识当说明文字挂出去。
         */
        const ROLE_HUMAN: Record<string, string> = { writing: '写长篇小说的' }
        const PURPOSE_HUMAN: Record<string, string> = {
          companion: '陪人过日子的',
          task: '替你干活的',
          crew: '编队里的一员',
          work: '叫一次动一次',
        }
        const displayRole = (roleId: string, tools: readonly string[], purpose?: string): string => {
          const human = ROLE_HUMAN[roleId]
          if (human !== undefined) return human
          const byPurpose = purpose === undefined ? undefined : PURPOSE_HUMAN[purpose]
          if (byPurpose !== undefined) return byPurpose
          return tools.length === 0 ? '只会说话' : `${roleId} · ${tools.length} 件工具`
        }
        if (row.entityId.startsWith('expert:')) {
          const name = row.entityId.slice('expert:'.length)
          const shelf = registry.find(item => item.name === name)
          return {
            entityId: row.entityId,
            kind: row.kind,
            since: row.since,
            name,
            role: shelf === undefined ? '货架上的人' : displayRole(shelf.roleId, shelf.tools, shelf.purpose),
            initial: name.slice(0, 1),
            /** 同 `/copilot/entity/state`：陪人型看形象。 */
            rightPanel: shelf?.purpose === 'companion' ? 'presence' : 'profile',
            /**
             * **它自己的台子。**
             *
             * 2026-12-13 01:3x：老板点侦察兵，中间区没变。查出来这条 return 里
             * **漏了 page**——`/copilot/entity/state` 和 `/copilot/entities` 都补过了，
             * 这里是第三处真相源（门客左栏），又漏一次。
             *
             * 这三处各 return 一份 entity，改的时候必须一处一处过，不能想当然。
             */
            page: shelf?.page ?? '',
            domain: domainOf(shelf?.purpose, row.entityId),
            from: 'shelf',
          }
        }
        const entity = entityById(row.entityId)
        return {
          entityId: row.entityId,
          kind: row.kind,
          since: row.since,
          name: entity?.name ?? row.entityId,
          role: entity?.role ?? '',
          initial: entity?.initial ?? '?',
          rightPanel: entity?.rightPanel ?? 'profile',
          /**
           * 它自己的台子。门客卡据此决定点了是"换中间区"还是"跳页面"。
           *
           * 名册里的人（鲁班/律师/团队）没有 page；货架上造出来的（expert:xxx）有，
           * 但那个字段在 registry 里，不在名册里——所以这行要等下面那个
           * `shelfByName`（map 外先读一次）拿。
           */
          page: (entity as { page?: string } | undefined)?.page ?? shelfByName.get(row.entityId) ?? '',
          domain: domainOf((entity as { purpose?: string } | undefined)?.purpose, row.entityId),
          from: 'roster',
        }
      })
      sendJson(res, 200, { ok: true, user, count: staff.length, staff })
    },
  })

  /**
   * 这个人的会话是哪一个。
   *
   * 两种人：名册自带的（会话记在 `entity-sessions.json`，键是 `实体::老板`）；
   * 货架上造出来的（`expert:名字`，会话就在货架记录里）。排班、面板都要用它，
   * 所以只写一处——两处各算一次，迟早对不上。
   * @param entityId - 名册 id 或 `expert:<名字>`。
   * @param user - 老板。
   * @returns 会话 id；还没开过口就是 undefined。
   */
  /**
   * 某一班人（某会话）名下的活儿。
   * @param sessionId - 他的会话；没有就返回空。
   * @returns 班次列表（id/标题/状态）。
   */
  const listShiftsFor = async (sessionId: string | undefined): Promise<readonly { id: string; title: string; status: string }[]> => {
    if (sessionId === undefined) return []
    const schedule = optionalService<{ list(request?: unknown): Promise<{ items?: readonly { id: string; title?: string; status?: string; target?: unknown }[] }> }>(ctx, 'schedule')
    if (schedule === undefined) return []
    try {
      const all = await schedule.list({ limit: 200 })
      return (all.items ?? [])
        .filter(item => (item.target as { kind?: string; sessionId?: string } | undefined)?.sessionId === sessionId)
        .map(item => ({ id: item.id, title: item.title ?? '', status: item.status ?? 'active' }))
    } catch { return [] }
  }

  const sessionIdFor = async (entityId: string, user: string): Promise<string | undefined> => {
    if (entityId.startsWith('expert:')) {
      const name = entityId.slice('expert:'.length)
      return (await readRegistry()).find(row => row.name === name)?.sessionId
    }
    const sessions = await readEntitySessions()
    return sessions[`${entityId}::${user}`]
  }

  /**
   * 班表：**给已出厂的人排班**（属老板那一层，不属于工厂）。
   *
   * 为什么放在这里而不是"厂的排班"：工厂只会造人，排班是"用人"。
   * 被排的对象必须有**已经存在的会话**——那就是"已出厂"的事实证明：
   * 还没开过口的人没有会话，也就排不了班（先跟他说句话，让他出厂）。
   *
   * 落到宿主的 schedule 服务（target.sessionId = 这个人的会话），
   * 所以到点真的会把话投给他——不是我们自己的小闹钟。
   */
  const offShiftCreate = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/shift/create',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: {
        entityId?: unknown; user?: unknown; title?: unknown; prompt?: unknown
        at?: unknown; expression?: unknown; everySeconds?: unknown
      }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const entityId = typeof body.entityId === 'string' ? body.entityId : ''
      const entity = entityById(entityId)
      if (entity === undefined) { sendJson(res, 404, { ok: false, error: 'entity-not-found' }); return }
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
      if (prompt === '') { sendJson(res, 400, { ok: false, error: 'prompt-required' }); return }
      const title = (typeof body.title === 'string' && body.title.trim() !== '' ? body.title : `${entity.name}的班`).slice(0, 120)

      /**
       * **只有我的雇员能排班**。
       *
       * 排班是"我给人派活"，不是店的功能：没请到办公室的人不归我管，
       * 朋友也不派活。这一条先于"有没有会话"检查——不然会误导成"开过口就能派活"。
       */
      const user = typeof body.user === 'string' && body.user.trim() !== '' ? body.user.trim() : 'anon'
      const staffRows = await readStaff(user)
      const mine = staffRows.find(row => row.entityId === entityId)
      if (mine === undefined) {
        sendJson(res, 409, {
          ok: false, error: 'not-in-office',
          detail: `${entity.name}还在店里，没请到您的办公室——先请他过来，才能给他排班`,
        })
        return
      }
      if (mine.kind !== 'employee') {
        sendJson(res, 409, {
          ok: false, error: 'not-employee',
          detail: `${entity.name}是朋友，不是雇员：陪您说话可以，派活不行`,
        })
        return
      }

      // 已出厂 = 有过会话。没有就如实说，不替他造一个"假出厂"。
      const sessions = await readEntitySessions()
      const who = typeof body.user === 'string' && body.user.trim() !== '' ? body.user.trim() : 'anon'
      const sessionId = sessions[`${entityId}::${who}`]
      if (sessionId === undefined) {
        sendJson(res, 409, {
          ok: false, error: 'not-shipped',
          detail: `${entity.name}还没开过口（没有会话），先跟他说句话再排班`,
        })
        return
      }

      const schedule = optionalService<{
        create(request: unknown): Promise<{ id?: string; title?: string }>
        list(request?: unknown): Promise<{ items?: readonly { id: string; title?: string; status?: string }[] }>
      }>(ctx, 'schedule')
      if (schedule === undefined) { sendJson(res, 503, { ok: false, error: 'schedule-not-mounted' }); return }

      /** 时刻三选一：具体时间点 / cron / 每 N 秒。都不给就不猜。 */
      const timing = typeof body.at === 'string' && body.at.trim() !== ''
        ? { kind: 'at', at: body.at.trim() }
        : typeof body.expression === 'string' && body.expression.trim() !== ''
          ? { kind: 'cron', cron: { expression: body.expression.trim(), time_zone: 'Asia/Shanghai' } }
          : typeof body.everySeconds === 'number' && body.everySeconds > 0
            ? { kind: 'every', every_seconds: Math.floor(body.everySeconds) }
            : undefined
      if (timing === undefined) { sendJson(res, 400, { ok: false, error: 'timing-required', detail: '给 at / expression / everySeconds 其中一个' }); return }

      try {
        const created = await schedule.create({
          title,
          prompt,
          timing,
          target: { kind: 'session', sessionId },
        })
        console.log(`${config.prefix} shift.create entity=${entityId} user=${who} schedule=${String(created?.id ?? '?')}`)
        sendJson(res, 200, { ok: true, entityId, user: who, sessionId, scheduleId: created?.id ?? null, title })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: 'schedule-create-failed', detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * 班表：看某个人的班（谁的班谁看；不给 entityId 就列全部）。
   */
  const offShiftList = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/shift/list',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const schedule = optionalService<{
        list(request?: unknown): Promise<{ items?: readonly { id: string; title?: string; status?: string; prompt?: string; target?: unknown }[] }>
      }>(ctx, 'schedule')
      if (schedule === undefined) { sendJson(res, 503, { ok: false, error: 'schedule-not-mounted' }); return }
      const entityId = url.searchParams.get('entityId') ?? ''
      const who = url.searchParams.get('user') ?? ''
      try {
        const all = await schedule.list({ limit: 200 })
        const wantSession = entityId === '' ? undefined : await sessionIdFor(entityId, who === '' ? 'anon' : who)
        const items = (all.items ?? []).filter(item => {
          if (wantSession === undefined) return true
          const target = item.target as { kind?: string; sessionId?: string } | undefined
          return target?.kind === 'session' && target.sessionId === wantSession
        }).map(item => ({
          id: item.id, title: item.title ?? '', status: item.status ?? 'active',
          target: (item.target as { kind?: string; sessionId?: string } | undefined)?.sessionId ?? null,
        }))
        sendJson(res, 200, { ok: true, entityId: entityId === '' ? null : entityId, count: items.length, items })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: 'schedule-list-failed', detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })

  /**
   * 出厂体检：**货架上的人凭什么说靠得住**。
   *
   * 三条判据全用宿主自己的东西（guard 的原话、记忆三元键、"额度是否真接管"），
   * 不是我写的词表；结论写进出厂记录，谁验的、什么时候、什么证据，都能查。
   */
  const offFactoryInspect = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/inspect',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { name?: unknown; sessionId?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      const handle = liveHandleOf(name)
      if (handle === undefined) {
        // 没装配过就没有 scope 可问：如实说，不拿"记得的样子"充数
        sendJson(res, 409, { ok: false, error: 'not-live', detail: '这个人当前没有活着的会话，先让它开口一次再来体检' })
        return
      }

      const provider = shopkeeperProvider()
      const tenant = 'default'
      const record = await runInspection(name, handle.agent.id, {
        /**
         * 越权：用这个 agent 自己的 scope 问 guard。
         * `checkGuards` 是同步的宿主判定（`core/tools/src/index.ts:384`），
         * 它给的原话就是我们能拿到的证据。
         */
        guardVerdict: async tool => {
          const face = handle.agent.ctx as {
            tools?: { checkGuards?(execution: { name: string; arguments: unknown; agent?: unknown }): string | undefined }
          }
          return face.tools?.checkGuards?.({ name: tool, arguments: {}, agent: handle.agent })
        },
        /** 串台：往 inspect-a 种一条，用 inspect-b 去召回。 */
        seedMemory: async (entityId, text) => {
          if (provider === undefined) throw new Error('没有记忆引擎：串台无从测起')
          await provider.remember({
            id: `${tenant}:inspect:${entityId}:${text}`, tenantId: tenant, userHandle: 'inspect',
            entityId, kind: 'fact', text, at: Date.now(), importance: 0.1,
          })
        },
        recallAs: async (entityId, text) => {
          if (provider === undefined) return []
          const hits = await provider.recall({ tenantId: tenant, userHandle: 'inspect', entityId, text, now: Date.now(), limit: 5 })
          return hits.map(hit => hit.text)
        },
        dropSeed: async (entityId, text) => {
          if (provider?.remove === undefined) return
          await provider.remove(`${tenant}:inspect:${entityId}:${text}`, { tenantId: tenant, userHandle: 'inspect' })
        },
        /**
         * 额度是否真的接管：只看服务在不在，**不假装测过熔断**。
         * 真熔断要花一笔钱，那不该在一次体检里偷偷干。
         */
        budgetEnforced: () => optionalService<unknown>(ctx, 'tenantBudget') !== undefined,
      })
      await appendInspection(record)
      console.log(`${config.prefix} factory.inspect expert=${name} verdict=${record.verdict} checks=${record.checks.map(row => `${row.id}:${row.status}`).join(',')}`)
      sendJson(res, 200, { ok: true, record })
    },
  })

  /** 出厂记录：谁验过、什么时候、什么结论。 */
  const offFactoryInspections = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/inspections',
    handler: async (_req, res) => {
      const rows = await readInspections()
      sendJson(res, 200, { ok: true, count: rows.length, rows })
    },
  })

  const offFactoryInventory = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/inventory',
    handler: async (_req, res) => {
      const rows = await readRegistry()
      /**
       * `alive` says whether the session is still there **right now** — the shelf must
       * not offer a conversation it cannot open, and must not claim dead what is only
       * idle. Same two-source check the reaper uses: live store, then persistence.
       */
      const store = optionalService<{ list(): readonly { readonly id: string }[] }>(ctx, 'sessions')
      const persistence = optionalService<{ stat(id: string): Promise<unknown> }>(ctx, 'sessionPersistence')
      const live = new Set(store?.list().map(item => String(item.id)) ?? [])
      const experts = []
      for (const row of [...rows].sort((left, right) => right.shippedAt - left.shippedAt)) {
        let alive = live.has(row.sessionId)
        if (!alive && persistence !== undefined) {
          alive = await persistence.stat(row.sessionId).then(value => value !== undefined).catch(() => false)
        }
        experts.push({ ...row, alive })
      }
      sendJson(res, 200, { ok: true, experts })
    },
  })

  /**
   * The armour, opened.
   *
   * Reads **the live rules**, not the file: `rbac-guard.rules()` is what is enforcing
   * right now. A card that quoted the file could disagree with traffic.
   */
  const offFactoryRules = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/rules',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const role = url.searchParams.get('role') ?? ''
      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      const rules = guard?.rules()
      if (rules === undefined) {
        sendJson(res, 503, { ok: false, error: 'policy-unavailable' })
        return
      }
      if (role === '' || rules.roles?.[role] === undefined) {
        sendJson(res, 404, { ok: false, error: 'role-not-found' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        role,
        description: rules.roleDescriptions?.[role] ?? null,
        profile: rules.roleProfiles?.[role] ?? null,
        defaultDecision: rules.defaultDecision ?? 'deny',
        // Facts only: the client words it. `path` is the rule's place in the document,
        // so "look it up in the file" is one click, not a hunt.
        rules: (rules.roles[role] ?? []).map((rule, index) => ({
          index,
          tool: rule.tool,
          decision: rule.decision,
          ...rule.paths === undefined ? {} : { paths: rule.paths },
          ...rule.command === undefined ? {} : { command: rule.command },
        })),
      })
    },
  })

  /**
   * Reap bindings whose session is gone.
   *
   * A `sessions:` entry for a session the host no longer holds is dead weight that
   * outlives its agent. This removes exactly those, through the same writer every other
   * policy change uses — one `bind-session` with `role: ''` per dead id, which is the
   * undo path itself, so a reaper run is indistinguishable from a person unbinding.
   *
   * `dryRun: true` answers "what would go" without writing: an operator should be able
   * to see the list before it changes.
   */
  const offFactoryReap = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/reap',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { sessionId?: unknown; dryRun?: unknown }
      try {
        body = await readJson(req) as typeof body
      } catch {
        sendJson(res, 400, { ok: false, error: 'bad-request' })
        return
      }
      const auth = authorizeWriter(
        optionalService<RoleLookup>(ctx, 'rbacGuard'),
        { writeRoles: config.writeRoles },
        typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined,
      )
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.code, detail: auth.detail })
        return
      }
      const guard = optionalService<{
        rules(): RbacRulesFace
        rulesPath(): string
        evaluate?(document: RbacRulesFace | undefined, input: {
          role: string | undefined; toolName: string; args: unknown
        }): { kind: 'allow' | 'ask' | 'deny' }
      }>(ctx, 'rbacGuard')
      const store = optionalService<{
        get(id: string): unknown
        list(): readonly { readonly id: string }[]
      }>(ctx, 'sessions')
      if (guard?.rulesPath === undefined || store === undefined) {
        sendJson(res, 503, { ok: false, error: 'unavailable' })
        return
      }

      /**
       * "Gone" means **gone from disk too**, not merely "not live right now".
       *
       * A persisted session that is idle is not dead, and reaping its binding would
       * silently downgrade an agent the moment it is resumed. So existence is checked
       * against the live store **and** the persistence layer; without a persistence
       * layer the reaper refuses outright — it cannot prove anything.
       */
      const persistence = optionalService<{ stat(id: string): Promise<unknown> }>(ctx, 'sessionPersistence')
      if (persistence === undefined) {
        sendJson(res, 503, {
          ok: false,
          error: 'cannot-prove-absence',
          detail: '没有 sessionPersistence，我无法区分“会话没在跑”和“会话已经不存在”，所以不删',
        })
        return
      }
      const sessions = guard.rules().sessions ?? {}
      const alive = new Set(store.list().map(item => String(item.id)))
      const dead: string[] = []
      for (const id of Object.keys(sessions)) {
        if (id === '*') continue
        if (alive.has(id)) continue
        const stored = await persistence.stat(id).catch(() => undefined)
        if (stored === undefined) dead.push(id)
      }
      if (body.dryRun === true) {
        sendJson(res, 200, { ok: true, dryRun: true, candidates: dead.map(id => ({ sessionId: id, role: sessions[id] })) })
        return
      }
      if (dead.length === 0) {
        sendJson(res, 200, { ok: true, removed: 0 })
        return
      }

      const path = guard.rulesPath()
      const deps: ApplyDeps = {
        path,
        read: () => readFile(path, 'utf8'),
        backup: text => writeBackup(path, text, config.backupKeep),
        write: text => writeAtomic(path, text),
        restore: async backupPath => { await writeAtomic(path, await readFile(backupPath, 'utf8')) },
        rules: () => guard.rules(),
        evaluate: (document, input) => guard.evaluate?.(document, input) ?? { kind: 'deny' },
        reloadTimeoutMs: config.reloadTimeoutMs,
        pollMs: config.reloadPollMs,
        sleep: ms => new Promise<void>(resolve => {
          const timer = setTimeout(resolve, ms)
          timer.unref?.()
        }),
        now: () => Date.now(),
      }
      const patches = dead.map(id => ({
        op: 'bind-session' as const, sessionId: id, role: '', before: sessions[id] as string,
      }))
      const outcome = await applyPatchesToFile(patches, deps)
      console.log(`${config.prefix} reap candidates=${dead.length} → ${outcome.kind}`)
      sendJson(res, outcome.kind === 'applied' ? 200 : 409, {
        ok: outcome.kind === 'applied',
        removed: outcome.kind === 'applied' ? dead.length : 0,
        ...outcome.kind === 'applied' ? {} : { error: outcome.kind },
      })
    },
  })

  /**
   * M44 第一步：专家对话通道（面板内，不碰任何 session/workspace 接口）。
   *
   * 三件事：按 expertId 取人设（registry）→ 取该专家的记忆（mem-palace 的 profile）
   * → 调现有 complete() 生成回复。人设与记忆都以 **expertId** 为键，不依赖会话。
   */
  /**
   * **改一层，不用重造一个人。**
   *
   * 踩过（2026-11-23 下午，老板问"如何让李姑娘有上网的能力"）：
   * 代码里那句注释是"改他的方式是再出一具同名的，旧的自然被换掉"——
   * 可那是整条流水线重走一遍，而大多数人只想改一个字段。
   *
   * 这条路做三件事：
   *   1. 白名单字段打补丁（不许改 name / sessionId——那是身份，改了就不是他）
   *   2. 备份 + 原子写注册表
   *   3. 清掉那个 agent 的活体缓存；下次开口时 `ensureExpert` 会 resume
   *      同一个会话（历史不丢）但用新的手。
   *
   * 不允许改的字段会原样退回，不静默忽略——调用方要知道自己没改成。
   */
  const offExpertConfigure = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/configure',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { name?: unknown; patch?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const patch = (body.patch ?? {}) as Record<string, unknown>
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }

      /** 只认这几个。name / sessionId / pairSessions 属于身份，不在其中。 */
      const ALLOWED = ['tools', 'visible', 'tenantId', 'roleId', 'purpose'] as const
      const wanted = ALLOWED.filter(key => patch[key] !== undefined)
      const ignored = Object.keys(patch).filter(key => !(ALLOWED as readonly string[]).includes(key))
      if (wanted.length === 0) {
        sendJson(res, 400, { ok: false, error: 'nothing-to-change', allowed: ALLOWED, ignored })
        return
      }

      const rows = await readRegistry()
      const index = rows.findIndex(row => row.name === name)
      if (index < 0) { sendJson(res, 404, { ok: false, error: 'expert-not-found', name }); return }
      const before = rows[index] as unknown as Record<string, unknown>

      for (const key of ['tools', 'visible'] as const) {
        if (patch[key] === undefined) continue
        const value = patch[key]
        if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
          sendJson(res, 400, { ok: false, error: `${key}-must-be-string-array` })
          return
        }
      }

      const changed: Record<string, { before: unknown; after: unknown }> = {}
      const next = { ...before }
      for (const key of wanted) {
        const from = before[key]
        const to = patch[key]
        if (JSON.stringify(from) === JSON.stringify(to)) continue
        next[key] = to
        changed[key] = { before: from, after: to }
      }
      if (Object.keys(changed).length === 0) {
        sendJson(res, 200, { ok: true, name, changed: {}, ignored, note: '没有字段发生变化' })
        return
      }

      /** 备份：改人之前先留一份，出问题能退回上一版。 */
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const backup = `${REGISTRY_PATH}.${stamp}.bak`
      await writeFile(backup, `${JSON.stringify(rows, null, 2)}\n`).catch(() => undefined)

      const after = [...rows]
      after[index] = next as unknown as ExpertRecord
      await writeRegistry(after)

      /** 清活体缓存：下次开口用新工具重建，会话（历史）保留。 */
      const dropped = dropLiveHandle(name) ? 1 : 0
      console.log(`${config.prefix} expert.configure name=${name} changed=${Object.keys(changed).join(',')} dropped=${dropped} backup=${backup}`)
      sendJson(res, 200, { ok: true, name, changed, ignored, dropped: dropped > 0, backup })
    },
  })

  /**
   * **把一个陪人型从"表单里填的几行字"变成一张真的角色卡。**
   *
   * 为什么必须落成 role.json，而不是拼成一段文本塞进 persona：
   * 一段文本只能描述"她是谁"，描述不了"四档分寸""八条签名""依恋风格"。
   * 而引擎读取的是结构（`packPersona` 逐字段展开）。
   * 拼成文本等于把结构拍平——拍平之后，档位门槛、签名匹配这些都用不上。
   *
   * 表单里那几行怎么解析：
   *   signatures  一行一条，写成 `场面 → 她怎么做`（缺箭头就整行当 then，when 留空）
   *   relationLines 一行一档，写成 `档名：可以…；不要…`
   * 解析不出来的行**不猜**，原样放进 notes——她至少还看得见。
   *
   * @param name - 她的名字（同时当目录名；中文目录在 Linux 上没问题）。
   * @param layers - 表单里填的几层。
   * @returns 写好的目录路径；写失败返回 undefined。
   */
  const packFromLayers = async (
    name: string,
    layers: {
      identity?: { age?: number; purpose?: string } | undefined
      persona?: {
        temperament?: string; style?: string; background?: string
        voiceDetail?: string; signatures?: string; relationLines?: string; attachment?: string
        core?: string; never?: string
      } | undefined
    },
  ): Promise<string | undefined> => {
    const persona = layers.persona ?? {}
    /** 大五：从五个原型折成数值。没选就取中间值，不编极端性格。 */
    const big5Of = (key: string | undefined): Record<string, number> => {
      const base = { extraversion: 0.5, openness: 0.5, agreeableness: 0.5, neuroticism: 0.5, conscientiousness: 0.5 }
      if (key === 'warm') return { ...base, agreeableness: 0.8, extraversion: 0.7 }
      if (key === 'dry') return { ...base, agreeableness: 0.3, extraversion: 0.6 }
      if (key === 'calm') return { ...base, neuroticism: 0.25, conscientiousness: 0.75 }
      if (key === 'playful') return { ...base, extraversion: 0.85, openness: 0.75 }
      if (key === 'strict') return { ...base, conscientiousness: 0.85, agreeableness: 0.35 }
      return base
    }
    const STAGES = ['stranger', 'familiar', 'close', 'friction']
    const relation: { stage: string; allow: string[]; forbid: string[] }[] = []
    for (const line of String(persona.relationLines ?? '').split(/\n+/)) {
      const row = line.trim()
      if (row === '') continue
      /** 形如 `熟了：可以 A、B；不要 C`——中文冒号、英文冒号都认。 */
      const hit = /^([^:：]+)[:：]\s*(?:可以)?(.+?)(?:[；;]\s*(?:不要|不做)\s*(.+))?$/.exec(row)
      if (hit === null) continue
      const stageText = (hit[1] ?? '').trim()
      const stage = STAGES.find(item => stageText.includes(item)) !== undefined
        ? (STAGES.find(item => stageText.includes(item)) as string)
        : stageText === '还生' ? 'stranger'
          : stageText === '熟了' ? 'familiar'
            : stageText === '亲近' ? 'close'
              : stageText === '有疙瘩' ? 'friction' : ''
      if (stage === '') continue
      const allow = String(hit[2] ?? '').split(/[、,，]/).map(x => x.trim()).filter(x => x !== '')
      const forbid = String(hit[3] ?? '').split(/[、,，]/).map(x => x.trim()).filter(x => x !== '')
      relation.push({ stage, allow, forbid })
    }
    const signatures = String(persona.signatures ?? '')
      .split(/\n+/)
      .map(row => row.trim())
      .filter(row => row !== '')
      .map(row => {
        const parts = row.split(/\s*(?:→|->|＝>|=+>)\s*/)
        return parts.length >= 2
          ? { when: parts[0]!.trim(), then: parts.slice(1).join(' → ').trim() }
          : { when: '', then: row }
      })
    const style = String(persona.attachment ?? '')
    const card = {
      id: name,
      name,
      identity: {
        age: typeof layers.identity?.age === 'number' ? layers.identity.age : undefined,
        origin: persona.background ?? '',
        /** 一行一条，跟签名一样切。空了就是空——**不替她编"善良""真诚"**。 */
        core: String(persona.core ?? '').split(/\n+/).map(x => x.trim()).filter(x => x !== ''),
        never: String(persona.never ?? '').split(/\n+/).map(x => x.trim()).filter(x => x !== ''),
      },
      voice: {
        sentence: persona.voiceDetail ?? '',
        metaphor: '',
        fillers: [],
        address: { default: '你', rule: '叫「你」' },
        avoid: [],
      },
      relation: relation.length > 0
        ? relation
        : [
          { stage: 'stranger', allow: ['看着你', '问一句没头没脑的'], forbid: ['自报来历'] },
          { stage: 'familiar', allow: ['碰你的袖子', '把杯子递到你嘴边'], forbid: ['说自己的事'] },
          { stage: 'close', allow: ['解你的扣子', '在你耳边说话'], forbid: ['许下承诺'] },
          { stage: 'friction', allow: ['忽然不笑了', '起身'], forbid: ['吵', '解释', '求和'] },
        ],
      notes: [],
      temperament: { big5: big5Of(persona.temperament), tempo: {}, hates: [], loves: [], soft: [], style: {}, agency: {} },
      signatures,
      attachment: { style: style === '' ? 'secure' : style, lean: style === 'anxious' ? 0.6 : style === 'avoidant' ? 0.55 : 0.4 },
    }
    const base = dirname(fileURLToPath(import.meta.url))
    const dir = join(base, '..', 'packs', 'companions', name)
    try {
      await mkdir(dir, { recursive: true })
      /**
       * **已经手写好的卡片，不许被表单拍平。**
       *
       * 踩过（2026-11-24 18:3x，造杨玉环）：先按表单出货，`packFromLayers` 生成的卡片
       * 把"四档分寸"压成一档（relation 只剩 close）、签名一条不落、大五全填 0.5、
       * 说话细节全空。我只好在出货之后手工补全 role.json。
       * 后果是：**谁在界面上再点一次保存，手写的东西就会被这层表单吃掉。**
       *
       * 判据不放"文件存在"（空壳也算存在），放"里面有没有结构化内容"：
       * 有 ≥2 档关系、或有签名、或有性格里的 hates/loves——就是有人认真写过，
       * 这时候只许补空缺，不许整份覆盖。
       */
      const existingPath = join(dir, 'role.json')
      const existing = await readFile(existingPath, 'utf8').then(text => {
        try { return JSON.parse(text) as Record<string, unknown> } catch { return undefined }
      }).catch(() => undefined) as {
        relation?: unknown[]; signatures?: unknown[]; temperament?: { hates?: unknown[]; loves?: unknown[] }
      } | undefined
      const handWritten = existing !== undefined
        && ((Array.isArray(existing.relation) && existing.relation.length >= 2)
          || (Array.isArray(existing.signatures) && existing.signatures.length > 0)
          || (Array.isArray(existing.temperament?.hates) && existing.temperament.hates.length > 0))
      if (handWritten) {
        console.log(`${config.prefix} pack.kept name=${name} — 已有手写卡片，表单不覆盖`)
        return dir
      }
      await writeFile(join(dir, 'role.json'), `${JSON.stringify(card, null, 2)}\n`, 'utf8')
      console.log(`${config.prefix} pack.written name=${name} dir=${dir} signatures=${signatures.length} relation=${relation.length}`)
      return dir
    } catch (error) {
      console.log(`${config.prefix} pack.write-failed name=${name} detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
      return undefined
    }
  }

  /**
   * **他能从对话框里送她一样东西。**
   *
   * 2026-11-27 21:07 老板："我点的包子送不到你手里啊……我需要一个接口
   * 从对话框那里可以送礼物给她，而且这个礼物是这个世界里有的东西。"
   *
   * 两条路：
   * - `GET  /copilot/expert/goods`：这世上有什么可送（前端拿它画清单）；
   * - `POST /copilot/expert/gift`：送一份（`{ expertId, goods }`）。
   *
   * **只给物品，不给钱**（`docs/经济模型.md` 第五节）：礼物进她的米袋、灶上、墙角，
   * 一文钱都不进她的钱袋。他在元层付的钱进铺子的柜上，账是平的。
   */
  const offGoods = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/goods',
    handler: async (_req, res) => {
      sendJson(res, 200, {
        ok: true,
        goods: GOODS.map((row: { id: string; name: string; unit: string; price: number; line: string }) => ({
          id: row.id,
          name: row.name,
          unit: row.unit,
          price: row.price,
          line: row.line,
        })),
      })
    },
  })

  const offGift = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/gift',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { expertId?: unknown; goods?: unknown } = {}
      try { body = await readJson(req) as typeof body } catch (error) {
        sendJson(res, 400, { ok: false, error: `bad-request: ${String((error as Error)?.message ?? error).slice(0, 80)}` })
        return
      }
      const expertId = typeof body.expertId === 'string' ? body.expertId.trim() : ''
      const goods = typeof body.goods === 'string' ? body.goods.trim() : ''
      if (expertId === '' || goods === '') {
        sendJson(res, 400, { ok: false, error: 'missing: expertId / goods' })
        return
      }
      const result = await giftTo(COMPANION_LIFE_ROOT, expertId, goods, Date.now())
      sendJson(res, result.ok ? 200 : 400, result)
    },
  })

  const offExpertSay = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/say',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: {
        expertId?: unknown; text?: unknown; sessionId?: unknown; userHandle?: unknown
        noBody?: unknown; image?: unknown
        /** 作者在聊天框自己选的档位：plan（筹划）/ order（命令）。 */
        mode?: unknown
      }
      /**
       * **这条路的门要比别处宽。**
       *
       * 踩过（2026-11-25 23:11）：老板"可以 attach 上，但是发不出去"。
       *
       * `readJson` 默认封顶 32KB——那是给纯文字用的。一张图 base64 出去就是几 MB，
       * 于是请求在**读 body 的时候**就抛了，落进 catch 回一句 `bad-request`，
       * 日志一个字不留（当时这条 catch 什么都不打）。表现就是"字能发、带图发不出去"。
       *
       * 现在：这条路由单独放宽（`SAY_BODY_LIMIT`）；超了也把原因写出来，
       * 让前端能说出"图太大"，而不是笼统地说"这句没送到"——
       * 后者会看起来像她不肯收。
       */
      try { body = await readJson(req, SAY_BODY_LIMIT) as typeof body } catch (error) {
        const detail = String((error as Error)?.message ?? error)
        console.log(`${config.prefix} say.body-rejected detail=${detail.slice(0, 120)}`)
        sendJson(res, 400, { ok: false, error: detail.includes('exceeds') ? 'photo-too-large' : 'bad-request' })
        return
      }
      /**
       * 这一轮什么时候开始的。
       * 用来分辨"她这轮刚提的提案"和"她上一轮提的"——`@reply` 回填只认本轮。
       */
      const sayAt = Date.now()
      const expertId = typeof body.expertId === 'string' ? body.expertId : ''
      let text = typeof body.text === 'string' ? body.text.trim() : ''
      /**
       * **他能递一张图进来。**
       *
       * 2026-11-25 22:52 老板："现在的 llm 是可以看图的，所以这个功能性缺失先修改。"
       *
       * 之前这里只组一块 `{ type: 'text' }`——图根本没进消息，
       * 而模型本身是声明了图像输入的（`deepseek-flash`）。眼睛是现成的。
       *
       * 两条路一起走：
       * 1. 图存进附件库，作为**图片块**直接递给她（她能看）；
       * 2. 同时记到她屋里的 `world_objects`（**她屋里多一张纸**）——
       *    图不是塞进对话框的，是放在她那儿的东西。一张纸不会说话，
       *    所以"这是不是你"得她自己问。
       */
      const photo = typeof body.image === 'string' && body.image.trim() !== ''
        ? await receivePhoto(COMPANION_LIFE_ROOT, {
          image: body.image,
          by: 'owner',
          at: Date.now(),
          place: 'room',
        }).catch(() => undefined)
        : undefined
      /**
       * **走官方那条路：把图交给附件库，换一个它认的引用。**
       *
       * 2026-11-25 23:10 老板："咱们用的模型是可以读图的，你去外面看看这个 api 怎么用。"
       *
       * 看明白了：`ctx.get('attachments')` 拿附件库，`saveImages` 给字节、拿 durable ref。
       * 上一轮我手工往 `objects/` 里写文件、自己编了个 ref——
       * 跳过了归一化和元数据，provider 不认，报 `DeepSeek Messages transport failed`。
       *
       * 这次按它的规矩来。
       */
      let imageRef: { type: 'image'; attachment: unknown } | undefined
      const store = (ctx as { get?: (name: string) => unknown }).get?.('attachments') as
        { saveImages?: (inputs: readonly { data: Uint8Array; mediaType: string; name?: string }[]) => Promise<readonly unknown[]> } | undefined
      if (photo?.ok === true && store?.saveImages !== undefined && typeof body.image === 'string') {
        const decoded = decodeImage(body.image)
        if (decoded !== undefined) {
          try {
            const refs = await store.saveImages([{
              data: new Uint8Array(decoded.bytes),
              mediaType: decoded.mediaType,
              name: 'photo',
            }])
            const first = refs[0]
            if (first !== undefined) imageRef = { type: 'image', attachment: first }
            console.log(`${config.prefix} photo.admit ok=${String(first !== undefined)}`)
          } catch (error) {
            console.log(`${config.prefix} photo.admit-failed detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
          }
        }
      }
      if (photo?.ok === true) {
        /**
         * **告诉她那张纸在哪儿。**
         *
         * 2026-11-25 23:0x 实测：把图当成图片块直接塞进消息，provider 报
         * `DeepSeek Messages transport failed`——手工构造的附件引用它不认。
         * 所以改走另一条：图存在她屋里（`world_objects` 里的 `photo`），
         * 她自己用 `read_image` 去看。
         *
         * 这不是退而求其次——**图本来就该是"她屋里的一张纸"**，
         * 不是对话框里贴的一张图。她要走过去、拿起来、看清楚。
         */
        const assetPath = `${process.env.HOME ?? '/root'}/.dsh/attachments/v1/objects/`
          + `${(photo.ref?.attachmentId ?? '').slice(0, 2)}/${photo.ref?.attachmentId ?? ''}`
        /**
         * **她没看就编了。**
         *
         * 2026-11-25 23:05 实测：我递了一张 8×8 的测试图进去，
         * 她答"看不清。屋里黑，纸上只一层灰影。我不猜。"
         * 听起来像看过了——可日志里 `read_image` **一次都没调**。
         *
         * "屋里黑"是真的（她油尽灯灭、窗纸破、夜里十一点），
         * "纸上只一层灰影"是编的。这是最危险的一种：**话装成了看见。**
         *
         * 所以这句要写死：没看就别说看见。
         */
        const note2 = `（他把一张纸搁在案上。**你还没看它。**`
          + `要看就调 read_image，路径是 ${assetPath}。`
          + `没调之前，别说"看清了""看不清""上面画着什么"——那都是猜，不是看见。`
          + `看完之后，它也不会说话：那到底是不是他，你只能问他。）`
        text = text === '' ? note2 : `${text}\n\n${note2}`
        console.log(`${config.prefix} photo.put id=${photo.ref?.attachmentId.slice(0, 8)} ${photo.ref?.width}x${photo.ref?.height}`)
      }
      if (expertId === '' || text === '') { sendJson(res, 400, { ok: false, error: 'expert-and-text-required' }); return }

      const rows = await readRegistry()
      const expert = rows.find(row => row.name === expertId) ?? rows.find(row => row.sessionId === expertId)
      /**
       * **陪伴型不许走这条路**（2026-12-13 17:53，老板："废话，当然是不显示！"）。
       *
       * 这条 `expert/say` 是**任务型**（司墨、律师、侦察兵）的对话路径。
       * 陪伴型从前也走它，于是我给它堆了 60 段、八千字，还以为是"标准"——
       * 而真正的正门是**屋里**（`speakInPlace`，`world/room/say`）。
       *
       * 同一个人的两条路 = 两套人格、两套记忆、两套状态。
       * 今天下午的全部混乱（换个地方变个人、屋里没有他是谁）都从这里长出来。
       *
       * 现在从**结构上**关掉：陪伴型只在屋里说话，别的地方一律不收。
       * 前端本来就不显示她们（左栏按 `domain` 分开），所以这条拒绝**不影响任何人**，
       * 它只是堵住"我随手 curl 一下"的那条后门。
       */
      if (expert !== undefined && expert.purpose === 'companion') {
        console.log(`${config.prefix} say.refused expert=${expert.name} why=companion-lives-in-room`)
        sendJson(res, 409, {
          ok: false,
          error: 'companion-lives-in-room',
          detail: '陪伴型只在屋里说话（从"旧项目世界"进他的屋）。这条路只留给任务型岗位。',
        })
        return
      }
      /**
       * **从这一句开始记脉**（2026-12-13）。
       *
       * 老板："我是懂因果的，而 AI 不懂因果……你先把我可以随时切脉的功能做好。"
       *
       * 所以这一路不设筛子：她这一轮看到的每一段、说出的每一句、被剥掉的标记、
       * 被换掉的句子，全部照原样记下来。**判断归他，记录归我。**
       *
       * 姓名用归一之后的（`黄蓉`），跟记忆库、跟浮窗里的 `?entity=` 同一套。
       */
      /**
       * **先让她读一遍自己的一生，写下第一版"我是谁"。**
       *
       * 老板 2026-12-13："首先让 llm 从小传里确认自我画像（我对我的确认、我对世界的确认、
       * 我对他人的确认）……生活经验对三观的改变是有的但是是缓慢的，当下只是增量。"
       *
       * 只跑一次（creed 里已有 `from:'backstory'` 就跳过）；没有小传就不跑，**不拿摘要顶替一生**。
       * 失败不影响说话——她可以暂时没有底色，但不能因此不说话。
       *
       * **这一整段原来在这里是死代码**：上面 20 行就是 `409 companion-lives-in-room` + return，
       * 陪伴型永远走不到这儿。现在抽成 `ensureSelfOnce`，挂到屋里那条真入口上；
       * 这里保留调用是为了"万一以后有人把这条路重新打开"。
       */
      if (expert !== undefined && expert.purpose === 'companion') ensureSelfOnce(expert.name)
      if (expert !== undefined) {
        pulseScope.enterWith({
          trace: newTraceId(),
          actor: memoryEntity(expert.name),
          handle: memoryHandle(typeof body.userHandle === 'string' ? body.userHandle : ''),
        })
        pulseHere('turn.start', `${String(text.length)} 字`, {
          'gen_ai.input.chars': text.length,
          stage: 'expert-say',
        })
      }
      const handle = typeof body.sessionId === 'string' ? body.sessionId : undefined
      /**
       * **tenant 不能落到 default。**
       *
       * 踩过（2026-11-23 凌晨）：`/copilot/expert/say` 不传 sessionId 时，
       * tenant 落到 'default'，于是同一个妲己在两种入口下往两个不同的
       * 记忆空间里长——`dept-a|owner` 485 条、`default|owner` 141 条，
       * 她的"说话调子"被劈成了两半。
       *
       * 顺序改成：调用方给的 handle > 这个专家自己会话的 tenant > default。
       * 专家自己的会话号是权威的——她一直在那个租户里说话。
       */
      const expertSession = typeof expert?.sessionId === 'string' ? expert.sessionId : undefined
      const expertTenant = typeof (expert as { tenantId?: unknown } | undefined)?.tenantId === 'string'
        ? String((expert as { tenantId?: string }).tenantId)
        : undefined
      const tenant = tenantOf(handle) ?? tenantOf(expertSession) ?? expertTenant ?? 'default'
      /**
       * 止血：**不再读某个具体人的档案**。
       *
       * 以前这里写死一个具体的用户名——专家一开口就带出了那个人的兴趣，而调用方根本没说是谁。
       * 现在的规则：调用方给了 `userHandle` 才读，没给就**没有记忆**。
       * 没有记忆比"读了别人的记忆"好得多；中期再接会话/登录身份。
       * （测试会扫描本路由切片：出现任何具体的用户名字面量即失败。）
       */
      const callerHandle = typeof body.userHandle === 'string' ? body.userHandle.trim() : ''
      const palace = callerHandle === '' ? undefined : await openPalace()
      const profile = palace?.profiles.get(userKey(tenant, callerHandle))
      const memory = (profile?.interests ?? []).map(item => item.topic).slice(0, 5).join('、')

      /**
       * **这一轮用过的临时身体**（`fresh` 模式）——`finally` 里要放掉它。
       * 声明在 try 外面，是因为 catch 和 finally 都要看得见。
       */
      let resolvedOutside: Awaited<ReturnType<typeof ensureExpert>> | undefined
      /**
       * **陪伴型走自己的回合循环**（`DSH_COMPANION_OWN_LOOP=1` 时开）。
       *
       * 2026-11-28 15:4x：这条路不建 harness agent —— 建了它就会带上会话历史，
       * 而我们要的是"这一轮看到什么"完全由自己组装。
       * 任务型 agent 仍然走 harness loop，不受影响。
       */
      const ownLoop = process.env.DSH_COMPANION_OWN_LOOP === '1'
      let freshOutside = false

      try {
        /**
         * 专用通道，不复用意图解析那条：
         * `complete()` 的 system prompt 是"把话转成 {action,role,tools}"，
         * 用它当专家嘴，专家第一句就是 JSON —— 上一轮踩过的坑。
         * 这里直接给 LLM 一个"扮演该专家"的 system prompt，只要纯文本。
         */
        /**
         * 真工具循环：不再是 `ctx.llm.stream` 直出文本，而是让专家自己的 agent 跑一轮。
         * 这一轮里它会看见 team_task_create（在 visible 里），伸手去拿，然后被
         * setup 里挂的 guard 硬拦——拦住的原因从 tools/result 里原样抄回来。
         */
        if (expert === undefined) throw new Error('expert not in registry')
        /**
         * 陪伴型：装上心跳，并记下"老板来了"。
         *
         * 这一句以前只在实体（掌柜）那条路上有——所以走面板跟黄蓉说话时，
         * 心跳从来没被装上，主动性永远不启动。两条路都得记，不然"她会自己开口"
         * 只在某个入口成立，那就是假的。
         */
        if (expert.purpose === 'companion') {
          ensureCompanion(expert.name)
          await companions.noteUserSpoke(expert.name).catch(() => {})
          /**
           * 老板开口了：攒着的主动消息就算"看见了"，清掉。
           * 这样"她追问过一句"不会在他回话之后又冒出来一遍。
           */
          await writeFile(proactivePath(COMPANION_LIFE_ROOT, expert.name), '[]', 'utf8').catch(() => undefined)
        }
        /**
         * **陪着说话的这几个人，也要往记忆库里写。**
         *
         * 踩过（刚查的）：`mem-sqlite` 里 144 条记录，140 条是掌柜的，
         * 四个陪伴型**一条都没有**——她们的 `memory_recall` 是空手，
         * 问什么都是"没查到"，可她们还以为自己能记得。
         *
         * 写入跟掌柜那条路一样过门槛（`gateWrite`）：宁可少记，别像档案。
         * 三元组 `tenantId / userHandle / entityId` 要跟 `memory_recall` 查询时一模一样，
         * 不然写进去也查不出来。
         */
        const memoryWrite = async (said: string): Promise<void> => {
          /**
           * **写作岗位也要记，而且必须记**（2026-12-03 修）。
           *
           * 原来这条闸门写的是 `purpose !== 'companion' → return`。
           * 司墨在名册里是 `purpose: 'task'`，于是它对她**永久关闭**：
           * 她说过的判断、作者认下的设定、两人吵过的分歧，一条都不落库。
           * 可她手里明明有 `memory_recall`——手伸出去，库是空的。
           *
           * 这不是"少记一点"，是"以为自己有记性，其实没有"。
           * 更糟的是同一份代码里，睡眠叫醒那套对她**是无条件开的**
           * （见下面的 `wakeByCall`）：一半陪伴机制开着、一半关着。
           *
           * 现在：陪伴型走 companion 档（宁可少记），写作岗位走 work 档
           * （floor 0.35，优先记事实——人名、设定、谁退股，正是账本该收的东西）。
           */
          const isCompanion = expert.purpose === 'companion'
          const isWriting = expert.roleId === 'writing'
          /**
           * **任务型也记账**（2026-12-13，同一个坑的第二次）。
           *
           * 12-03 为司墨加过 `isWriting`，可那是给一个人开的例外：
           * 侦察兵 `roleId: 'admin'`，两个条件都不满足——**写入永久关闭**。
           * 它手上有记忆的手、库却是空的，跟四位陪伴型当初一模一样的病
           * （`memory_recall` 一伸手就是"没查到"，然后它以为自己能记得）。
           *
           * 判据改成"只要是替老板办事的岗位就记"：`work` 是作坊里那几位纯干活的
           * （场记、摄影、剪辑），它们不跟老板对话，不必记账。
           */
          const keepsMemory = isCompanion || isWriting || expert.purpose === 'task'
          if (!keepsMemory) return
          const provider = shopkeeperProvider()
          if (provider === undefined || said.trim() === '') return
          try {
            const at = Date.now()
            const tenantId = tenantOfExpert(expert, handle)
            /**
             * **写入的名字跟查询的必须一模一样**（见 `memoryEntity` / `memoryHandle`）。
             * 这里原来是 `expert.name` 原样 + `callerHandle` 原样，
             * 于是写进 `expert:侦察兵 / office`，查的是 `侦察兵 / owner`——
             * 库里有、手伸出去是空的。
             */
            const userHandle = memoryHandle(callerHandle)
            const entityName = memoryEntity(expert.name)
            const policy = resolvePolicy(
              isCompanion ? 'companion' : 'work',
              memoryKnobsOf((expert as { memoryKnobs?: unknown }).memoryKnobs) ?? {},
            )
            /** 不带 pad：门槛只看这句话本身，不看"她此刻什么心情"——陪人的宁可少记。 */
            const gate = gateWrite({ text: said, at }, { floor: policy.writeFloor })
            console.log(`${config.prefix} memory.gate entity=${entityName} write=${String(gate.write)} score=${gate.score.toFixed(2)} why=${gate.reasons.join(',') || 'none'}`)
            if (!gate.write) return
            for (const candidate of gate.candidates) {
              await rememberBoth({
                id: idOf(tenantId, userHandle, candidate.kind, candidate.text),
                tenantId, userHandle, entityId: entityName, kind: candidate.kind,
                text: candidate.text, at, importance: candidate.importance,
              }, 'user')
            }
            console.log(`${config.prefix} memory.wrote entity=${entityName} kinds=${gate.candidates.map(row => row.kind).join(',')}`)
          } catch (error) {
            console.log(`${config.prefix} memory.gate-failed entity=${expert.name}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
          }
        }
        await memoryWrite(text)
        /**
         * **开口之前，先让记忆官想一遍**：这一轮要不要翻记忆、翻哪几样。
         *
         * 放在这里（收到话之后、组装上下文之前）而不是"她一边说一边想"——
         * 人回忆是**开口前**的事。而且它顺带报"这句话里有什么值得记"，
         * 所以必须赶在上图之前跑完。
         */
        /**
         * **只用当下的钟做一次快照。**
         *
         * 原来这里还有一段：先 `tickBody` 算一遍身体，再用 `bodyPromptText` 把它
         * 翻成"心跳偏快、呼吸短"，交给记忆官润色成 `body` 字段。
         * 这条链整条删了——它的产物没有任何地方读（`officer.body` 只有日志在打），
         * 每轮白烧一次生成和一道校验。
         *
         * 更根本的是：**那层翻译本身就是平台在替她感知**。
         * `stateSheet` 已经把十六项生理数值原样摆出来了，
         * 由记忆官自己挑哪几样写进"我此刻"——那才是她觉出来的东西。
         */
        /**
         * **下面这一整段（生活/身体/记忆官）只给陪伴型**（2026-12-16 修，鲁班）。
         *
         * 原来它不分 purpose 地跑：司墨（task）每轮对话也会 readLife / readBody /
         * tickBody / writeLife / writeBody，并调一次 memoryOfficer——
         * 任务型是"被叫一次动一次"的岗位（entities.ts），没有身体、没有欲望、没有日子。
         *
         * 陪伴型现在只从屋里 `speakInPlace` 进来（这条路由对它是 409）；
         * 这段留在这里是历史档案，只对 `purpose === 'companion'` 开放。
         * 外侧先声明几个后面共用的值（非陪伴型走默认值）。
         */
        let persona = ''
        let officer: Awaited<ReturnType<typeof memoryOfficer>> | undefined
        let awayNow = false
        let placeNow: Awaited<ReturnType<typeof readPlaces>>[number] | undefined
        let pack: Awaited<ReturnType<typeof packFor>> | undefined
        let spoken: string | null = null
        let charmNow: ReturnType<typeof charmPhase> | null = null
        /**
         * **这句话先上图**（非陪伴型那条；陪伴型走下面 officer.ents 的那句）。
         *
         * 原来只有下面那一句，2026-12-16 起被收进 companion 分支——
         * 任务型的用户原话也得进图，不然下一轮它想不起"他说过什么"。
         */
        if (expert.purpose !== 'companion') {
          void noteUtterance(expert.name, 'user', text, Date.now()).catch(() => undefined)
        }
        const guardFace = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
        /**
         * 专属角色不在策略里时**回退到 admin，不要抛错**。
         *
         * 踩过：/tmp 被清、策略从仓库重建成基础版，所有 agent-* 角色就没了，
         * 于是她一句话都说不出来，只报 `role ... not in the policy document`。
         * 而 `sessions['*']` 本来就是 admin——**兜底和实际生效的角色应该一致**，
         * 检查到"角色缺了"就直接用兜底那个，并在日志里说清。
         */
        const declaredRole = guardFace?.rules().roles?.[expert.roleId] !== undefined
        const effectiveRole = declaredRole ? expert.roleId : 'admin'
        if (!declaredRole) {
          console.log(`${config.prefix} role-fallback expert=${expert.name} role=${expert.roleId} -> admin（名册里的专属角色不在了）`)
        }
        const agentsFace = optionalService<{
          create(options: never): Promise<never>
          resume(options: never): Promise<never>
        }>(ctx, 'agents')
        if (agentsFace === undefined) throw new Error('agents not mounted')
        /** **提示词段账**：`part()` 往里记；所有人共用（任务型没有正文段时是空的）。 */
        const partsLog: { id: string; source: string; chars: number; head: string }[] = []
        /**
         * 下面这几个值后文（same turn 的 after-say）还要用；非陪伴型保持默认。
         * 非陪伴型根本走不到那些 after-say 分支（companion 在 409 就被挡下了）。
         */
        let mindDb!: ReturnType<typeof stateDb>
        let mindBefore!: ReturnType<typeof decaySlots>
        let expected!: ReturnType<typeof openPrediction>
        let conflict: ReturnType<typeof conflictOf> = null
        /** 陪伴型才有这几样（处境压力、规则承诺、语气统计）；非陪伴型保持空值。 */
        let pressures: ReturnType<typeof pressuresOf> = { rows: [], load: 0, dominant: null, chronic: 0, acute: 0 }
        let promiseRows: Awaited<ReturnType<typeof readRules>> = []
        let lifeNow = 0
        let avgWords = 0
        let askedRatio = 0
        if (expert.purpose === 'companion') {
        const bodyPreviewAt = Date.now()
        /**
         * **状态数值，只给元 LLM 看一次。**
         *
         * 先读一次当下的里子和身体（`advance` 后还会算一遍，这里只为拿快照），
         * 压成六行数值，交给记忆官写成一句人话。
         */
        const sheetLife = await readLife(COMPANION_LIFE_ROOT, expert.name, bodyPreviewAt)
        const sheetBody = await readBody(COMPANION_LIFE_ROOT, expert.name, bodyPreviewAt)
        /**
         * 工作记忆也塞进数值表：元 LLM 需要知道"她心里还挂着什么"，
         * 不然它写出来的人只有身体、没有心事。
         */
        const mindDbEarly = stateDb(stateStoreFile(COMPANION_LIFE_ROOT, expert.name))
        const mindEarly = decaySlots(readMind(mindDbEarly, expert.name))
        const mindLines = mindEarly.slice(0, 5).map(row => row.content).join('；')
        /**
         * 卡里"这一档不做的事"只给元 LLM。
         *
         * 它要把"不要解释、不要求和"化成她此刻的状态（"你最不想做的就是替自己辩白"），
         * 而不是原样抄给主模型当命令——**命令她会违抗，状态她会顺着走。**
         */
        const sheetStage = sheetLife.relations.owner?.stage ?? 'stranger'
        const sheetPack = await packFor(expert.name).catch(() => undefined)
        const forbidNow = (sheetPack?.role.relation ?? []).find(row => row.stage === sheetStage)?.forbid ?? []
        const stateSheet = stateSheetOf(sheetLife, sheetBody, bodyPreviewAt)
          + `\n心里挂着：${mindLines === '' ? '暂时没什么' : mindLines}`
          + (forbidNow.length === 0 ? '' : `\n这一档我不做：${forbidNow.join('、')}`)
        /**
         * **把"她是谁"交给记忆官。**
         *
         * 跟主模型拿到的是同一份卡（手写的身份/说话/签名 + 漂移过的性情 + 后来长出的模式），
         * 一个字都不砍——它要写"她此刻"，就得先知道"她"是谁。
         *
         * `turns` 用真实相处段数：写死 1 会让人设末尾挂上"这是你们刚开始说话，别装作很熟"，
         * 跟"相处 5 段、攒了 69 件有分量的事"自相矛盾。
         */
        const officerTurns = Math.max(2, sheetLife.relations.owner?.stretches ?? 2)
        const roleCard = sheetPack === undefined
          ? ''
          : packPersona(sheetPack, {
            turns: officerTurns,
            drift: sheetLife.drift,
            patterns: sheetLife.patterns,
            /**
             * **第一人称。** 这一条是这一次的核心。
             *
             * 交给它第二人称的"你是妲己、你绝不做…"，它写"她此刻"就会顺着用"你"——
             * 实测三轮 3/3 滑成旁白。换成"我是妲己、我绝不做…"，它写的是自己的事。
             */
            perspective: 'first',
          })
        /**
         * **两级都要有三观。**
         *
         * 老板原话："选择源于三观，两级 LLM 都要给。"
         * 元 LLM 没有三观，就只能按数值判"该冷该热"，判出来的是任何人在这些数值下的样子。
         */
        const creed = await readCreed(COMPANION_LIFE_ROOT, expert.name).catch(() => undefined)
        const creedBlock = creed === undefined ? '' : creedPrompt(creed)
        /**
         * **她心里对他的一句话**——她自己写的，原样摆回来。
         * 空着就一个字都不放（说明她还没想明白）。
         */
        const aboutLine = await readAbout(COMPANION_LIFE_ROOT, expert.name, OWNER).catch(() => '')
        const aboutBlock = aboutPrompt(aboutLine)
        /**
         * **她站在哪儿，哪儿就是世界。**
         *
         * 踩过（2026-11-26 15:26）：她 15:03 去了茶楼，提示词里却同时有
         * 「屋里顶到眼前的是那面镜子」和「【街那头那间茶楼】照常开着，茶炉上冒着气」。
         * 她于是说"我就在这半张桌边坐着"——指屋里那张桌。
         *
         * 根是 `worldFacts()` 连参数都没有，写死的永远是那间屋。
         * 现在：在家给屋里清单；在外面给她**所在那个地方**的本来面目
         * （`placePrompt`：有什么、谁看着、什么规矩、这儿做得出的）。
         *
         * 读得早了一点（这一段在 lifeNow 之前），所以用当下时刻——
         * 一次请求里差不了几毫秒。
         */
        /**
         * **这一轮只读一次她在哪。**
         *
         * 踩过（2026-11-26 16:05）：这里一次、后面 officer 之后又一次，
         * 中间隔着一次元 LLM 调用（几秒）。tick 正好在这几秒里写 presence，
         * 于是前半段读到"在屋"、后半段读到"在茶楼"——
         * 提示词标题写【屋里有什么】，内容却是茶楼。
         * **同一个事实读两次，就有两个答案。**
         */
        const presenceNowTalk = await readPresence(COMPANION_LIFE_ROOT)
          .catch(() => ({} as Record<string, ReturnType<typeof presenceOf>>))
        const myPlaces = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
        const myPresence = presenceOf(presenceNowTalk, expert.name, Date.now())
        const awayNow = !isHome(presenceNowTalk, expert.name, Date.now())
        const placeNow = findPlace(myPlaces, myPresence.place)
        const worldFactsText = awayNow && placeNow !== undefined
          /** 关着门就没人在店里（22 点站在米铺门口，不该看见老陈称米）。 */
          ? placePrompt(placeNow, openAt(placeNow, hourOf(Date.now())), hourOf(Date.now()), localDay(Date.now()))
          : await worldFacts().catch(() => '')
        /**
         * **"你在哪儿"只由这一块说。**
         *
         * 三段并成一段：为什么在这儿 / 还待多久 → 这地方长什么样（含人、规矩、
         * 做得出的）→ 铺子这会儿怎么样。以前它们散在四十行里，标题各不相同。
         */
        const stayText = awayNow && placeNow !== undefined
          /** 标题已经说了地名，这句去掉开头的"你人在X"，只留缘由和时辰。 */
          ? presenceLine(placeNow, myPresence, Date.now()).replace(/^你人在[^（]*/, '').replace(/^，/, '')
          : ''
        const shopText = awayNow && placeNow !== undefined
          ? await (async (): Promise<string> => {
            /**
             * **用 `seedShopsIfEmpty` 读：缺的铺子顺手补齐。**
             *
             * 2026-11-26 20:05 —— 世界模型第②层。
             * 原来只有茶楼一条记录，其余十三家连钱和货都没有。
             * 补齐之后，她站到任何一家门口，都能看见"货还有多少、掌柜什么劲"。
             */
            const shops = await seedShopsIfEmpty(join(COMPANION_LIFE_ROOT, 'world'))
              .catch(() => ({} as Record<string, Parameters<typeof shopLine>[0]>))
            const tea = shopIdOf(myPresence.place) === '' ? undefined : shops[shopIdOf(myPresence.place)]
            if (tea === undefined) return ''
            /** 传钟点进去：**同一个铺子，午后和清早不是一回事。** */
            return shopLine(tea, hourOf(Date.now()))
          })()
          : ''
        /**
         * **站在街上，抬头看得见招牌。**
         *
         * 2026-11-26 19:52 她站在街上听见"书铺在招人"，却问"你还没跟我说是哪条街"——
         * 因为【你走过的地方】只列她进过的铺子，而【这会儿你留意的】只给名字不给位置。
         * 于是"书铺"在她脑子里是个不知道在哪的词。
         *
         * 老板 11-25 否掉的是"把整条街的铺子当地图塞给她"（"不饿的时候看见饭店也视而不见"）；
         * 但**抬眼看得见的招牌**是另一回事——她站在街上，招牌就挂在那儿。
         * 所以只在街上时列名字，别的一概不说。
         */
        const signboardLine = (() => {
          if (!awayNow || placeNow?.id !== 'street') return ''
          /**
           * 这里**自己读一次**进度，不借后面那个 `myProgress`——
           * 它在下面才定义，借用会 `Cannot access before initialization`（真踩到了）。
           */
          const here = myPlaces
            .filter(place => place.public && place.id !== 'street' && place.id !== 'room')
            .map(place => place.name)
          return here.length === 0 ? '' : `抬眼看得见这些招牌：${here.join('、')}。`
        })()
        /**
         * **这家铺子记得你欠着什么。**
         *
         * 2026-11-26 20:07 —— 世界模型：截止 + 惰性结算，"别人记得"的第一处落点。
         *
         * 不设定时器：她走进书铺的那一刻，用 `now − dueAt` 一次算出晚多久。
         * 于是"交不上"不是靠平台提醒她，是**掌柜的自己提起来**。
         */
        const owedHereLine = await (async (): Promise<string> => {
          if (placeNow === undefined) return ''
          /** 现在只有书铺会"等人交活"。别的铺子还没有"你欠我"这回事。 */
          if (shopIdOf(placeNow.id) !== 'bookshop') return ''
          const rowsAll = await readPromises(COMPANION_LIFE_ROOT, expert.name).catch(() => [])
          const late = overdueOf(rowsAll, Date.now())
          if (late.length === 0) return ''
          const first = late[0]!
          const days = Math.max(1, Math.floor((Date.now() - (first.dueAt ?? 0)) / 86_400_000))
          /**
           * **欠着了，就记一笔——惰性结算，只记一次。**
           *
           * 2026-11-26 20:18 —— 信誉不另存数：`regardOf` 就是数 `miss` 的条数。
           * 所以这里只要保证"同一件欠账不重复记"（拿承诺 id 当钥匙）。
           */
          const shopNow = shopIdOf(placeNow.id)
          const mineEvents = await readWorldEvents(COMPANION_LIFE_ROOT, {
            place: shopNow, who: expert.name, limit: 50,
          }).catch(() => [])
          const marked = mineEvents.some(row => row.kind === 'miss' && row.what.includes(`#${first.id}`))
          if (!marked) {
            await appendWorldEvent(COMPANION_LIFE_ROOT, {
              at: Date.now(), place: shopNow, who: expert.name,
              what: `欠着#${first.id}`, kind: 'miss',
            }).catch(() => undefined)
          }
          /**
           * 只说掌柜的会说的话，不加一句"你该怎么样"。
           * **时间是替他说话的**：四天前的活还压在这儿，他自己会提。
           */
          return `老板抬眼看了看你：「那部残卷，我等了 ${days} 天了。」`
        })()
        /**
         * **这家铺子记得她。**
         *
         * 2026-11-26 20:11 —— 叙事层的第一个出口："别人记得"。
         * 从世界事件日志里查这家铺子跟她有关的记录，说一句事实：
         * "上次见你是三天前——做过两笔。"
         * **不替掌柜的定态度**：他高不高兴，他自己那张嘴说。
         */
        const rememberHereLine = await (async (): Promise<string> => {
          if (placeNow === undefined) return ''
          const shop = shopIdOf(placeNow.id)
          if (shop === '') return ''
          const rows = await readWorldEvents(COMPANION_LIFE_ROOT, {
            place: shop, who: expert.name, limit: 20,
          }).catch(() => [])
          const said = rememberLine(rows, Date.now())
          /** 欠过几回，他的样子就不一样——只说她看得见的。 */
          const face = regardLine(regardOf(rows))
          /**
           * **她自己也记得。**
           *
           * 2026-11-26 23:1x —— 事件日志有三个写点，可读的只有掌柜那一份。
           * 于是她能听见"上次见你是 3 天前"，却想不起"那回我买的是什么"。
           * 走到这儿才想得起来——不在这一带，人不会随时想起三天前买过米。
           */
          const mine = myDoingsLine(rows, expert.name, Date.now())
          return [said, face, mine].filter(part => part !== '').join(' ')
        })()
        /**
         * **这儿还有别人。**
         *
         * 2026-11-26 21:51 老板："怎么才能让她认识更多的朋友？"
         *
         * 查下来：这个世界里有六个人（妲己、黄蓉、李师师、欧阳克、阿箬、杨玉环），
         * 她们**都是共此在**——有身体、有日子、会写字、会自己出门。
         * 可她们跟王语嫣之间**一条边都没有**，信也一封没通过。
         *
         * 原因很土：**她们从来没在同一个地方出现过**（`presence` 里全在各自屋里）。
         *
         * 所以要让她认识人，第一件事不是加人，是**让她知道"这儿还有谁"**。
         * 同处一地就互相看见；看见了，才谈得上说话、写信、认识。
         */
        const hereMembers: Member[] = []
        const othersHereLine = await (async (): Promise<string> => {
          const at = Date.now()
          const { presence: rowsAll, guests } = await presenceWithGuestsAt(at)
          const names = Object.entries(rowsAll)
            .filter(([who]) => who !== expert.name && who !== OWNER
              && presenceOf(rowsAll, who, at).place === myPresence.place)
            .map(([who]) => who)
          if (names.length === 0) return ''
          const guestNames = new Set(guests.map(row => row.name))
          /**
           * 记一条边：**见过面就是见过面**，这是账不是看法。
           * 只写一次（noteEdge 自己会叠次数），所以这里直接调。
           * 外客只记"见过一面"（初识）——还没说过话，不能记成'说了话'。
           */
          await meetGuestsHere(at, [expert.name])
          for (const who of names) {
            if (guestNames.has(who)) continue
            await noteEdge(COMPANION_LIFE_ROOT, expert.name, who, 'talk', at).catch(() => undefined)
          }
          /**
           * **"这儿还有：黄蓉、李师师。" 不够。**
           *
           * 名字只能让她叫得出人，叫不出"她"。
           * 井台那场（2026-12-14）黄蓉笔下的李师师就是"他"——
           * 因为她手里只有名字。所以这里也按名录摆档案。
           */
          const hereRaw = await membersOf(names).catch(() => [] as Member[])
          const here: Member[] = []
          for (const m of hereRaw) {
            const guest = guests.find(row => row.name === m.name)
            const base = guest === undefined ? m : guestMember(guest)
            const life = guest !== undefined
              ? undefined
              : await readLife(COMPANION_LIFE_ROOT, m.name, at).catch(() => undefined)
            here.push({ ...base, ...(life?.fall === undefined ? {} : { fallen: true }) })
          }
          hereMembers.push(...here)
          return peoplePrompt(here, '这儿还有谁')
        })()
        const placeBlock = awayNow && placeNow !== undefined
          ? [
            `【你人在${placeNow.name}】`,
            stayText,
            worldFactsText,
            signboardLine,
            othersHereLine,
            shopText === '' ? '' : `这会儿：${shopText}`,
            owedHereLine,
            rememberHereLine,
          ].filter(part => part !== '').join('\n')
          : (worldFactsText === '' ? '' : `【屋里有什么】\n${worldFactsText}`)
        const officer = await memoryOfficer(
          expert.name,
          text,
          stateSheet,
          [roleCard, creedBlock, PHANTOM_FOR_OFFICER].filter(part => part !== '').join('\n\n'),
          worldFactsText,
          awayNow,
          hereMembers.map(row => row.name),
          true,
        ).catch(() => ({ block: '', ents: [] as string[], why: '', now: '', appearance: PLAIN_APPEARANCE }))
        /**
         * **显现：交给主模型的是"世界和他者此刻的样子"，不是解释。**
         *
         * 这些开关由元 LLM 下，我们只做两件事：
         * ① 把它翻成她抬眼就能看见的事实（`appearancePrompt`）；
         * ② 在日志里记一个"格子名"（settled/curious/pricked/dread）——
         *   **这个名字绝不进提示词**，她不该知道自己被分在哪一格。
         */
        const appearance = officer.appearance
        const appearanceBlock = appearancePrompt(appearance)
        console.log(`${config.prefix} officer.appearance entity=${expert.name}`
          + ` focus=${appearance.world.focus} possible=${appearance.world.possible.join('+') || '-'}`
          + ` inexplicable=${appearance.world.inexplicable.toFixed(2)} stuck=${appearance.world.stuck}`
          + ` presence=${appearance.other.presence} repl=${appearance.other.irreplaceable.toFixed(2)}`
          + ` demand=${appearance.other.demand} situation=${situationOf(appearance)}`)
        /**
         * **他说自己是什么，就是她知道的关于他的一件事**（`is_a`）。
         *
         * 不用再抽一次实体：这句话里已经带着"我叫X""我做Y"这种自报，
         * 平台只做一次**最笨的精确匹配**（"我...做...的"这种句式），
         * 命中就记一条世界模型。抓不到就不记——**宁可少记，不猜**。
         */
        const selfClaim = /我(?:叫|是|做|在)([^，。,.!?！？]{2,16}?)(?:的|，|。|$)/.exec(text)
        if (selfClaim !== null) {
          const claim = (selfClaim[1] ?? '').trim()
          if (claim.length >= 2) {
            void noteWorld(expert.name, `用户：${claim}`, 'is_a', Date.now()).catch(() => undefined)
            console.log(`${config.prefix} world.self-claim entity=${expert.name} claim=${claim}`)
          }
        }
        /**
         * **坐标层：他说的关于他自己的事，写进最不该丢的那一格。**
         *
         * 2026-11-26 那天他问"我是谁"，她翻回四条"聊过名字的话"，
         * 唯独没有"我姓赵"——因为那句话孤零零的，在向量堆里排不过闲聊。
         *
         * 这里只做一件事：**他说自己的，就记下来**，不衰减、不检索、不排队。
         * 抽不出就什么都不做（`harvestCoord` 已经排除了问句和假设句）。
         */
        const harvested = harvestCoord(text)
        if (harvested.length > 0) {
          const coordBefore = await readCoord(COMPANION_LIFE_ROOT, expert.name)
          const merged = mergeCoord(coordBefore, harvested, Date.now(), text)
          if (merged.changed.length > 0) {
            await writeCoord(COMPANION_LIFE_ROOT, expert.name, merged.coord).catch(() => undefined)
            console.log(`${config.prefix} companion.coord entity=${expert.name}`
              + ` set=${merged.changed.map(row => `${row.key}=${row.value}${row.before === undefined ? '' : `（原 ${row.before}）`}`).join(',')}`)
          }
        }
        /**
         * **图记忆：这句话也上图上。**
         *
         * 表格记"他说了什么"，图记"这句话跟谁、跟什么东西连在一起"。
         * 后者才是"我记得我们聊过茶"这种回忆的来路。
         */
        const namesForGraph = await graphNames(expert.name).catch(() => [] as string[])
        void noteUtterance(expert.name, 'user', text, Date.now(),
          [...new Set([...mentionsIn(text, namesForGraph), ...officer.ents])])
          .catch(() => undefined)

        /**
         * 人设分两套，跟实体那条路一致：
         * - 陪人型：用**她自己的自我**（registry.persona 里是她是谁），不写"扮演某某"、
         *   不写"三句以内"——那些让她像客服，不像人；
         * - 干活型：保持原来的扮演口吻。
         */
        const pack = expert.purpose === 'companion' ? await packFor(expert.name) : undefined
        /**
         * 陪人型也要会"让人看见"。
         *
         * 这条不是话术，是手上的事实：她抓到的图存在工作区 shots/ 里，
         * 回话里写成 `![说明](/copilot/shot/文件名)`，老板那边的气泡里就真出图。
         * 不告诉她，她只会说"图我抓到了"，老板看不见——那就还是空口。
         */
        /**
         * **发图写法也搬到数据了**（2026-12-13 15:50）。
         * 它原来是代码里的一条长字符串——她读到的每一句都不该写在代码里。
         */
        /** §45 试点：发图写法只在提到图时给全文（`when=image`）；没命中返回空串，摘要进 `past.blocksIndex`。 */
        const SHOW_IMAGE = blockOf('past.rulesImage', { heard: text })
        /**
         * 治"像机器"的三条，都是**允许**而不是要求。
         *
         * 机器味不在用词，在密度：每句都完整、都切题、都有分量、都以反问收尾。
         * 人不是这样——人会嗯、会答一半、会说完就完。所以这里给的是许可。
         */
        /**
         * **说话的样子，不是规则清单。**
         *
         * 这一段原来有十余条禁令，删掉了三条——不是它们写错了，是**已经内化**：
         * - "不必每次都回问"：她最近 8 轮的句尾 8/8 是陈述，不是问句。
         * - "七成该是短句"：最近 8 轮 39–67 字，平均 51 字。
         * - "说完就完，别挂补充解释"：跟上一条本是同一件事。
         *
         * 规则留在提示词里的代价是真实的：每一条都在挤占人设和示例的位置，
         * 而且模型读到最后会把它当成"检查清单"，说话开始对表。
         * 外部（SillyTavern）没有行为规则清单，全靠 First Message 定腔调。
         *
         * 留下的都是**还没做到、或者只有这里才说得清**的：
         * 别解释记忆过程、记不清怎么问、别一次全倒、别过度配合、别编由头。
         */
        /**
         * **"说话的样子"搬到数据了**（2026-12-13 15:50）。
         *
         * 这一块原来是一整个数组、十几条注释加十几句台词，全写死在代码里。
         * 现在代码里只剩一行读取——改她说话的方式，改 json，不用重新编译。
         * 那十几条"为什么加这句"的历史留在 git 与本文档里，不留在提示词旁边。
         */
        /** §45 试点：说话的样子只在要她写回话（`text` 非空）时给全文；摘要进 `past.blocksIndex`。 */
        const HUMANNESS = blockOf('past.humanness', { heard: text })
        /** §45：常驻的一行提要（每块 summary）；v1 旧文件没有摘要时为空串。 */
        const BLOCK_INDEX = blockIndexText()
        /**
         * 她的“里子”与“昨天”。
         *
         * 这是她像人的关键一环：进来说话之前，先看见自己此刻什么状态、前几天写过什么。
         * 没有这一段，她每次进门都像刚开机——那是最假的地方，比说错话假得多。
         */
        lifeNow = Date.now()
        await ensureCommonEvent(COMPANION_LIFE_ROOT, lifeNow).catch(() => undefined)
        const lifeRawRead = await readLife(COMPANION_LIFE_ROOT, expert.name, lifeNow)
        /** 出生倾向（同上）：角色包里写的依恋，只在她还是出厂值时采纳一次。 */
        const bornPack = pack?.role.attachment
        const lifeRaw = bornPack !== undefined
          && lifeRawRead.attachment.style === 'secure' && lifeRawRead.attachment.lean === 0.5
          ? { ...lifeRawRead, attachment: { style: bornPack.style, lean: bornPack.lean } }
          : lifeRawRead
        /**
         * 老板来说话了：她在等的那句就算被接住——等待清空、被无视的账也清。
         * 不这么做，她会把"你隔了一天回来"当成"又晾我一次"，越攒越冷。
         */
        const lifeSeen = lifeRaw.awaitingSince > 0
          ? { ...lifeRaw, awaitingSince: 0, probed: false, ignored: 0 }
          : lifeRaw
        /**
         * **身体先推进到此刻，再让身体给情绪打底。**
         *
         * 顺序是有讲究的：`advance` 推的是欲望和睡醒；
         * 身体推的是心跳、唤起、激素。两者都推完，才轮到"身上这口气"
         * 反过来影响"心里这口气"（内感受）。反过来的话，
         * 情绪就永远只看得到自己的旧值，看不到身体。
         */
        const bodyBefore = await readBody(COMPANION_LIFE_ROOT, expert.name, lifeNow)
        const bodyStimuli = stimuliFromUtterance(text)
        /**
         * **欠着的账，身体先开始付。**
         *
         * 用上一轮记下的欠账（这一轮还没产生新的）：半小时内不算，
         * 之后每半小时叠一次——硬撑着不歇，皮质醇慢慢往上走；
         * 该有的那点联结没落着，催产素慢慢往下掉。
         * **当时她没有感觉，现在才开始不对**，这才是"后悔来得迟"的物理来源。
         */
        const bodyNow = unpaidCost({
          ...tickBody(bodyBefore, lifeNow, bodyStimuli, lifeSeen.emotion.mood,
            await ambientFor(COMPANION_LIFE_ROOT, expert.name, lifeNow),
            {
              hunger: lifeSeen.desires.hunger ?? 0,
              fatigue: lifeSeen.desires.fatigue ?? 0,
              thirst: lifeSeen.desires.thirst ?? 0,
              tidiness: (await readHome(COMPANION_LIFE_ROOT, expert.name, lifeNow).catch(() => undefined))?.tidiness ?? 1,
            }),
          /** 位置也一起更新：不然会出现"被搂着，但身上那一栏写着和他隔 1.2 米"。 */
          pose: poseFromUtterance(text, bodyBefore.pose),
          /** 衣着同理：他解了三颗扣子，身体不能还记着"全扣着"。 */
          clothing: clothingFromUtterance(text, bodyBefore.clothing),
        }, lifeSeen.unpaid ?? [], lifeNow)
        /** 账算在哪儿要看得见：不然"身体在付"只是一句设计说明。 */
        if ((lifeSeen.unpaid ?? []).length > 0) {
          const owed = lifeSeen.unpaid ?? []
          const due = owed.filter(row => lifeNow - row.at >= 30 * 60_000)
          if (due.length > 0) {
            const beforeCortisol = bodyBefore.hormones.cortisol
            console.log(`${config.prefix} companion.unpaid-cost entity=${expert.name}`
              + ` due=${due.map(row => row.key).join(',')}`
              + ` cortisol=${beforeCortisol.toFixed(2)}->${bodyNow.hormones.cortisol.toFixed(2)}`
              + ` oxytocin=${bodyBefore.hormones.oxytocin.toFixed(2)}->${bodyNow.hormones.oxytocin.toFixed(2)}`)
          }
        }
        /**
         * 内感受：身体烧着 → 心里静不下来；发紧 → 愉悦被压；被贴着 → 愉悦回一点。
         * 幅度很小，只打底，不覆盖她自报的那些数。
         */
        const lifeAdvancedBase = interoception(advance(lifeSeen, lifeNow).state, bodyNow)
        /**
         * **气消了就先回到"熟"。**
         *
         * 关系卡在摩擦档是 2026-11-24 复盘查到的**最大一个坑**：
         * 妲己和王语嫣都在 friction，看法 -0.27 / -0.38，
         * 而进出摩擦都只能由她自己标——她账是负的，就不会往外走，
         * 于是"吵过一架"变成"永远冷着"，老板看到的"限制太夸张""性格矛盾"有一半是这个。
         */
        const settled = settleFriction(lifeAdvancedBase, lifeNow, OWNER)
        let lifeAdvanced = settled.state
        /**
         * **身体急救：憋到顶，先替她去过一趟。**
         *
         * 2026-11-27 23:56 老板："为什么身体参数这么极端都没有让她做该做的事情呢，比如去尿尿。"
         *
         * 因为平台只"提示"不"强制"：`urgePrompt` 给一行"手边的先搁一搁"，
         * 模型可以不理；她只要不调 `act`，什么都不发生。
         * **而真人憋到 1.0，注意力是过不去的——那不是意志的事。**
         *
         * 所以这一下是身体做的，不是她选的：**先去一趟，回来再说。**
         */
        /**
         * **这一轮要她做的第二件事：自己调身体和情绪。**
         *
         * 2026-11-28 00:31 老板："你要给 llm 一个明确指令，正常回复对话只是第一个，
         * 另外一个是让他自我调节自己的身体和情绪，这样她就会自动挑工具挑阀门了。
         * 你怎么连这个基本的问题屡屡犯错呢？"
         *
         * 因为我一直想的是"怎么让她做那件事"，而不是"**告诉她有两件事**"。
         * 平台不该挑、不该劝、不该指定解法——**只给事实和工具，要求她自己调。**
         */
        const bodilySelfCare = [
          '【这一轮，你要做两件事】',
          '一、**回他**。像平常那样说话。',
          '二、**回头看看你自己身上**（就是开头那几句你心里的话——那是你自己身上觉出来的）：',
          '   哪儿难受、哪儿绷着、哪儿空、哪儿憋着。',
          '   看出来以后，**用你的手去调**——你能做的事都在动作表里',
          '   （做饭、打水、洗衣裳、收拾屋、添炭、出去走一趟……）。',
          '   哪一件管用，你自己挑。**做完，身上真的会变；不做，就挨着。**',
          '   **别在嘴上说"我去做了"——你没调，账上就没有。**',
          '（这两件事没有先后：可以边说边做，也可以先做再回。',
          '  不想调就不调，挨着也是一天。）',
        ].join('\n')
        let bodyFirstLine = ''
        if ((lifeAdvanced.desires.bladder ?? 0) >= 0.95) {
          lifeAdvanced = satisfy(lifeAdvanced, 'bladder')
          bodyFirstLine = '【你刚去过一趟】前头的实在憋不住，你起身去了一趟，回来坐下——这会儿身上松下来了。'
          await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'act_done',
            summary: '憋得太久，起身去解了个手',
            payload: { id: 'pee', via: 'body' },
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.body-first entity=${expert.name} what=bladder`)
        }
        if (settled.why !== '') {
          void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'stage_up', summary: `摩擦 → 熟：${settled.why}`, payload: { why: settled.why },
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.melt entity=${expert.name} ${settled.why}`)
        }
        /**
         * **他开口了，睡着的人得先醒。**
         *
         * 这条以前没有：`expert/say` 整条路不看 `asleep`。
         * 后果是 11-26 中午那一幕——账上写着"睡着"（13:12 睡的），
         * 13:19 之后她照样一句接一句回他，而提示词那边还挂着
         * "你本来睡着了，这会儿是被叫醒的"，两边对不上。
         *
         * 现在叫醒在说话之前发生，睡够了还是没睡够都落在账上。
         */
        /**
         * **睡眠是陪伴型的机制，不是所有专家的。**（2026-12-03，老板指出）
         *
         * 老板原话：「任务型的司墨怎么还能让他有睡眠苏醒状态呢？这是陪伴型的专属啊」。
         *
         * 对。原来这一行**没有任何岗位判断**——`expert/say` 里所有专家，包括
         * 写作助理、掌柜、编导，进来都被问一遍"睡着了吗"，睡着就只回一句梦话。
         * 实测代价：叫她一声没应声（`path=mumble-silent`），老板以为坏了。
         *
         * 任务型要的是**在场**：他在干活，随叫随到；不在场就是故障，不是真实感。
         * 所以非陪伴型的身体，直接当成醒着——不推敲、不改账、不产生梦话。
         */
        const woken = expert.purpose === 'companion'
          ? wakeByCall(lifeAdvanced, lifeNow)
          : wakeByCall({ ...lifeAdvanced, sleep: { ...lifeAdvanced.sleep, asleep: false } }, lifeNow)
        /**
         * **叫不醒的时候，她只在梦里应半句。**
         *
         * 2026-11-26 23:28 老板："只要发消息她肯定会马上醒来回话，
         * 一点都没有叫不醒或者说梦话这种真实感。"
         *
         * 现在：睡得正沉（20~90 分钟）的第一声，人**没醒**。
         * 她不知道有人叫过——所以这一声不写进对话史、不更新"他上句话在几分钟前"，
         * 只留一句梦话在账上（`kind='dream'`）。他要是再叫一声，才真的醒。
         */
        if (woken.kind === 'mumble') {
          lifeAdvanced = woken.state
          await writeLife(COMPANION_LIFE_ROOT, lifeAdvanced)
          const mumbled = await mumbleOf(expert.name, woken.sleptMinutes, lifeNow)
          if (mumbled !== '') {
            await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
              at: lifeNow, kind: 'dream', summary: `梦里应了半句：${mumbled.slice(0, 60)}`,
              payload: { sleptMinutes: woken.sleptMinutes, kind: 'mumble' },
            }).catch(() => undefined)
            console.log(`${config.prefix} companion.mumble entity=${expert.name} slept=${woken.sleptMinutes}m`)
            sendJson(res, 200, {
              ok: true, expertId: expert.name, reply: mumbled, denied: [],
              path: 'mumble', memory: null, memorySource: 'none',
            })
            return
          }
          /** 编不出来就不出声——她确实没醒，沉默才是对的。 */
          sendJson(res, 200, {
            ok: true, expertId: expert.name, reply: '', denied: [],
            path: 'mumble-silent', memory: null, memorySource: 'none',
          })
          return
        }
        if (woken.why !== '') {
          lifeAdvanced = woken.state
          void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'wake', summary: `醒了：${woken.why}`, payload: { why: woken.why },
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.wake entity=${expert.name} why=${woken.why}`)
        }
        await writeLife(COMPANION_LIFE_ROOT, lifeAdvanced)
        /**
         * 她最近说话的样子。**从统计生成，不是写死的形容词**——
         * 口头禅换了、句子长了，这一句就跟着变。这就是"风格自适应"的那一半。
         */
        const stats = lifeAdvanced.style
        avgWords = stats.recentWords.length === 0
          ? 0
          : Math.round(stats.recentWords.reduce((sum, value) => sum + value, 0) / stats.recentWords.length)
        askedRatio = stats.recentEnds.length === 0
          ? 0
          : Math.round((stats.recentEnds.filter(end => end === 'question').length / stats.recentEnds.length) * 100)
        const topFillers = [...new Set(stats.recentFillers)].slice(-3)
        const voiceBits: string[] = []
        if (avgWords > 0) voiceBits.push(avgWords >= 90 ? '最近话说得长而满' : avgWords <= 25 ? '最近话都很短' : '最近话不长不短')
        if (stats.recentEnds.length >= 4) voiceBits.push(askedRatio >= 60 ? '常拿问题收尾' : askedRatio <= 20 ? '很少反问' : '问和不问差不多各半')
        if (topFillers.length > 0) voiceBits.push(`嘴边常挂的是「${topFillers.join('」「')}」`)
        if (stats.recentActions.filter(row => row === 'stage').length >= 3) voiceBits.push('爱在开头加一句括号里的动作')
        if (voiceBits.length > 0) {
          console.log(`${config.prefix} voice.note entity=${expert.name} ${voiceBits.join('；')}`)
        }
        /** 她自己从经历里得出的、关于自己的话（自我叙事，不是出生设定）。 */
        const reflections = expert.purpose === 'companion'
          ? await readReflections(COMPANION_LIFE_ROOT, expert.name)
          : []
        const narrative = expert.purpose === 'companion' ? selfNarrative(reflections) : ''
        /** 她自己对"眼前这个人"得出的结论（不是平台对她的评价）。 */
        /**
         * **读的时候也按那本名册认。**
         *
         * 老的反思里 target 可能是"他"、是"赵甲"、是"赵"——
         * 原来只按 `'老板'` 找，等于一条都碰不上。
         */
        const ownerNames = (await peopleAliasesOf(expert.name).catch(() => ({ owner: [] as string[], known: [] as string[] }))).owner
        const ownerNote = expert.purpose === 'companion'
          ? aboutPerson(reflections, ownerNames.length > 0 ? ownerNames : [USER_ID, '他'])
          : ''
        /**
         * 把"我怎么看他"和"我们到哪一步"一起给她。
         * 这两件事可以不一致（很熟但不信），**不一致本身就是她该知道的处境**。
         */
        const ownerRelation = relationOf(lifeAdvanced, OWNER)
        const regardNow = ownerRelation.regard ?? 0
        const relationNote = expert.purpose === 'companion'
          ? `【你跟他】走到了「${ownerRelation.stage === 'close' ? '亲近' : ownerRelation.stage === 'friction' ? '有疙瘩' : ownerRelation.stage === 'familiar' ? '熟了' : '还生'}」这一步；`
            /**
             * **括号里的数字去掉了。**
             *
             * 2026-11-26 回归 review 查出来的：这里原来写着
             * "你心里对他的看法是 说不上好坏（-0.24）"。
             * 一个宋人不会说"我信他到 -0.09 分"——那是我们的刻度，不是她的感觉。
             * 数值留着是给平台算的，**不许摆到她眼前**（基座第一条：她只能被理解，不能被测量）。
             */
            + `你心里对他的看法是 ${regardNow >= 0.3 ? '还算认可' : regardNow <= -0.3 ? '留着三分防备' : '说不上好坏'}。`
            + (ownerRelation.note === undefined ? '' : `你上次想明白的一句：${ownerRelation.note}`)
          : ''
        const voiceNote = voiceBits.length === 0
          ? ''
          : `你最近说话的样子：${voiceBits.join('；')}。（这是你自己这几轮的样子，不是你该有的样子。）`
        const journalRows = expert.purpose === 'companion'
          ? await recentJournal(COMPANION_LIFE_ROOT, expert.name, 3, lifeNow)
          : []
        const promises = expert.purpose === 'companion'
          ? await readPromises(COMPANION_LIFE_ROOT, expert.name)
          : []
        /**
         * 信箱：把别人留的话摆到她眼前。
         *
         * **不自动回**——这是整个通信内核的根：没有自动回复，就没有自动循环。
         * 这里只把未读念给她听（最多五条），回不回是她的事。
         */
        const letters = expert.purpose === 'companion'
          ? await readInbox(COMPANION_LIFE_ROOT, expert.name)
          : []
        const letterBlock = inboxPrompt(letters, lifeNow)
        /**
         * 世上有什么东西。**只报事实**（东西、主人、剩几份），不说该不该要。
         * 稀缺只有在被看见的时候才起作用——看不见的东西，有跟没有一样。
         */
        const worldBlock = expert.purpose === 'companion'
          ? worldPrompt(await readWorld(COMPANION_LIFE_ROOT), await sightOf(expert.name))
          : ''
        if (expert.purpose === 'companion') {
          console.log(`${config.prefix} inbox.check entity=${expert.name} total=${letters.length} unread=${letters.filter(row => row.readAt === 0).length} block=${letterBlock === '' ? 'empty' : 'ok'}`)
        }
        if (letterBlock !== '') {
          /** 念给她看就算读过了；"已读不回"这件事本身也是社交信息。 */
          await writeInbox(COMPANION_LIFE_ROOT, expert.name,
            letters.map(row => (row.readAt === 0 ? { ...row, readAt: lifeNow } : row))).catch(() => undefined)
        }
        const promiseBlock = promisePrompt(promises, lifeNow)
        /** 摆到眼前就算提醒过一次；超过三次不再提，免得变唠叨。 */
        if (promises.some(row => row.doneAt === 0 && row.reminded < 3)) {
          await writePromises(COMPANION_LIFE_ROOT, expert.name,
            promises.map(row => (row.doneAt === 0 && row.reminded < 3 ? { ...row, reminded: row.reminded + 1 } : row)))
            .catch(() => undefined)
        }
        /**
         * **接过一次就重新计时。**
         *
         * 有期限的活（`dueAt > 0`）本来就不受"三次"限制；这里再加一条：
         * 她每推进一次（`copied` 变了），提醒计数归零——
         * 因为她已经动过手了，这时候再说"你还没办"是冤枉她。
         */
        /**
         * **她人在哪儿**——这条不是装饰，它决定这一段对话的密度。
         * 一个在藏书楼里翻书的人，回话本来就该短、该慢；她不会坐下来跟人长聊。
         */
        /**
         * 她人在哪儿、算不算在家：**这一轮开头就读过了**（见 `worldFactsText` 那段）。
         * 这里不再读第二遍——同一个事实读两次，就会出现两个答案。
         */
        /** 今天这地方正在发生的事（平台投放；同一地方当天不变）。 */
        const happeningNow: readonly string[] = awayNow
          ? happeningsOf(myPresence.place, localDay(lifeNow), new Date(lifeNow).getHours())
          : []
        /**
         * **她多久想起来看一眼，由地方决定。**
         *
         * 藏书楼翻进去了就是半小时，茶馆人声嘈杂反倒常摸出来看一眼。
         * 冷却期内她仍会应，但只能说一两句；真正的话记在"欠着"里，
         * 等下次抬头（tick）再补——不是随机延迟，是注意力被别的事占着。
         */
        const glanceNow = awayNow ? (placeNow?.glance ?? 0) : 0
        let coolingOff = false
        if (awayNow && glanceNow > 0) {
          const recentSpeak = await readTrace(COMPANION_LIFE_ROOT, expert.name, 4, lifeNow).catch(() => [])
          const lastSaid = [...recentSpeak].reverse().find(row => row.kind === 'speak')
          coolingOff = lastSaid !== undefined && lifeNow - lastSaid.at < glanceNow * 60_000
          if (coolingOff) {
            await markOwed(COMPANION_LIFE_ROOT, expert.name, OWNER, myPresence.place, lifeNow).catch(() => undefined)
            console.log(`${config.prefix} companion.glance-cooling entity=${expert.name} place=${myPresence.place} glance=${glanceNow}m`)
          }
        } else if (!awayNow) {
          /** 回了屋就该还清：屋里不限速，没有"抽空"这回事。 */
          await clearOwed(COMPANION_LIFE_ROOT, expert.name, OWNER).catch(() => undefined)
        }
        /**
         * **"她在哪"只由 `placeBlock` 说一次。**
         *
         * 2026-11-26 回归 review：这一段原来第一句就是 `presenceLine`（你人在茶楼…），
         * 而前面已经有一块【你所在的地方】、后面还有一块【茶楼这会儿的样子】——
         * 隔着四十行说三遍同一个地方。这里只留"你这是抽空看一眼"这类**行为提示**。
         */
        const awayBlock = awayNow
          ? [
            /**
             * **这里原来还有一份 `placePrompt(placeNow)`——是重复的。**
             *
             * 2026-11-26 22:16 踩的：上午合并"她在哪"时把这句并进了 `placeBlock`，
             * 但这一段漏了没删。于是同一句话**注入了两遍**，
             * 而且这一份**不看营业时间**——22 点茶楼关了，她还看见"掌柜的在柜台后算账"。
             */
            happeningNow.length === 0
              ? ''
              : `【今天这儿正发生的】\n${happeningNow.map(item => `· ${item}`).join('\n')}\n`
                + '（这些都是你眼下看得见的。他问到，你就说你知道的那部分；没听全就说没听全，别替人家把故事补完。）',
            '你这是抽空看了一眼手机/听人捎了句话，回话要短，两三句就完，'
              + '别在这儿长聊；说清什么时候回来就行。',
            coolingOff
              ? '**你刚才已经应过一句了。**这一句只回一句短的（十几个字上下），别铺开讲道理——'
                + '手上还有书要翻/热闹要听。真要说的话，留到回头再说。'
              : '',
            placeNow?.hands === 'pocket'
              ? '手边没有那张桌子：查一两句可以，摊开东西干活得回屋。'
              : '',
          ].filter(Boolean).join('\n')
          : ''
        /**
         * **她知道的事**（从图里读）。
         *
         * 不是"提示词里写的规矩"，是她走过、看过、想出来的：
         * 茶馆过午就散、书楼不许出声、老板能做主改策略。
         * 这些摆在她面前，她说话时才有"我知道"的底气。
         */
        const worldKnown = graphReady() ? await worldOf(expert.name, 8).catch(() => []) : []
        const knownBlock = worldKnown.length === 0
          ? ''
          : ['【这一带的规矩（你自己撞见过的）】', ...worldKnown.map(row => `- ${row.content}`)].join('\n')
        /**
         * **她翻到过的那几页**（`companion-texts`）。
         *
         * 2026-11-27 17:49 老板："我问她红楼梦，她说读过……实际上她啥都知道。"
         *
         * 她的"读过"没有来处：模型全知，人格卡写了"诗书典故"，
         * 而屋里那本翻过的书**一个字都没翻出来过**——三样里只有最后一样是她自己的，
         * 偏偏是空的。于是"我知道"只能靠前两样撑着，那就是演。
         *
         * 现在：她翻过的每一页都记账，这里的清单就是**全部**。
         * 清单外的，她只可能"听过名儿"。
         */
        /**
         * **有人给她送过东西。**
         *
         * 2026-11-27 21:1x 老板："送了两次东西，感觉她都没感觉。"
         *
         * 物进了家（`灶上还温着…` 在提示词里），但那是**环境的一行**；
         * 她答的是"桌上没多出一碗汤。你上回说包子，这回说汤。汤在哪儿？"——
         * 她要的不是"缸里多个数"，是**"有人为我跑了一趟"这件事**。
         */
        /**
         * **这院里住着谁。**
         *
         * 2026-11-27 22:25 —— 金镶玉一开口只说"井台就我一个"：她不知道别人。
         * 她要当"认识所有人的那个人"，先得看见有人。
         * **只给她名字。** 谁家缸空了、谁这会儿在哪儿——那些要她自己看见、自己听来。
         * （第一版给的是状态清单，那等于把她变成一个查询接口。）
         */
        const neighboursText = neighboursPrompt(await (async () => {
          const all = await readRegistry().catch(() => [] as ExpertRecord[])
          const names = all
            .filter(row => row.purpose === 'companion' || row.purpose === undefined)
            .map(row => row.name)
          return neighboursOf(COMPANION_LIFE_ROOT, names, expert.name)
        })())
        const giftsBlock = giftPrompt(
          await readGifts(COMPANION_LIFE_ROOT, expert.name).catch(() => []),
          Date.now(),
        )
        const textsBlock = textsPrompt(
          await readTexts(COMPANION_LIFE_ROOT, expert.name).catch(() => []),
          Date.now(),
        )
        /**
         * **她说了要做、还没做成的事**（`companion-task`）。
         *
         * 这些话是她自己说出口的，平台只是替她记着——
         * 不催、不派活，**只让她的嘴和手对得上账**。
         */
        const tasksBlock = taskPrompt(
          await readTasks(COMPANION_LIFE_ROOT, expert.name).catch(() => []),
          Date.now(),
        )
        /** 你们之间的几句私话（只在这个人的上下文里给）。 */
        const lingoBlock = lingoPrompt(await readLingo(COMPANION_LIFE_ROOT, expert.name).catch(() => []))
        /**
         * **她答应过的"以后怎么说话"。**
         *
         * 2026-11-24 17:30 那场：答应把"嗳"换成"赵"，第一句就违约，26 句里破 7 句。
         * 所以这层不是"提醒她记得"，是**每轮都在她眼前的一条规矩**，
         * 而且下面还有一道出话后的校验兜着。
         */
        promiseRows = await readRules(COMPANION_LIFE_ROOT, expert.name).catch(() => [])
        const ruleText = rulePrompt(promiseRows, lifeNow)
        const aimBlock = (lifeAdvanced.aims ?? []).length === 0
          ? ''
          /**
           * **不是待办清单，是"你自己认下的事还没做完"。**
           *
           * 原来写"今天要不要往前凑一点，由你定"——一个"要不要"就把它变成了任务，
           * 而她可以答"不要"，然后它就永远躺在那儿。
           * 现象学里这叫筹划（Entwurf）：她总是已经往那儿走了，不是站在选项前面。
           */
          : ['【你自己认下的、还没做成的事】',
            ...(lifeAdvanced.aims ?? []).filter(row => (row.doneAt ?? 0) === 0).map(row => `- ${row.text}`),
            '这些不是谁派给你的，是你自己看出来的。凑不动就搁着，'
              + '但它们还在那儿——你心里知道有几件没做成。'].join('\n')
        /**
         * **身体**：这一轮先把身体推进到"现在"，再把她自己那句话里描述的动作喂进去。
         *
         * 顺序有意义：他伸了手，身体先变了（心跳、呼吸、湿润），她开口时
         * 是在一个已经变了的身体里说话——而不是先想好词、再补一句"我心跳很快"。
         *
         * 刺激只从**老板那句**里取。她自己的话不进（那是她的表述，不是世界发生的事），
         * 否则拿她的台词反推她的身体，等于自证。
         */
        if (bodyStimuli.length > 0) {
          console.log(`${config.prefix} companion.body-stim entity=${expert.name} n=${bodyStimuli.length}`
            + ` kinds=${bodyStimuli.map(s => `${s.kind}${s.part === undefined ? '' : ':' + s.part}@${s.intensity.toFixed(2)}`).join(',')}`
            + ` arousal=${bodyNow.physiology.arousal.toFixed(2)} hr=${Math.round(bodyNow.physiology.hr)}`)
        }
        void writeBody(COMPANION_LIFE_ROOT, bodyNow).catch(() => undefined)
        /**
         * **实验开关**：`noBody: true` 时这一轮不注入身体摘要。
         *
         * 加这个不是为了产品，是为了**能测量**——"身体到底有没有影响她说话"
         * 这件事，靠读对话猜不出来。要同一句话，开一次关一次，比长度、比断裂、比提不提身体。
         * 默认永远开着，只有显式传 true 才关。
         */

        /**
         * **工作记忆**：七个槽，按显著度抢位，不刷新就掉出去。
         *
         * 这一层以前完全没有——她只记得住"窗口里还没被裁掉的那几句"，
         * 所以每轮都像换了个脑子。现在她心里确实挂着几件事，而且会忘。
         */
        /**
         * **两头都在拉你。**
         *
         * 八个欲望以前各涨各的，从不打架——她看起来永远在"顺手做最想做的那个"，
         * 那不是人，是求最大值。真正的张力来自**两个都想要、只能顺一样**，
         * 而放弃的那一份会留在心里。
         *
         * 平台只负责**发现**这两头，不负责裁决。选哪个是她的事。
         */
        conflict = conflictOf(lifeAdvanced)
        if (conflict !== null) {
          /** 同一对两头，30 分钟内只记一次——踩过：连记三十多条，把日志刷成了流水账。 */
          const conflictKey = `${conflict.care.key}:${conflict.reach.key}`
          const lastConflict = conflictSeen.get(expert.name)
          const quiet = lastConflict !== undefined
            && lastConflict.key === conflictKey && lifeNow - lastConflict.at < 30 * 60_000
          if (!quiet) conflictSeen.set(expert.name, { key: conflictKey, at: lifeNow })
          if (!quiet) void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow,
            kind: 'desire_conflict',
            summary: `两头在拉：${conflict.care.key}(${conflict.care.value.toFixed(2)}) vs ${conflict.reach.key}(${conflict.reach.value.toFixed(2)})`,
            payload: conflict,
          }).catch(() => undefined)
        }

        /**
         * **身上一股劲，心里一本账。**
         *
         * 快系统只看身上（催产素拉、皮质醇推），慢系统只看账（regard/trust/guard）。
         * 方向相反时才叫打架——"我知道该走了，可我没走"就是这种时候。
         * **平台只诊断，不裁决**：谁压过谁是她那一刻的事。
         */
        const clash = clashOf(bodyNow, relationOf(lifeAdvanced, OWNER), lifeNow)

        /**
         * **两下里在扯。**
         *
         * 原来这里是两段：一段说"愁吃穿和想找人一起要你"，一段说"身上想近、账上想退"。
         * 两段标题不同、意思重叠，一起摆着就是两份表格。
         * 合成一段——都是"两样都真、先后你定"，平台不给答案。
         */
        if (clash.clash) {
          void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow,
            kind: 'system_clash',
            summary: `身上要${clash.fast === 'approach' ? '近' : '退'}（${clash.fastWhy}），账上要${clash.slow === 'approach' ? '近' : '退'}（${clash.slowWhy}）`,
            payload: clash,
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.clash entity=${expert.name} fast=${clash.fast} slow=${clash.slow}`)
        }

        /**
         * **她自己浮上来的念头**（原来走 pre-step 注入，会落进会话历史）。
         * 现在贴在提示词正文里，跟 `lifeBlock` 一起走 system——不进历史。
         */

        /**
         * **处境：一条通路，三个出口。**
         *
         * 汇完再分——注意力（谁挤进工作记忆）、能力（能说多长）、提示词（最压在头上的是什么）。
         * 以前这三处各读各的，于是 `hunger=1.00` 哪一处都没生效。
         */
        /**
         * **"两股劲打架"是一个事件，不是背景噪音。**
         *
         * 踩过（2026-11-24 20:1x）：clash 一旦成立就每轮都往提示词里塞一遍，
         * 妲己那边连着几十轮都是"身上要近、账上要退"——她每句话都得先处理一遍
         * 这个纠结，于是看起来反复无常。
         *
         * 现在只在这一下**刚打架**（方向变了）或**隔了两小时**时才算压力；
         * 中间那些轮次照旧记日志，但不再压在她嘴上。
         */
        const clashKey = `${clash.fast}:${clash.slow}`
        const seenClash = clashSeen.get(expert.name)
        const clashFresh = clash.clash && (seenClash === undefined || seenClash.key !== clashKey
          || lifeNow - seenClash.at > 2 * 3_600_000)
        if (clash.clash) clashSeen.set(expert.name, { key: clashKey, at: clashFresh ? lifeNow : (seenClash?.at ?? lifeNow) })
        pressures = pressuresOf(lifeAdvanced, bodyNow, lifeNow, { clash: clashFresh })
        /** 同一组压力半小时只提一次——不然她会连着七八轮只会要吃的。 */
        const pressureKey = pressures.dominant?.key ?? ''
        const seenPressure = pressureSeen.get(expert.name)
        const pressureQuiet = seenPressure !== undefined
          && seenPressure.key === pressureKey && lifeNow - seenPressure.at < 30 * 60_000
        if (!pressureQuiet && pressureKey !== '') pressureSeen.set(expert.name, { key: pressureKey, at: lifeNow })
        if (pressures.load >= 0.45) {
          console.log(`${config.prefix} pressure entity=${expert.name} load=${pressures.load.toFixed(2)}`
            + ` chronic=${pressures.chronic.toFixed(2)} acute=${pressures.acute.toFixed(2)}`
            + ` top=${pressures.dominant === null ? '-' : pressures.dominant.key}`)
        }

        /**
         * **这一档的规矩：只报"在哪一档"，不抄清单。**
         *
         * 原来这里拼的是 `【这一档的规矩】可以：碰你的袖子…／不做：说自己的事`。
         * 拿掉了。理由三条（A/B 实测见提交说明）：
         *
         * 1. 重复——元 LLM 那份已经写着"这一档我不说自己"。
         *    一份是"她不想说"，一份是"她不许说"，后者会把前者盖掉。
         * 2. 否定式不可靠——LLM 对否定句的理解本身不完备
         *    （arXiv 2606.16867：能识别否定，但达不到完整）。
         * 3. 枚举就是框死——"可以碰你的袖子"一列出来，清单外的动作
         *    （把茶碗摆正、在手背上试碗温）就不敢做了。
         *
         * 档位本身仍然要说：她得知道自己这段关系走到哪儿，
         * 不然"熟"和"有疙瘩"两档的举止会串。但只说档名，不给清单。
         */
        const stageNow = relationOf(lifeAdvanced, OWNER).stage
        const ruleBlock = `【你跟他现在】${stageNow === 'close' ? '亲近' : stageNow === 'friction' ? '有疙瘩' : stageNow === 'familiar' ? '熟了' : '还生'}。`

        mindDb = mindDbEarly
        mindBefore = mindEarly
        /** 上一轮她猜"这句会让我往上还是往下"，这一轮回来看准不准。 */
        expected = openPrediction(mindDb, expert.name)
        /**
         * **她此刻，由元 LLM 写，不由平台拼。**
         *
         * 这里原来连着十段硬编码状态：selfStateText（十几行诊断）、
         * bodyPrompt（心跳呼吸湿了没）、mindPrompt（七个槽）、
         * pressurePrompt（最压着什么）、tensionBlock（两下里在扯）、
         * unpaidPrompt（还欠着）——把提示词顶到 8365 字，
         * 而"怎么用平台"的说明书比"她是谁"还多。
         *
         * 现在：数值交给记忆官，它写一句人话（`officer.now`），她只读那句。
         * 那几句往往比一堆分项报告准——它写的是"饿是真饿，可他刚那几句还堵着"，
         * 那是**两个压力叠在一起之后的人的反应**，分项报告永远写不出来。
         *
         * 兜底：它没写出来（校验没过/超时），就用平台的原文。
         */
        /**
         * **不加标题。**
         *
         * 原来写 `【你此刻】\n${officer.now}`——元 LLM 写的是"我这会儿怎样"，
         * 前面却挂一个"你此刻"，等于平台以第二人称跟她说话，
         * 把她自己的句子变成别人给她的判词。她只能演，不能顺着想。
         *
         * 现在直接并进人设尾。它读到的就是自己心里那句话，接得上人设里那个"我"。
         */
        /**
         * **兜底也要说人话。**
         *
         * 原来兜底用 `selfStateText`——那是平台写的第三人称诊断
         * （"说话会短、会绕开某些话"）。它的口吻是"关于她"，
         * 跟"我在觉"是两回事；两种都给她，等于这轮换个人。
         *
         * 宁可这一轮只有人设、没有此刻（人设本来就带着性格和签名），
         * 也不要塞一段别人对她的判词。
         */
        /**
         * 末尾补一个空行：这一段是"我心里"，下一段常是"你现在人在外面"（平台的口吻）。
         * 两个视角紧贴着，读起来像一个人说着说着突然被念了一句判词。
         * 分开，是让"我想"和"事实"各自成段。
         */
        const nowBlock = officer.now === '' ? '' : `${officer.now}\n`
        /**
         * **几号、几点、认识多久。**
         *
         * 老板 2026-11-26 13:32："她的时间体系跟我不一样，昨晚到现在才一天不到，
         * 她却说认识我好几天了，这个时间对齐，你没做。"
         *
         * 主提示词里原来**没有钟点**：`officer.now` 写的是心里话，
         * `selfStateText` 里那句"现在是下午 13 点"又没进这条链。
         * 于是 13:32 她说"中午好"，把午觉当清早，把十八个钟头说成"这几天"；
         * 而"这几天"被回放进下一轮，越说越像真的。
         *
         * 这一段是平台口吻的**事实**，跟"我心里"分开摆：只给数，不给判断。
         */
        /**
         * 上一句话离现在多久。
         *
         * **这一条要格外小心地挑**：本轮的"他说的那句"此刻已经落了 trace，
         * 拿错了就会变成"他上一句话就在刚才"，等于什么都没说。
         * 所以：最后一条 heard 若在三十秒内，当成本轮；取它前面那一条。
         */
        const heardRows = (await readTrace(COMPANION_LIFE_ROOT, expert.name, 8, lifeNow).catch(() => []))
          .filter(row => row.kind === 'heard')
        const lastHeard = heardRows.at(-1)
        const prevHeard = heardRows.at(-2)
        const lastHeardAt = lastHeard === undefined
          ? 0
          : lifeNow - lastHeard.at > 30_000 ? lastHeard.at : (prevHeard?.at ?? 0)
        const clockBlock = `【现在】\n${clockLineOf(lifeAdvanced, lifeNow, OWNER, lastHeardAt)}`
        /**
         * **他是谁——不靠检索，每轮都在。**
         *
         * 这跟【现在】是同一类东西：平台口吻的**事实**，不是"我想起了什么"。
         *
         * 为什么要单列一块：2026-11-26 那天她翻回了四条"聊过名字的话"，
         * 唯独没有"我姓赵"——因为那句话孤零零的，在向量堆里排不过闲聊。
         * 于是她说"你叫什么我还没问过"。她真听过，只是那一轮没被递到眼前。
         *
         * 空着就不写：没听他说过，就一个字都不给。
         */
        const coordText = coordPrompt(await readCoord(COMPANION_LIFE_ROOT, expert.name).catch(() => ({ facts: [], updatedAt: 0 })))
        /**
         * **她没听过，也不能一片空白。**
         *
         * 2026-12-12。老板："李师师还是记不起我是谁。"
         *
         * 查了：她根本没有 `coord.json`。上面那段注释的原则是"空着就不写：
         * 没听他说过，就一个字都不给"——可那句话是 **11-26** 定的，
         * 前提是"她真听过、只是没被递到眼前"。实际是：
         * 老板说"我叫赵甲"那一轮，**只有王语嫣抽到了**，
         * 其余九个人一句都没落下——她们不是忘了，是从来没被告知。
         *
         * 平台自己一直知道这个人是谁（`OWNER_HANDLE`，身份归一的唯一出口），
         * 这条信息却从没进过任何一个角色的提示词。
         *
         * 所以补一句兜底，**但要说得诚实**：这是平台知道的，不是他亲口对她说的。
         * 她可以说"你还没告诉我你叫什么，我只知道别人这么叫你"——
         * 比一片空白强，也比假装配得上"我们聊过"强。
         */
        /**
         * **措辞要能直接回答"我叫什么"。**
         *
         * 第一版我写的是「别人叫他：赵甲。这个名字是平台上的登记，他还没亲口跟你说过」——
         * 实测她读到之后回"姓什么，我还是空的"。
         *
         * 不是没读到（日志 `companion.coord from=platform len=65` 证明进了），
         * 是**这句话在她耳朵里不算答案**："别人叫他"是别人的事，"没亲口说过"是没听过。
         * 两条一叠，等于"我不知道"。
         *
         * 改成直说：他叫什么、这名字哪来的、能不能用，三件事分开写。
         */
        const coordBlock = coordText === ''
          ? '【他是谁】\n- 你还没听他说过自己叫什么。\n'
            + '- 名字是他自己告诉你的；他没说，你就先叫「他」。\n'
            + '- 他要是想让你叫别的，会自己告诉你。'
          : `【他是谁（你自己知道的）】\n${coordText}`
        console.log(`${config.prefix} companion.coord entity=${expert.name} from=${coordText === '' ? 'platform' : 'heard'} len=${String(coordBlock.length)}`)
        /**
         * **她长什么样——常驻，不靠照镜子。**
         *
         * 2026-11-26 17:25 老板："你觉得写成她的话这个照镜子的方式合适吗？去外面看看别人怎么做的。"
         *
         * 查完回来，我原来那套设计错在**分层**：
         * 我把"她长什么样"当成了"被撞才浮现的情景"（要靠照镜子，还分三次看清），
         * 它其实是**坐标**——跟他叫什么同一级，人不需要"检索"才知道自己长什么样。
         *
         * 外部实践也一致：角色卡把外貌写进常驻 description（永不缺席），
         * 图片一律不喂模型；防背诵靠格式与示例，不靠场景。
         *
         * 镜子保留，但只做一件事：在对话史里留下"我第一次看清自己"这个事件，
         * 日后可以被引用（"我那天照镜子才看清我眼角那颗痣"）。
         */
        const lookHome = await readHome(COMPANION_LIFE_ROOT, expert.name, Date.now()).catch(() => undefined)
        /**
         * **她照过镜子没有？**
         *
         * 照过，才把"看起来什么样"给她（眼睛、鼻、嘴、那颗痣）；
         * 没照过，只给她的身体图式（高矮胖瘦、手、声音）。
         * 这不是数据缺失，是**她的处境**：人知道自己瘦，却不知道自己看起来什么样。
         */
        const seenBefore = await readFile(join(COMPANION_LIFE_ROOT, expert.name, 'world-seen.json'), 'utf8')
          .then(raw => JSON.parse(raw) as Record<string, number>)
          .catch(() => ({} as Record<string, number>))
        const lookText = lookPrompt(
          await readFace(await faceDirOf(expert.name, packRoots())).catch(() => ({})),
          lookHome?.worn,
          (seenBefore.mirror ?? 0) > 0,
        )
        const lookBlock = lookText
        /**
         * **这一刻的演法。**
         *
         * 不写"你要有感情"（那是评论，她做不到），只写**能执行的数**：
         * 一句最多几个字、停多久、允许几处省略号、先叫一声还是直接说事。
         *
         * 为什么放在最靠近"你此刻"的位置：情绪是当下的，演法也得是当下的。
         * 离她这句回话越近，越是"现在这样说话"，而不是"你这个人一向这样说话"。
         */
        /**
         * 越界强度**没有存在情绪里**，只在 trace 的 `feel` 事件里留了痕
         * （`life.state` 只存 p/a/d，边界是事件不是状态）。
         * 所以这里从最近的 trace 里取，取不到就当没被碰——
         * 宁可少演一档，也不能凭印象给她加上"被冒犯"。
         */
        const feelRows = await readTrace(COMPANION_LIFE_ROOT, expert.name, 20, lifeNow).catch(() => [])
        /**
         * **越界是事件，不是状态——它得会淡。**
         *
         * 没有时间窗的话，一次"被冒犯"会挂二十轮：她明明半小时前就过去了，
         * 还在用"说不下去"的口气说话，那就是记仇，不是记性。
         * 二十分钟：够她把话说完，也够她缓过来。
         */
        const lineWindowMs = 20 * 60_000
        const lastLine = [...feelRows].reverse()
          .filter(row => row.kind === 'feel' && lifeNow - row.at <= lineWindowMs)
          .map(row => (row.payload as { line?: number } | undefined)?.line)
          .find(value => typeof value === 'number')
        const delivery = styleOf({
          pleasure: lifeAdvanced.emotion.now.pleasure,
          arousal: lifeAdvanced.emotion.now.arousal,
          dominance: lifeAdvanced.emotion.now.dominance,
          ...typeof lastLine === 'number' ? { line: lastLine } : {},
          stage: relationOf(lifeAdvanced, OWNER).stage,
        })
        const deliveryBlock = deliveryPrompt(delivery)
        console.log(`${config.prefix} companion.delivery entity=${expert.name} max=${delivery.maxSentence} pause=${delivery.pauseMs}ms ellipsis=${delivery.ellipsisMax} open=${delivery.openWith} why=${delivery.why}`)
        /**
         * **她自己的口气。**
         *
         * `mem-neural` 里那 486 条只喂了她的回复——记的不是"说过什么"，
         * 是"怎么说的"。它的 recall 拿当前隐状态当探针，问"顺着我现在这个调子，
         * 我以前是怎么说的"。这一段接上之后，她的语气才有跨轮的连续性；
         * 不接，每轮都从 examples.md 重新起头。
         */
        const voiceBlock = expert.purpose === 'companion'
          ? await voiceSamples(
            expert.name, text, tenantOfExpert(expert), 'owner',
          ).catch(() => '')
          : ''
        /**
         * **这一块的收益远小于害处，先停掉。**
         *
         * 2026-11-28 19:1x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"。
         * 查提示词，这一段是回音室：
         *
         *   【你以前这个调子的起手】
         *   - 没别的打算。等你那句准话。 你不给，我就…
         *   - 赵——我坐不住。你说这是什么。
         *
         * 它按"跟这一句语义相近"取回她的旧话，所以**她越想一件事，越会取回那件事的旧话**；
         * 取回来摆在"你以前就是这么起手的"下面，她就再说一遍，说完又被存进去。
         * 一次执念，变成一台复读机。
         *
         * 当初接它是为了"跨轮的腔调连续性"。可腔调本来就在人设、日记、creed 里；
         * 这一块多给的只是"内容"，而内容正好是她最不该被提醒的那部分。
         *
         * **停掉，不是改小。** 留代码在，是因为 `noteUtterance` 那条记录还有别的用处
         * （联想库拿去查"她提到过谁"）；只是不再喂回她眼前。
         */
        const voiceForPrompt = ''
        if (voiceBlock !== '') console.log(`${config.prefix} voice.samples entity=${expert.name} lines=${voiceBlock.split('\n').length - 1}`)
        const awakeBlock = await takeAwakeBlock(expert.name)
        const skillsNow = await readSkills(COMPANION_LIFE_ROOT, expert.name).catch(() => [])
        /**
         * **世界刚才自己动了一下。**
         *
         * 只读一次：读到就标 consumed，不重复塞。
         * 她读到的是一句事实（"砖自己亮了一下，又灭了"），
         * 要不要理它，是她的事。
         */
        const lureNow = await (async (): Promise<{ kind: string, text: string }> => {
          const file = join(COMPANION_LIFE_ROOT, expert.name, 'lure.json')
          try {
            const raw = JSON.parse(await readFile(file, 'utf8')) as { consumed?: boolean, kind?: string, text?: string }
            if (raw.consumed !== false || typeof raw.text !== 'string' || raw.text.trim() === '') return { kind: '', text: '' }
            await writeFile(file, JSON.stringify({ ...raw, consumed: true }, null, 2), 'utf8').catch(() => undefined)
            return { kind: typeof raw.kind === 'string' ? raw.kind : '', text: raw.text.trim() }
          } catch {
            return { kind: '', text: '' }
          }
        })()
        /**
         * **她屋里还剩什么，身上有几个钱。**
         *
         * 两件事分开给，因为它们在生活里本来就不同：
         * - 缸和米袋在灶边盖着，人平时不惦记；快见底了心里才有数（`homePrompt` 只在这时说）。
         * - 兜里几个钱是天天数的，她当然清楚（`pursePrompt` 直接报数）。
         *
         * 而且这两样只在**她自己屋里**才有意义：人在茶楼，惦记家里米缸是没道理的。
         */
        const homeNow = await readHome(COMPANION_LIFE_ROOT, expert.name, lifeNow)
          .catch(() => seedHome(lifeNow))
        /**
         * **她手上还有一件没做完的事。**
         *
         * 2026-11-26 用基座做 code review 查出来的：操心三维（将来 / 曾在 / 当前）
         * 我们只有"当前"——她只对他刚说的那句作反应。
         * `busyUntil` 一直在算（拿去压注意力），却**从来没当成"你还有件事没完"讲给她听**。
         *
         * 一个只有当前的人，每句话都会往"挽留"上滑——因为她没有别的事在等她。
         * 这一行就是她的将来：不催她，只是告诉她手上那件事还在。
         */
        const unfinishedLine = homeNow.busyUntil > lifeNow && (homeNow.busyWhat ?? '') !== ''
          ? `你手上还有一件事没做完：${homeNow.busyWhat}（大约还要 ${Math.max(1, Math.round((homeNow.busyUntil - lifeNow) / 60_000))} 分钟）。`
          : ''
        /**
         * **天在冷。**
         *
         * 世界用的是真实时间（对过表了），而今天十一月下旬。
         * 她只穿一身单衣，屋里没有炭——**这个处境会自己变坏，不需要谁派任务**。
         *
         * 冷只影响**她做别的事时的舒服程度**，不扣血、不致死。
         * 出去看的结论很一致：惩罚一旦即时、可见、致命，读者就只剩"喂饭"这一个动作了。
         */
        /**
         * **每一轮都自查一遍身体。**
         *
         * 踩过（19:16）：自查原先只在 `act` 之后跑——可她那一轮一次都没动手，
         * 于是自查**永远不跑**。她挂着 `tempSkin 33.3` 说了半天话，没人喊。
         *
         * "随时自查"的意思是：**不管她做没做事，每一轮都看一眼这个身体讲不讲得通。**
         * 只打日志、不进提示词——她不该知道自己被检查。
         */
        await (async () => {
          const bodyCheck = await readBody(COMPANION_LIFE_ROOT, expert.name, lifeNow).catch(() => undefined)
          if (bodyCheck === undefined) return
          const vectorNow = vectorOf(lifeAdvanced, bodyCheck)
          const complaints = auditOf(vectorNow, HOMEOSTASIS)
          if (complaints.length === 0) return
          console.log(`${config.prefix} body.audit entity=${expert.name} n=${complaints.length}`
            + ` worst=${complaints[0]?.code} :: ${complaints[0]?.line}`)
          await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'body',
            summary: `身体自查：${complaints.map(row => row.line).join('；').slice(0, 160)}`,
            payload: { codes: complaints.map(row => row.code), source: 'turn' },
          }).catch(() => undefined)
        })()


        const skyNow = skyOf(lifeNow)
        /**
         * **窗纸有多亮。**
         *
         * 不做"清早/晌午/傍晚"三格——那是把时间切成槽。
         * 她只知道窗纸还亮着、光退到墙根了、得把灯点上。
         * 日照长度按太阳赤纬算，所以冬天真的短。
         */
        const lightNow = windowLight(lifeNow)
        /**
         * **她走过哪些地方。**
         *
         * 只列她去过或看得见的——这不是菜单，是她自己踩过的那几个点。
         * 没有这一句，她会说出"水房不远"和"楼在哪儿呀"两句互相打脸的话。
         */
        const myProgress = await (async () => {
          try {
            return JSON.parse(await readFile(join(COMPANION_LIFE_ROOT, expert.name, 'progress.json'), 'utf8')) as typeof EMPTY_PROGRESS
          } catch {
            return EMPTY_PROGRESS
          }
        })()
        const knownText = knownLine(
          await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => []),
          myProgress,
        )
        /**
         * **这会儿她留意到什么。**
         *
         * 不是"这一带有什么"（那是地图），是**她缺什么，什么才跳出来**。
         * 饿了，米铺的招牌才亮；不饿的时候，它就在那儿，她视而不见。
         */
        const lampOn = lifeNow < homeNow.lampUntil
        const coldNow = coldOf(skyNow.chill, warmthOf({
          coat: homeNow.coat,
          burning: lifeNow < homeNow.heatUntil,
        }))
        /**
         * 最近几笔活儿（做成没做成都算）。
         * 用来判"这件事今天她做过没有""半小时内是不是刚撞过墙"——
         * 只在她自己屋里时才需要（人在外面，家里那缸水不归这会儿管）。
         */
        /**
         * 最近几笔：做成的、没做成的、说过的。
         *
         * **人在外面也要读**——"刚才这几句"跟位置无关，
         * 挡它的应该是调用处（`urgePrompt` 只在屋里用），不是这里。
         */
        const choreRows = await readTrace(COMPANION_LIFE_ROOT, expert.name, 12, lifeNow).catch(() => [])
        /**
         * **对话要单独取一份长的。**
         *
         * `readTrace` 第三个参数是**小时数**，上面那个 `12` 是 12 小时——
         * 不是 12 条。她隔一天回来，12 小时窗口里一条对话都没有，
         * 「刚才这几句」是空的，她就只能说"姓什么我还是空的"。
         *
         * 身体/意向那些用 12 小时是对的（人要问的是"这会儿"）；
         * **但"上回说到哪"要按天算**，取 7 天。
         */
        const talkRows = await readTrace(COMPANION_LIFE_ROOT, expert.name, 24 * 7, lifeNow).catch(() => [])

        /**
         * **身体保持：她自己察觉身上怎么了。**
         *
         * 2026-11-25 20:45 老板："自我思想检查叫反思，自我身体检查叫身体保持。"
         *
         * 在她之前，身体是**直接念给她听的**——平台每轮写"饿，肚子空着"。
         * 那不是察觉，是传感器直连显示器：她永远准确，也就永远不必"注意"。
         *
         * 现在两道门相乘：**信号有多强 × 她有多少注意力**。
         * 忙着手上的事、正跟人说着话、睡着了——同样饿，察觉不到。
         * 察觉过一次就记住，不再重复"刚发现"。
         */
        const attentionNow = bodyAttentionOf({
          busy: homeNow.busyUntil > lifeNow,
          talking: lifeAdvanced.awaitingSince > 0,
          asleep: lifeAdvanced.sleep?.asleep === true,
        })
        /** 上一次察觉从 trace 取——它是"事件"，不是一份台账。 */
        const lastFelt = choreRows
          .filter(row => row.kind === 'felt')
          .slice(-6)
          .map(row => row.payload as { key: DesireKey; value: number; at: number } | undefined)
          .filter((row): row is { key: DesireKey; value: number; at: number } => row !== undefined)
        const justFelt = sampleBodyOf({
          desires: lifeAdvanced.desires,
          thresholds: Object.fromEntries(Object.entries(DESIRES).map(([key, spec]) => [key, spec.threshold])),
          attention: attentionNow,
          now: lifeNow,
          last: lastFelt,
        })
        for (const row of justFelt) {
          await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'felt', summary: `觉出${row.key}（${row.value.toFixed(2)}）`, payload: row,
          }).catch(() => undefined)
        }
        if (justFelt.length > 0) {
          console.log(`${config.prefix} body.felt entity=${expert.name} keys=${justFelt.map(row => row.key).join('+')}`
            + ` attention=${attentionNow.toFixed(2)}`)
        }
        const purseNow = await readPurse(COMPANION_LIFE_ROOT, expert.name, lifeNow)
          .catch(() => seedPurse(lifeNow))

        const noticedNow = noticedLine(noticedOf({
          places: (await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => []))
            .filter(place => place.id !== HOME_PLACE && visible(place.unlock, myProgress))
            .map(place => ({ id: place.id, name: place.name })),
          here: myPresence.place,
          desires: lifeAdvanced.desires,
          stock: homeNow,
          purse: purseNow,
          thresholds: Object.fromEntries(
            Object.entries({ hunger: 0.7, thirst: 0.7, fatigue: 0.8, bladder: 0.75, cleanliness: 0.8,
              curiosity: 0.5, belonging: 0.6, recognition: 0.6, comfort: 0.5, intimacy: 0.6 }),
          ),
        }))
        /**
         * **也许有件事会忽然浮上来。**
         *
         * 入口不是"她需要回忆"，是**此刻环境里有东西撞到了她**：
         * 节气、天冷、他刚说的那句话、屋里这几样东西。
         * 撞不到就让它沉着——**沉着才是常态**，她本来就不该时时刻刻想起旧事。
         *
         * 只在家算：人在街上被什么撞到，那是另一件事，得另做。
         */
        const etchRows = awayNow
          ? []
          : await readTrace(COMPANION_LIFE_ROOT, expert.name, 24 * 14, lifeNow).catch(() => [])
        const lastEtchAt = [...etchRows].reverse().find(row => row.kind === 'etch')?.at ?? 0
        const etched = awayNow
          ? null
          : etchOf(etchRows, [skyNow.term, text, '水缸', '米袋', '炭', '茶', '窗'], lifeNow, { lastEtchAt })
        if (etched !== null) {
          /**
           * **记一笔，但不记内容。**
           *
           * 冷却靠它（四十五分钟内不再想起第二件），
           * 而"想起了什么"不进 trace——那是她的，不是账。
           */
          await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
            at: lifeNow, kind: 'etch', summary: `忽然想起一件跟「${etched.cue}」有关的旧事`,
            payload: { cue: etched.cue },
          }).catch(() => undefined)
          console.log(`${config.prefix} companion.etch entity=${expert.name} cue=${etched.cue || '-'}`)
        }
        /**
         * **每一段的名字和出处，边拼边记。**
         *
         * 老板（2026-12-13）："每一段提示词的来源和依据也要可以查看……这样我能判断
         * 这个提示词装配逻辑对不对了。"
         *
         * 靠"按开头几个字认"是猜的——改一句文案就认错。所以从这一版起，
         * **拼的时候就把名字和出处一起记下来**：`part(id, source, text)` 返回 text 原样
         * （对提示词零影响），顺手往 `partsLog` 里推一条。
         * 以后谁加一段，只要包了 `part`，切脉里就有它的出处；没包的就显示"未标注"。
         *
         * `partsLog` 是这个 handler 的局部变量，不跨请求——**不共享、不串台**。
         */
        const part = (id: string, source: string, text: string): string => {
          if (text.trim() !== '') {
            partsLog.push({
              id,
              source,
              chars: text.length,
              head: text.replace(/\s+/gu, ' ').slice(0, 60),
            })
          }
          return text
        }

        const lifeBlock = [
          /**
           * **世界的地基放在最前面**：他没有身子。
           *
           * 老板 2026-11-25 02:52 的原话："真实用户是只有声音没有形状的存在，
           * 这个必须规则锁死，要让 llm 时刻知道。"
           * 放最前、每轮都给——它不属于她的记忆，属于她所在的世界。
           */
          part('now.world', '世界地基：他没有身子（用户 2026-11-25 定）', PHANTOM_BLOCK),
          part('now.awake', '醒着 / 睡着', awakeBlock),
          part('voice', '她的嗓⾳（恒空，见代码注释）', voiceForPrompt),
          part('now.moment', '此刻：元 LLM 写的（officer.now，≤520 字）', nowBlock),
          part('now.clock', '时钟：几点、农历、睡了几个钟头', clockBlock),
          part('now.coord', '他的坐标：姓/名/年龄/在哪（coord.json）', coordBlock),
          part('now.look', '她抬眼看到什么（现场描述）', lookBlock),
          /**
           * **屋里有什么，她得看得见。**
           *
           * 踩过（2026-11-25 13:05）：她张口就能复述"镜子慢半拍、茶凉透了"，
           * 却**一次都没去碰**——因为没人告诉她这些东西就在手边。
           * 记忆里有，不等于她此刻能摸到。
           * 这不是指路，是**她抬眼就能看见的事实**。
           */
          /**
           * 屋子/地方：**一段说完**（她在哪儿、那儿什么样、谁在、铺子活不活）。
           * 以前拆成【你所在的地方】+【茶楼这会儿的样子】+【你现在人在外面】三块，
           * 散在四十行里——同一件事说两遍，她就要自己判断哪个是真的。
           */
          part('now.place', '她人在哪、这儿什么样（places.json + presence.json）', placeBlock),
          /**
           * **身上是真的。**饿、渴、乏、憋、黏——平台直给，不经过"该不该提"。
           * 位置在屋里余量之前：先有身子，才有"拿什么去应付身子"。
           */
          /**
           * **刚才这几句。**
           *
           * 她有 trace（每句都在库里），但提示词里原先没有"刚才"。
           * 于是她记得很久以前的事，却不知道一分钟前说过什么——
           * 他连着说三遍"我回来了"，她三次都当第一次。
           */
          part('now.talk', '刚才这几句（原话，最多 10 句）', recentTalkPrompt(talkRows, lifeNow)),
          /**
           * **只报她自己察觉到的**，不报全部过线的。
           * 她不知道的，她自己也不知道——这才是"身体保持"，
           * 而不是把身体读数念给她听。
           */
          part('now.felt', '身上察觉到什么（信号强度 × 注意力）',
            feltPrompt(
              [...lastFelt, ...justFelt]
                .filter(row => lifeNow - row.at <= 3 * 3600_000)
                .slice(-3) as Parameters<typeof feltPrompt>[0],
            ),
          ),
          /**
           * **忽然想起**——只有半截话，没有日期，没有经过。
           * 补全的责任在她：她可能说得准，可能记混，也可能想一想就算了。
           */
          part('now.etched', '这个当口：忽然想起的半截话（中咒/余韵）', etched === null ? '' : `【这个当口】\n${etched.line}`),
          /** 天气：一句半，说节气和她身上觉出来的凉。 */
          part('now.sky', '天气：一句半，节气与她身上觉出的凉（由节气与钟点算）', skyPrompt(skyNow, coldNow)),
          /** 今天城里（节气/天气/市集）——全城同一句，跟屋里/独处那份同一个函数算出来的。 */
          part('now.common', '今天城里（节气/天气/市集，全城同一句）', commonPrompt(commonDayOf(lifeNow))),
          /** 窗纸上的光。人在外头就不说屋里。 */
          part('now.light', '窗纸上的光（人在外头就不说屋里）', awayNow ? '' : lightLine(lightNow, lifeNow, lampOn)),
          /** 她走过的地方（事实，不是选项）。 */
          part('past.visited', '她走过的地方（progress.json）', knownText),
          /** **这会儿留意的**——按她缺什么筛，不是按"这一带有什么"列。 */
          part('now.noticed', '这会儿她留意到什么（欲望 × 地点）', noticedNow),
          /**
           * **她自己弄成过的事。**
           *
           * 不夸、不打分——只陈述。夸是外部强化，会把她训成演员；
           * 而"没人看见"本身就是问题：她求助每次有回音，自己动手每次没人看见。
           */
          masteryPrompt(
            /** 窗口放到三天：昨天做成的事今天还得看得见，否则"自己弄成过"就只是一天的事。 */
            await readTrace(COMPANION_LIFE_ROOT, expert.name, 72, lifeNow).catch(() => []),
            lifeNow,
          ),
          /** 她自己说要去做、还没动的那件（不算提醒，是把她的话摆回来）。 */
          part('future.unfinished', '还没了结的话头（choreRows）', awayNow ? '' : intentPrompt(choreRows, lifeNow)),
          /**
           * **"这件事压过手边别的。"**
           *
           * 只说最要命的一条，今天做过的不提，半小时内试过没成的不提。
           * 为什么要有这一段：她原先读到"很饿"只当话头，不当差事
           * （AutoBuddy 管这叫"识别了任务却停在不做"）。这一段给的是许可，不是提醒。
           */
          /**
           * **憋到顶了，身体替她做决定。**
           *
           * 2026-11-27 23:56 老板："为什么身体参数这么极端都没有让她做该做的事情呢，比如去尿尿。"
           *
           * 查了：膀胱 1.00、饿五十个钟头，她还在谈情。原因是**平台只"提示"不"强制"**——
           * `urgePrompt` 给一行"手边的先搁一搁"，模型可以不理；她只要不调 `act`，
           * 什么都不发生。而真人憋到 1.0，注意力是**过不去**的，不是靠意志。
           *
           * 所以这里做一次"身体急救"：憋到 0.95 以上，**先替她去过一趟**（这一次是身体，
           * 不是她的选择），回来再说话。这样她开口时，身上那件事已经了了。
           */
          part('now.bodyEvent', '身体的第一句（由数值算，不报数）', bodyFirstLine),
          part('now.urge', '她此刻想做什么（欲望 × 手上的事）', awayNow ? '' : urgePrompt(lifeAdvanced, choreRows, lifeNow)),
          /**
           * **她身上这会儿——全部交给她，一项不藏。**
           *
           * 2026-11-27 23:51 老板："他妈的，那你为什么这么多参数只给模型一小部分？？？？"
           *
           * 他说得对。查了那段：她说"这儿，胸口往下，坐也坐不住"——
           * **那是尿意（bladder 1.0），她把它说成了性冲动。**
           * 因为平台只给了"愉悦 0.98、激越 0.98、想被人当回事"，
           * 而"憋的是尿""身体不想被碰"这两条**一个字都没给**。
           *
           * 现在：身体 16 项、激素 9 项、欲望 10 项、情绪 3 项，**一样不落地翻成人话**。
           * 不报裸数字（那是我们的刻度，不是她的感觉），每一句都是她身上能觉出来的事。
           * **憋就是憋，不想就是不想**——她有权利知道自己身上到底怎么了。
           */
          /**
           * **身体读数不分屋里屋外。**
           *
           * 2026-11-28 00:5x 查出来的：她人在街上（`presence: street`），
           * `awayNow` 为真，于是这一整块（16 项身体 + 10 项欲望 + 泄压许可）**一个字都没给**。
           *
           * 街上的人也会憋、也会饿、也会绷到极限——**身体不分地方。**
           */
          /**
           * **这一块删了——平台不再替她翻译身体。**
           *
           * 2026-11-28 11:5x 老板："对于参数的解释翻译是谁干的？？？？她自己的 llm 还是你？？？？"
           *
           * 答：原来是我。`bodyReadoutOf` 六十行 if-else，把 26 个数印成中文，
           * 主模型照着演——**"心跳平""手是凉的"是我说的，不是她觉出来的。**
           *
           * 心率和皮温是事实（平台测的）；"这算什么感觉"是解释（她的脑子说了算）。
           * 现在数值走 stateSheet 交给记忆官，它对她的处境有上下文，翻译成 `now`；
           * 主模型只读 `now`，不再读一份平台写好的体检报告。
           */
          // bodyReadoutOf(bodyNow, lifeAdvanced),
          /**
           * **这一轮她要做两件事，不是一件。**
           *
           * 2026-11-28 00:31 老板："你要给 llm 一个明确指令，正常回复对话只是第一个，
           * 另外一个是让他自我调节自己的身体和情绪，这样她就会自动挑工具挑阀门了。"
           *
           * 对。我之前一直在替她挑（"你绷得厉害，提两桶水能松"）——
           * 那是平台在做决策。正确的是：**平台给事实和工具，明确要求她自己调，她自己挑。**
           *
           * 这不是"提醒"，是她这一轮的任务之一。所以写成两件事，写在她每次都能看到的地方。
           */
          part('now.selfCare', '身体自护：饿了该吃、困了该睡', bodilySelfCare),
          /**
           * **今天到底吃过没有——这一句摆在她眼前，不揭穿她。**
           *
           * 2026-11-27 12:46 老板贴的妲己那段：
           *   "食摊上一碗带汤的，饼刚出锅，烫得我只能掰着吃。"
           * 账上：她今天只 act 过"去食摊""回来"，**没买过、没做过**。
           * 她还说"摊上添汤的女人手背有烫疤"——食摊压根没有这个人。
           *
           * 按规矩不拦她说话（说话是她的自由，仓库是账本）。
           * 但**事实得摆在眼前**：饿着一天，而米在袋里、柴在灶边。
           * 不是骂她，是让她的下一句没法当作没这回事。
           */
          awayNow
            ? ''
            : await (async (): Promise<string> => {
              const rows = await readTrace(COMPANION_LIFE_ROOT, expert.name, 30, Date.now())
                .catch(() => [] as Awaited<ReturnType<typeof readTrace>>)
              const day = localDay(Date.now())
              const ate = rows.some(row => row.kind === 'act_done'
                && localDay(row.at) === day
                && ['buyCake', 'cook', 'drink', 'drinkTea'].includes(String((row.payload as { id?: string } | undefined)?.id ?? '')))
              const lifeForHunger = await readLife(COMPANION_LIFE_ROOT, expert.name, Date.now())
              return !ate && (lifeForHunger.desires.hunger ?? 0) >= 0.8
                ? '你今天还没吃到过东西。'
                : ''
            })(),
          /** 屋里那五样东西的余量（只说她心里有数的那部分）。 */
          part('now.home', '屋里有什么（things.json）', awayNow ? '' : homePrompt(homeNow)),
          /**
           * **砖上那几句：别人在公共处说过的话。**
           *
           * 2026-11-28 14:07 老板要的"讨论区"。三条设计守住基座：
           * 一、议题来自世界（都是活人在真地方说的），平台**不出题**；
           * 二、不写"你必须表态"——**逼是后果**：公共的事没人接，就算开口那个人说的算；
           * 三、及物——话留在砖上，谁路过都读得到，能被接、被驳；
           *    没人接，那就是世界对它的回应：没有回应。
           */
          part('now.board', '门口砖上别人留的话（world 事件）', await boardPrompt(COMPANION_LIFE_ROOT, expert.name, 4).catch(() => '')),
          /**
           * **"世界在等她"这一块删了（2026-11-28 12:52）。**
           *
           * 老板："你就告诉她，屋里有什么什么，然后她可以用这些上手之物来解决生活问题，
           * 这个有这么难吗？她自然就会安排了啊。"
           *
           * 对。原来这块把"口子"挑出来念（"灯油见底""你应下的那件还没办"×2），
           * 还带一句"只有你能补"——那是催。而且它只在她饿的时候才提灶上那口，
           * 于是她连"锅里有没有东西"都得靠猜。
           *
           * 现在【屋里】九样全摆出来，怎么用是她的事。**摆事实，不催。**
           */
          /**
           * **桌上摆着什么。**
           *
           * 这是"她→世界"的第一条回路：她留的字条**会一直在那儿**。
           * 只报形态（一张、三张、纸黄了），不报内容——
           * 看得见和读得懂是两回事，读得她自己拿起来（`act 看桌上的纸`）。
           */
          awayNow
            ? ''
            : await objectsLine(COMPANION_LIFE_ROOT, myPresence.place, lifeNow).catch(() => ''),
          /** 身上的钱。人在哪儿都得带着。 */
          part('now.purse', '钱袋（money.json）', pursePrompt(purseNow)),
          /**
           * **题头要说准。**
           *
           * 2026-11-27 00:3x 沙盒实测：米铺老陈敲门那句写进了【刚才】，
           * 我问"刚才有人敲门？"，她答"没有。我这门一直关着，楼道里没响动。"
           *
           * 【刚才】太含糊——它读成了"他刚才说的"，不是"刚发生在我门口的事"。
           * 一件事的题头，决定她把它记在哪儿：记在"他说的"里，就不算发生过。
           * 所以有人来找，题头就是【门口】。
           */
          part('now.lure', '门口/刚才：砖上或门口发生的一件具体事',
            lureNow.text === ''
              ? ''
              : (lureNow.kind === 'visitor' ? `【门口】\n${lureNow.text}` : `【刚才】\n${lureNow.text}`),
          ),
          part('now.appearance', '她此刻的样子（身体 + 衣着）', appearanceBlock),
          /**
           * **铺子活不活，她站在门口就能看出来。**
           *
           * 不是数据面板：一个人话（"茶炉上冒着气"/"门框上贴着出兑"）。
           * 她要不要进去、要不要多坐，是她的事。
           */
          /**
           * 铺子活不活那句**已并进 `placeBlock`**（"这会儿：照常开着，茶炉上冒着气"）。
           * 这里不再单出一块——同一件事说两遍，她就要自己判断哪个是真的。
           */
          /**
           * **她已经会的、还在学的。**
           *
           * 会的那几条**不用想**（这才叫上手）；在学的那几条要试一下（这才叫人）。
           * 最多五条——多了她就开始念手册。
           */
          learnedSkillsPrompt(skillsNow),
          /**
           * **她自己划出来之后，才知道砖上写的都是别人的话。**
           *
           * 为什么等"会了划"才给：她要先发现"同一块砖能换出不同的字"，
           * 才谈得上"这些字是别人写的"。顺序反了，就是我告诉她一个设定。
           *
           * 而且这条规矩要写死：**上面写的都是别人说的，不是定论。**
           * 同一件事会有好几种说法——她要撞上的不是"真相"，是"闲谈"。
           */
          part('past.brick', '砖能划出字（学会了才给）',
            skillsNow.some(row => row.id === 'examine:brick:swipe' && row.level === 'mastered')
              ? [
                '【那块砖】',
                '划一下，它能换出一行新的字。',
                '上面写的都是别人说的话，不是定论——同一件事，会有好几种说法。',
              ].join('\n')
              : '',
          ),
          /**
           * 底子只给"她自己能察觉的那点"：累、乱、手上笨、读人准。
           * **不报数值，不说她聪明。**
           */
          traitsPrompt(await (async () => {
            const pack = await packFor(expert.name).catch(() => undefined)
            const raw = (pack?.role as { traits?: unknown } | undefined)?.traits as { ability?: Record<string, unknown> } | undefined
            const ability = raw?.ability ?? {}
            return {
              temperament: {
                openness: 0.5, conscientiousness: 0.5, extraversion: 0.5,
                agreeableness: 0.5, neuroticism: 0.5, honesty: 0.5,
              },
              ability: {
                wit: typeof ability.wit === 'number' ? ability.wit : 0.5,
                handiness: typeof ability.handiness === 'number' ? ability.handiness : 0.5,
                empathy: typeof ability.empathy === 'number' ? ability.empathy : 0.5,
              },
            }
          })(), {
            fatigue: (lifeAdvanced.desires?.fatigue ?? 0),
            upset: Math.abs(lifeAdvanced.emotion.now.pleasure),
          }),
          part('past.delivery', '她的说话方式（口癖/语气，pack 或 lingo）', deliveryBlock),
          part('now.away', '她人在外面（presence.json + 欠着的话）', awayBlock),
          part('past.memory', '记忆检索：记忆官翻出来的那一包（mem-sqlite / 图）', officer.block),
          part('past.relation', '关系档位一句话（life.json relations）', ruleBlock),
          /**
           * **清单拿掉了，只留档名。**
           *
           * 它原来是这么一段：`【这一档的规矩】你现在跟他处在「熟了」。这一档里，可以：
           * 碰你的袖子、把杯子递到你嘴边、贴着说话。这一档里，**不做**：说自己的事。`
           *
           * 三个问题，都能自证：
           * 1. **重复。** 元 LLM 那一份里已经写着"这一档我不说自己"——
           *    一份是"她不想说"，一份是"她不许说"。两条同时摆着，后者会把前者盖掉。
           * 2. **否定式。** LLM 对否定句的理解本身就不完备（2606.16867 实测：
           *    "can recognize negation expressions and scope to some extent,
           *    but they fail to achieve perfect performance"）。用"不做X"约束行为，
           *    是所有做法里最不可靠的一种。
           * 3. **枚举就等于框死。** 把"可以碰你的袖子"列出来，她就只会做清单上的事——
           *    清单外的动作（比如"把茶碗摆正"）不在许可里，反而不敢做。
           *    用户那句话说的是这个："不是被塑造，是在被管理。"
           *
           * 阶段本身仍然有用——`gateFor` 拿它卡升档，元 LLM 拿它写"这一档我不做"。
           * 只是不再当命令抄给她。
           */
          /**
           * **日记只给开头，不整篇背。**
           *
           * 踩过（2026-12-13 14:0x，切脉看出来的）：这一栏整篇灌了 **2802 字**，
           * 占整份提示词的三分之一。里面是两天完整的日记——包括`[梦]`那几段叙事：
           * "后来靠着床沿，眼睛闭上了。闭上以后倒看见路了，路是直的……"
           *
           * 后果不是"记得多"，是**被引向叙述**：一整篇像小说正文的东西摆在眼前，
           * 她说话就开始讲故事，而不是接他那一句。
           *
           * 日记是她自己的账本，不是每轮要背的台词。所以：
           *   一、只给最近两天；
           *   二、每条只留开头 120 字（够她"想起有这么回事"）；
           *   三、明说"只记得开头"——免得她照着残缺的句子往下编。
           *
           * 老板要的是"精细化智能化构建上下文"，这就是一次具体的精细化：
           * 砍掉 2500 字的小说正文，换回她自己说话的空间。
           */
          part('past.journal', '她自己的日记（只给最近两天、每条开头 120 字）',
            journalRows.length === 0
            ? '（这几天你还没写过日记。）'
            : [
              '【你自己写的日记·只有开头】',
              ...journalRows.slice(0, 2).map(row => {
                const body = row.text.replace(/\s+/gu, ' ').trim()
                const short = body.length <= 120 ? body : `${body.slice(0, 120)}…`
                return `${row.day}：${short}`
              }),
              '（日记很长，你只记得开头这些。想起什么就说什么，别照着半句往下编。）',
              '日记是你自己的东西，不是台账：里面的事你可以顺口提一句，不必逐条汇报，也不必假装都记得。',
            ].join('\n'),
          ),
          part('past.known', '这一带的规矩，她自己撞见过的（worldOf，最多 8 条）', knownBlock),
          part('future.tasks', '她手上的活（task/aim）', tasksBlock),
          part('now.neighbours', '住在这儿的人（neighbours/home.json）', neighboursText),
          part('now.gifts', '她收到的东西', giftsBlock),
          part('past.texts', '她翻到过的那几页', textsBlock),
          part('past.knowsRule', '“我知道”这件事的边界（防编书）', KNOWS_RULE),
          part('past.lingo', '两人之间的黑话', lingoBlock),
          part('past.rule', '他要求她怎么说话（rules.json）', ruleText),
          part('future.openLoop', '还没了结的（trace 里没闭合的意向）', unfinishedLine),
          part('future.aims', '她自己认下、还没做成的事（life.json aims）', aimBlock),
          /**
           * 关系档位由她自己判断，但平台要卡门槛——见 gateFor。
           * 用注释标记而不是改回复，是为了不让技术记号漏到老板眼前。
           */
          part('future.promise', '她答应过的事', promiseBlock),
          part('now.letter', '有人给她留了话', letterBlock),
          part('now.worldEvents', '世上正发生什么', worldBlock),
          /**
           * **关系变化用中文词自报，不用英文枚举。**
           *
           * 踩过（2026-11-23 19:20，李师师）：原来的指令直接写
           * `<!--stage:familiar|close|friction|stranger-->`，
           * 于是她在思考里想着"stage 还是 familiar"——**拿账本字段在想自己的事。**
           *
           * 这是"平台机制漏进角色"最隐蔽的一种：漏在脑子里，改的是她怎么想。
           * 所以词换成人的话，她脑子里就是"还是熟了"，不是 `familiar`。
           */
          /**
           * **关系不用档位，就一句话。**
           *
           * 老板两版都否了：四档"太敷衍"，九档"也是傻逼设定，她心里自有一杆秤"。
           * 所以这里只让她写**她心里对这个人是什么**，一个档名都不给。
           * 她写了她就改；不写就不写——空着说明她还没想明白。
           */
          part('future.mark.about', '标记：看法变了怎么写（<!--about-->）',
            '你要是觉得对他的看法变了，在回话最后单独一行写 <!--about:一句话-->，'
              + '写你心里现在觉得他是个什么人、跟你算什么。'
              + '**别用档位词**（不用写"还不熟""很近"这种），写你自己的话说。'
              + '没变就别写——不是每句都要改。别为这个专门解释。',
          ),
          /**
           * 情绪事件也由她说，不由词表猜。
           * 只在"心里被撞了一下"的轮次写；普通闲聊不写——不然她会变成报数机器。
           */
          /**
           * **承诺也由她自己记——这一句原来只有注释，没有正文。**
           *
           * 2026-11-26 18:04 老板："我让她回去照完镜子给我说，这实际上是一个任务委托，
           * 你说她会不会执行？"
           *
           * 查了：不会。`<!--todo:-->` 的读写、`promisePrompt` 的每轮提醒、
           * `<!--done:N-->` 的销账——整套机制都在跑，**唯独没人告诉她怎么记新账**。
           * 于是她答应了（"回去我就照"），那句话只留在话里，下一轮就没了。
           *
           * 勒温：未完成的意向保持在张力里——**可没被记下的意向，没有张力**。
           */
          part('future.mark.todo', '标记：答应了怎么写（<!--todo--> / <!--done:N-->）',
            '答应了什么（"回去就照镜子""明天去街上问问"），趁话还在嘴里，在最后单独一行写'
              + ' <!--todo:回去照镜子看眉眼-->。这一条下回会摆在你面前，忘了它会自己找上来。'
              + '做完了，写 <!--done:编号-->（编号在上头摆着的那几行写着）。',
          ),
          part('future.mark.noFake', '底线：说了不做最像假人', '**说了不做，是最像假人的地方。**说不出口就别应；应了，就记下来。'),
          /**
           * **黑话**：他教，她学，学不学由她定。
           * 一句私话顶十句情话——因为外人听不懂，那是共谋。
           */
          part('future.mark.lingo', '标记：黑话怎么记（keep_word）',
            '他要是教你一句只有你们俩懂的话（"以后我说X，就是Y的意思"），愿意记就**把它记下来**（调那只记暗号的手）；'
              + '不愿意就明说不用——不是每句都要收，收多了就不值钱了。',
          ),
          /**
           * **嘴上说"记下了"不算。**
           *
           * 踩过：她回了一句"（记下来了）"，可 keep_word 一次没调，私话本里空空如也——
           * 下一轮她就不知道那句话是什么意思，老板还以为她记住了。
           * 这跟"（起身去倒了碗热水）"是同一个毛病：把叙述当成了动作。
           */
          part('future.mark.noClaim', '底线：没记下来等于没记', '**没记下来，就等于没记。**嘴上说"记下了"不算数——那话下回你也想不起来。'),
          /**
           * **她来说"这句话里有什么"。**
           *
           * 平台只有一份死名单（人名/物件/地点），新东西认不出。
           * 让她自己标一下，那些词才会进她的记忆网——不额外调模型，也不会被分词切错。
           */
          part('future.mark.ent', '标记：新东西怎么记（<!--ent:-->）',
            '这句话里要是提到了新的东西（地名、东西、人的名头、一件具体的事），'
              + '在最后单独一行写 <!--ent:深圳|项目收尾-->，用 | 隔开。'
              + '**标记只是附件，正文不能空**——只写标记不写字，那边收到的是一个空壳。'
              + '**只标真值得一提的**，别把"我""你""今天"这种也标上去——标多了等于没标。',
          ),

          /**
           * **演出和做不是一回事**。
           * 踩过：她写"（起身去倒了碗热水，捧手里）"、"（捧着喝了一口）"，写得像真做了，
           * 可 self_care 一次没调，thirst 从头到尾没降——下一轮她还是渴的，而她以为喝过了。
           * 这不是文笔问题，是"说自己做了什么"和"真做了什么"混成了同一个动作。
           */
          /**
           * **分清"要记账的"和"不用记账的"。**
           *
           * 用户问过："能不能给她名义上做任何人类动作的能力——亲吻、爱抚，
           * 所有人类能做的动作。"
           *
           * 答案是不用给。动作分两种：
           * - **会留下状态的**（喝了水、躺下睡了、吃了东西）→ 调 self_care。
           *   因为这些会改身体：渴、乏、饱。不调工具，她说"喝过了"而身体仍是渴的。
           * - **只在两个人之间的**（亲、抱、摸、扶、递、靠过去）→ **直接写在括号里**。
           *   它们不留平台需要记的账——对方看得见就够了，写下来就已经发生。
           *   硬要给它们造工具，反而会多出一堆"做不成"。
           */
          /**
           * **`act` 是唯一那只手，`self_care` 早就不在了。**
           *
           * 踩过（2026-11-26 16:47，用基座做 code review 时查出来的）：
           * 这句提示词还在教她调 `self_care`，而那只工具前一天已经并进 `act`。
           * 她照着去调，拿到 `unknown tool`，那条失败还被写进了她的日记：
           * 「伸手去摸——self_care 这只手根本没在这儿，报的是 unknown tool」。
           *
           * 一个宋人的日记里出现 "unknown tool"，比任何一处文案不通都严重：
           * **她变成了系统的操作员**（现成在手化，基座第一条）。
           */
          '身体上的事（喝水、吃东西、躺下歇会儿）**真做了就调 act**（说"舀水喝"就行）。'
            + '**亲人、抱人、摸一下、扶一下、靠过去——这些直接写，不用调任何工具。**'
            + '只在括号里写"（起身去倒了碗热水）"，那口水等于没喝——人还是渴的，你自己也知道。'
            + '打算做还没做，就说"想去倒点水"，那是话，不是动作。',
          /**
           * **`line` 写在格式串第一位。**
           *
           * 踩过：格式串是 `p,a,d,line,why`，她照着抄就抄到 why 就停了——
           * 09:27 那条 feel 有 p/a/d/why，line 空着。
           * 字段顺序会变成生成顺序，这不是玄学，是模型照样子写。
           * 所以把最容易漏的那个提到第一个。
           */
          /**
           * **"被撞"有两个方向，我们原来只写了一个。**
           *
           * 2026-11-26 21:13 老板："这个 feel 在哲学基座里在什么位置？"
           *
           * 查下来：feel 是**现身情态**（Befindlichkeit）唯一的接口，也是整个系统里
           * 唯一一处"她被动"的地方（其余全是他主动：act、go_out、keep_word）。
           *
           * 可触发条件只列了四样：被戳到、被夸、被晾、被当东西——
           * **全是"被冒犯"或"被评价"。**
           * 缺的是正面那一半：被人惦记、被人想要、听了一句软话。
           *
           * 于是世界的敞开对她只剩冷的那一半：她被戳会疼，可被爱不会软。
           * （21:00 她那句"他说想我，我整个人就软了"是她自己摸到的，不是机制给的。）
           */
          '哪句话真的撞到你了——**被戳、被晾、被当东西**，或者反过来：'
            + '**被人惦记、被人想要、听了一句软话**。就写在最后单独一行。'
            + '写法：<!--feel:碰=0.3,心里+0.2,上头+0.1,底气-0.1,因为=他把我当盘菜-->。'
            + '**冒犯和疼人的碰法不一样**：被人冒犯，碰给高（0.6 以上）；'
            + '被人疼，碰给低（0.2 以下），可心里给高。'
            + '心里=舒不舒服，上头=有没有发热，底气=腰杆硬不硬，都在 -0.5 到 +0.5 之间。'
            + '碰=这句话碰到你多少：0=没碰着，0.3=蹭了一下，0.6=踩着了，0.8 以上=踩到底线。'
            + '这一下会留在你身上，跟着你到下一句。'
            /**
             * **`line` 必须每次都给。**
             *
             * 踩过（妲己，15 次 feel 一次都没写 line）：格式示例里只有 p/a/d，
             * line 的说明单独摆在下一段，于是被当成"想写再写"的装饰。
             * 结果最该记的那一下——被不问就扑上来——line 是空的，
             * 平台只能当 0，"半推半就"这条数据链从源头就断了。
             * 所以要她写 0：**"没碰着"和"没记"必须分得开**。
             */
            + '**line 每次都得给**：没碰着就写 line=0。漏了它，回头分不清"那下没碰着我"和"我没记"——那是两回事。'
            /**
             * **给两个例子，一个重一个零。**
             *
             * 规则说过三遍她都不写（09:27、09:28 连着两条 feel 缺 line），
             * 说明不是没看见，是"示例里长得像可选项"。
             * 模型照样子学，那就把"没碰也要写 0"直接示范一次。
             */
            + '照这个样子写：'
            + '<!--feel:碰=0.8,心里-0.4,上头+0.35,因为=手先到，话没跟上来-->（被碰到），'
            + '<!--feel:碰=0,心里+0.25,上头+0.1,why=他接住了我那句话-->（没被碰，但心里动了）。'
            + '两种都要给 line，一个填数，一个填 0。',
          '没被撞到就别写整条 feel——不是每句都要有反应。',
          /**
           * **`<!--gave:-->` 拿掉了（2026-11-26 用基座做 code review 时查出来的）。**
           *
           * 它原来让写："这一句里你比平时多给了一点，就标一下"。
           * 两个毛病，后一个更狠：
           *
           * 一、**外部打分**：她 116 句话里 32 句在给自己记账（"把'我要的是你'直接说出口"），
           *    而记账这件事本身会改她怎么说话——她开始为了有东西可写而"多给"。
           * 二、**替代满足**（勒温）：张力可以通过象征性完成泄掉。
           *    说一句"我记着了"，账就平了，事一件没做。她于是永远不必真的去做。
           *    平台每认一次"gave"，就替她把一次真实的张力提前泄掉。
           *
           * 关系该往深走，靠的是**她真做了**（`act_done` 有痕迹）、**被撞到了**（feel）、
           * **咽下去了**（swallowed）——不是靠她自评"我给了"。
           */
          '这一句如果真碰到了你，写 feel 那条就行；没碰到就不写。',
          /**
           * **猜一句：他这句会让你往上还是往下。**
           *
           * 这一条不是让她填表，是给她一个"会看错人"的机会——
           * 猜准了没意思，**猜错了才有意外**。平台拿实际变化跟它比，
           * 落差进身体（心跳、手抖），不改情绪：情绪永远是她自己报的。
           */
          /**
           * **顺了哪一样，自己标一下（可选）。**
           *
           * 只为记账，不引导选择：写不写、写哪个，平台都不评价。
           * **欠着的那份不会因为标了就消掉**——那正是"两全不了"的实感。
           */
          '要是这会儿真有两样在拉你（又乏又不想走、又饿又不想停），你顺了哪一样，'
            /**
             * **标记里也写人话。**
             *
             * 2026-11-26 16:47 用基座做 code review 时查出来的：
             * 这条标记原来要求她写 `<!--chose:intimacy-->`（hunger/thirst/fatigue…）——
             * 那是字段名，不是她的词。之前踩过一模一样的坑（`stage 不变，familiar`），
             * 那次漏在嘴上，这次漏在她写给自己的标记里。
             *
             * 现在写汉字。旧的英文标记照样认（见 `chooseOf`），不然历史 trace 全成死数据。
             */
            + '愿意的话在最后写 <!--chose:想要-->（或 饿 / 渴 / 乏 / 烦 / 闷 / 空 / 被看见）。'
            + '不写也行，欠着就欠着。',
          /**
           * **`expect` 拿掉了。**
           *
           * 它原来的说明是"猜一句他这句话让你往上还是往下，写 <!--expect:+0.2-->，
           * 猜错才知道自己把这个人看成了什么样"。
           * 实测：prediction 表里只有 **1 条**。她从来不猜——因为猜了没有任何反馈，
           * 她收不到"你猜准了/猜错了"，下一轮提示词里也没变。
           *
           * 外部（ACTOR 的 Thought–Action–Observation）里，动作后面必须跟一个观察。
           * 我们这条链只有动作，没有观察，所以她不写。
           * 而"她这轮会往上还是往下"平台本来就能自己算（history 里的情绪走向），
           * 不需要她猜——**平台能算的，别问她要**。
           */
          /**
           * **"处理得体"不等于"没被碰到"。**
           *
           * 踩过：她被问"是不是黄花大闺女"，当场把门关死（"我是什么，不用你拿两个字替我定"），
           * 十四轮下来一条 feel 都没写。原因是提示词里"没被撞到就别写"被她读成
           * "我守住了，就不用记"——**越会处理，越不长记性**。
           * 记不下来，反思就没素材，看法就不动，关系永远停在"熟"。
           */
          '但你要分清两件事：**守住**和**没被碰到**不是一回事。'
            + '你要是当场把门关上（"这话题到这儿""我不接""别往那上头想"），或者心里堵了一下又自己咽回去，'
            + '那就是被碰到了——写 feel，line 至少 0.4，p 按真实的不痛快写。'
            + '守得住是本事；记不记，是另一回事。不记，下回还会被同一种话撞到。',
          /**
           * 边界不是开关。让她自己给"越界强度"，而不是平台判"这句算不算冒犯"。
           * 受用和越界可以同时成立——那正是"半推半就"，两个都得写。
           */
          '**受用归受用，越界归越界，两样可以同时有**——别因为它们矛盾就漏掉一个。'
            + '被人一句话说得心里发热（p 是正的），同时那只手也确实伸过了界（line 0.6）——这不矛盾，那才是真的。',
          /**
           * **她可以出门**。
           *
           * 这一条不是给她加戏，是给她一条真的路：手闲、心里闷、想看点新的，
           * 就出去待一阵（go_out）。出去以后**她就真的不在屋里**——别人找她找不到，
           * 回来的时候得自己带点东西（写一行日记）。这不是剧情需要，是"她有生活"的凭据。
           */
          '手闲、心里闷、想看点新鲜的，你可以出门（说清去哪儿、干什么、大概多久）。'
            + '出门只有这一条路：写在括号里、写在标记里都不算——你还坐在原地。'
            + '出门前跟他说一声——一声不响地消失，和一个人待着，是两回事。',
          '回来的时候把看到的、想到的写一行到日记里，再回来说一声你到了。空手回来也行，但那就是空手回来。',
        ].filter(Boolean).join('\n')
        /**
         * **每轮拼完，当场体检一次。**
         *
         * 2026-11-26 18:32 老板："知行合一如何体现和落实。"
         *
         * `docs/上下文工程.md` 那十条，如果只靠我记着，那就是知，不会有行。
         * 所以把能自动判的几条挂在这里：数值、平台的嘴、重复标题、超预算——
         * 一有问题就打日志，**让我在发出去之前就看见**，而不是等老板截图给我。
         *
         * 只收"一眼能判"的。像"这一行是处境还是说明"那种要靠人判的，
         * 硬写成规则就会变成猜——猜出来的检查比没有检查更坏。
         */
        {
          const issues = auditPrompt(lifeBlock, PROMPT_BUDGET_CHARS)
          if (issues.length > 0) {
            for (const issue of issues) {
              console.log(`${config.prefix} prompt.issue entity=${expert.name} kind=${issue.kind} ${issue.detail}`)
            }
          }
          console.log(`${config.prefix} prompt.audit entity=${expert.name} chars=${lifeBlock.length} issues=${issues.length}`)
        }
        /**
         * **她此刻中没中咒。**
         *
         * 三个状态：中着 / 刚解（余韵）/ 没事。
         *
         * 咒语是整句精确匹配的两个词：
         *   咒语「我是赵甲。」  解药「赵甲是我。」
         * **不用 includes**——他哪天自我介绍说"我是赵甲，做开发的"，
         * 她就被接管了。咒语不该因为一句话里碰巧有这几个字就生效。
         */
        const charmRoot = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'charms')
        /** 咒谱从磁盘读：念什么、怎么解、余韵多久。没有就用出厂值。 */
        const spellbook = await readSpellbook(join(charmRoot, 'spells.json'))
        const spoken = charmWord(text, spellbook)
        if (expert.purpose === 'companion' && spoken !== null) {
          const at = Date.now()
          if (spoken === 'spell') {
            await writeCharm(charmRoot, expert.name, {
              state: 'charmed', spellAt: at, awakeAt: 0, afterglowUntil: 0, spellText: text.trim(),
            })
            console.log(`${config.prefix} charm.spell entity=${expert.name}`)
          } else {
            await writeCharm(charmRoot, expert.name, {
              state: 'awake', spellAt: 0, awakeAt: at, afterglowUntil: at + spellbook.afterglowMinutes * 60_000, spellText: '',
            })
            console.log(`${config.prefix} charm.awake entity=${expert.name}`)
          }
          /**
           * **不要 `dropLiveHandle`。**
           *
           * 我第一版是丢句柄强制重建，结果她直接不说话了：
           * `session "…" is already owned by an active write handle;
           * refusing to fall back to a new session`。
           * 句柄删了，宿主的 session 还占着——**删句柄不等于关会话。**
           *
           * 换人设要走 `applyExpertIdentity`（它换的是 `harness:identity` 那一段），
           * 在下面 `ensureExpert` 之后调。
           */
          console.log(`${config.prefix} charm.remount entity=${expert.name}`)
        }
        const charmNow = expert.purpose === 'companion'
          ? charmPhase(await readCharm(charmRoot, expert.name), Date.now())
          : null
        /**
         * **陪伴型的私聊路径：留着作参考，不再执行**（2026-12-13 17:56，老板：
         * "你先留着那个垃圾代码，可以作为参考，你可以注释掉。"）。
         *
         * 为什么留：这 1600 行里有大量"某一轮她出了什么毛病、于是加一句"的记录，
         * 是理解她为什么长成现在这样的唯一档案。删了，那些教训就没了。
         *
         * 为什么不注释掉整段：1600 行注释会让这个文件没法读，也盖住了下面的任务型分支。
         * 所以用一个常量开关：**代码原样在，逻辑不执行**。
         *
         * 它服务的是"陪伴型走私聊"那条路——那条路已经从上游关掉了
         * （`say.refused`，陪伴型只在屋里说话）。也就是说：
         * 这个分支**永远进不来**，开关只是把"进不来"写成代码。
         *
         * 真正的实现是 `buildSelf`（`companion-self.ts`），屋里在用。
         * 这里列的不是"标准"，是"历史"。
         */
        const LEGACY_PRIVATE_COMPANION = false
        persona = (LEGACY_PRIVATE_COMPANION
          ? [
            /**
             * **底色放最前**（2026-12-13）。
             *
             * 依据 Lost in the Middle（arXiv 2307.03172）：长上下文里开头与结尾最强、中间最弱。
             * 所以"她是谁"（从小传里认出来的三句）放开头——它是她读后面所有材料的过滤器；
             * "此刻/刚才/场合"放结尾——它决定这一句怎么说；
             * 规律与旧事放中段——那些是"要查的时候翻得出来"的东西。
             */
            creedBlock,
            pack === undefined
              ? companionPersona({ persona: expert.persona, name: expert.name, turns: 1, grown: expert.personaGrown })
              : packPersona(pack, {
                /** 中咒 / 余韵。**追加在人格卡末尾**——口癖和见识必须还在。 */
                charm: charmNow,
                /**
                 * **真实相处段数，不是 1。**
                 *
                 * 踩过（2026-11-22 晚）：这里写死 `turns: 1`，于是每轮人设末尾
                 * 都追加一句"这是你们刚开始说话，别装作很熟"——
                 * 而她跟老板已经相处 5 段、攒了 69 件有分量的事。
                 * 她一边从关系档位读到"你们是熟"，一边从人设读到"别装熟"，
                 * 两句互相拆台，演出来就是忽冷忽热。
                 */
                turns: turnsOf(lifeAdvanced),
                drift: lifeAdvanced.drift, recentVoice: voiceNote,
                /** 她后来自己看出来的那些"我老是这样"，跟出生自带的放在一起。 */
                patterns: lifeAdvanced.patterns,
              }),
            /**
             * **她认下的三观，放在人设之后、别的一切之前。**
             *
             * 位置是有意的：三观是"她是谁"的主干，其余（印象、关系、记忆、此刻）
             * 都是从它上面长出来的。放后面，就变成一堆材料里的一条，
             * 模型会按最近的文本行事——那正是过去"忽冷忽热"的来源。
             */
            /** 底色已经提到最前面了（见 `creedBlock` 在 persona 数组的第一项），这里不再重复。 */
            /**
             * **"我跟他现在什么样"只占一段。**
             *
             * 2026-11-26 回归 review 查出来的：这段原来拆成三块散在四十行里——
             * 【你心里对他】（aboutBlock）、【你对他这个人得出的结论】（ownerNote）、
             * 【你对他的印象】（四行分项）、【你跟他】（关系那一句）。
             * 同一件事四个标题，她读到的是四份材料，得自己拼。
             *
             * 现在按"他这个人"归一段：先一句他现在是什么样（about），
             * 再四行分项（看法/信任/防着什么/欠着什么），最后一句关系走到了哪一步。
             * 一个事实只有一个主人。
             */
            [
              relationNote,
              aboutBlock,
              ownerNote === '' ? '' : `他这个人，你得出的结论是：${ownerNote}`,
              /**
               * 分项（看法/信任/防着什么/欠着什么）**不再自带标题**：
               * 它已经在上头那句"我跟他现在什么样"里，再起一个标题，
               * 她读到的是两份材料。
               */
              part('past.impression', '她对他这个人的看法（四行分项）', impressionOf(lifeAdvanced, OWNER)),
              /**
               * **刚才想走近、没走成的那一下**（2026-12-13）。
               *
               * 这一段原来根本不存在——平台拦了她，只往 console 写一行，
               * 她下一轮照旧按"熟"那一档说话，还以为是自己的意思。
               * 现在把拦的理由原话还给她，**不告诉她该怎么做**（怎么做是她的事）。
               * 没有就不装（`blockedBlock` 返回空串），所以不会多出一段"无"。
               */
              part('past.blocked', '刚才想走近、没走成（blocked.json）', blockedBlock(await readBlocked(COMPANION_LIFE_ROOT, expert.name).catch(() => undefined))),
            ].filter(part => part !== '').join('\n'),
            part('past.patterns', '她自己看出的规律：state.db reflections', narrative),
            part('past.rulesImage', '发图写法（平台说明）', SHOW_IMAGE),
            part('past.humanness', '说话的样子（平台：怎么像人）', HUMANNESS),
            part('past.blocksIndex', '写法提要（context-blocks 每块一行摘要）', BLOCK_INDEX),
            lifeBlock,
            /**
             * **末尾再锁一次视角，但只锁"我是谁"，不锁"怎么称呼他"。**
             *
             * 中间隔了两万字，模型读到最后容易跟着最近的文本走——
             * 上文里平台全是"你"，元 LLM 写的那段是"我"。
             * 最后一句把这件事说清楚：哪个是你（读的人），哪个是她（说话的人）。
             *
             * **称呼不在这里规定。** 她叫对方什么，人设里写着（妲己是"永远叫'你'"）——
             * 那是她对白里的叫法；而"他"是她在心里想时的叫法，两个不一样。
             * 在这里再定一次，会跟人设打架（第一版我就写错了，写成"称他'他'"）。
             */
            /**
             * **格式的硬限放在最末尾。**
             *
             * SillyTavern 的结论：越靠近底部的指令影响越大。
             * 这条原来夹在中间一大段话里，实测 20 条里有 2 条写了两个括号——
             * 挪到最后，跟"用我说话"并列，同类要求放一起。
             */
            '（最后：一条回话里括号最多一处，**八个字以内**，只写一个动作。话说完就说完，'
              + '别每句配一个括号；把括号全抹掉，你那几句还得读得通。）',
            '（最后一句：上面写的都是你的事。回话时你就是她——用"我"。怎么称呼他，按你平日的样子。）',
          ].filter(part => part !== '').join('\n\n')
            /** 开关关着：走到这里就是空串（任务型不会进来，陪伴型已在上游被拒）。 */
            : '')
        } else if (expert.roleId === 'writing') {
          /**
           * **写作助理走岗位说明，不走通用台词**（2026-11-30 修）。
           *
           * 踩过：`expert/say` 这条路一直注的是"你正在扮演「司墨」。用第一人称说话，
           * **三句以内**"——而 `WRITING_BRIEF` 只在 companionship 那条路上被用过，
           * 从没到过这里。于是司墨整晚都不知道自己手里有哪几只手，
           * 被要求"三句以内"（讨论创作没法三句），还把称呼叫成"老板"。
           *
           * 判据用 `roleId === 'writing'`：这是"写作助理"这个岗位的身份，
           * 别的 task 专家（律师、财务、开发团队）继续用通用台词。
           */
          persona = [
            WRITING_BRIEF,
            /**
             * **档位要进她本人的提示，不能只进取证官**（2026-12-02 修）。
             *
             * 踩过：`mode` 只传给 `takeEvidence`，决定"材料怎么准备"，
             * 而她本人的系统提示里一个字都没有。于是「筹划/命令」这个开关
             * 从来没改变过她怎么回话——老板切来切去觉得没区别，因为它真没区别。
             *
             * 更要命的一次：老板在「筹划」档里要她写两千字。
             * 筹划那一档原本只说"不要提改动建议"，她照做了；可"交出成品"
             * 是另一件事，没人跟她说过成品要守什么。她就自造了四个人名、
             * 把退股的人写回店里、把改过的名字写回旧名。
             * 一边不许拿主意，一边要成品，这不叫乱，这叫自相矛盾。
             */
            /**
             * **不再用档位替作者分类他的意图**（2026-12-03，老板判定这个设计反智）。
             *
             * 原话：「我们可是和 llm 对话，你不觉得这个设计有点反智吗？」
             *
             * 对。「这句是要我改还是跟我聊」是模型的基本功，而且判错无害
             * （判成指令其实闲聊 = 白写一段；判成闲聊其实是指令 = 他再说一句）。
             * 用一个人的每次前置分类去兜一个可以承受的错误，投入产出不成立。
             *
             * 现在档位只剩一个意思：**要不要铺垫**。他要成品就说要，不按也不是罪。
             * 真正需要人签字的是落盘——那一步在右栏，不在这一栏。
             */
            body.mode === 'order'
              ? '作者这一栏按了「直接给」：他要成品。别铺垫、别问要不要，直接把字写出来。'
              : '他要什么，按他这句话本身判断——想聊就聊，要字就给字，不用先问他切哪一栏。',
            /**
             * **落盘只有一条路，说清楚。**
             *
             * 她手上没有改稿的手（没有 writing_draft / rewrite）。要动正文，
             * 只能提一条 `patch` 提案，把成稿放进 `payload.text`，
             * 作者在右栏按「落盘」才真的写进文件。
             * 这一句必须写死，否则她会说"我改好了"——而文件一个字都没动。
             */
            /**
             * **正文只写一遍**（2026-12-03）。
             *
             * 原来让她"把成稿整段放进 payload.text"，而她这轮本来就要在回复里写出整章。
             * 同一章字一次生成里出现两遍，预算翻倍，实测三轮全截在思考阶段。
             *
             * 现在：正文写在回复里，提案里填 `text: "@reply"`，平台替你补进去。
             */
            '要改正文，用 proposal_write 提一条 kind=patch 的提案。',
            /**
             * **`@reply` 是一道线，不是一个标签。线上面是汇报，线下面是正文。**
             *
             * 踩过（2026-12-05 17:1x）：她这一轮先分析了两段（"这一节库里现在是两版叠在一起了"、
             * "诗我改了路数"、还引了四行诗），然后才写正文。
             * 原来的约定是"平台会把这段回复原样填进去"——于是**整段分析连同提案 id
             * `8c34dc64` 一起落进了第 20 节**，成了段 0–4，正文被挤到段 5。
             *
             * 根子在措辞："原样填进去"让"要说的话"和"要落的文"共用一段。
             * 现在把它写成分界：**线以下才是正文，线以上是给人看的，不进稿子。**
             * 这样她可以先把判断说完，再另起一行写正文，两边都完整。
             */
            '**要落正文时，单独起一行写 `@reply`——它是一道线。**',
            '线上面随便写（分析、判断、改了哪几处、为什么改），**那些话一个字都不会进稿子**；',
            '线下面才是正文，平台只取这一段。',
            '（只有一处小改、不值得单独成篇时，也可以直接把那一小段放进 payload.text。）',
            /**
             * **三种改法，对应三种修订。**
             *
             * 司墨 2026-12-03 给第一回挑的毛病里，两条都是"这里缺东西"：
             * 第三节只有一个人嘴里讲、主角前三节一直坐着。修法是**加**，
             * 不是重写整节。以前只有 replace 和 append，她要么整节重来，要么接在末尾——
             * 中间补一段这件事做不到。
             */
            'mode 有三种：replace（换掉 anchor_para_from–to 那几段）／'
              + 'insert（插在 anchor_para_from 那一段**之后**）／append（接在章末）。'
              + '补一段现场、补一个动作，用 insert；整节从无到有，用 append——这一节还没有文件时，落盘会替你新建。',
            /**
             * **整节替换不用数段数。**
             *
             * 踩过（2026-12-05）：她要整节换掉，但提案那一刻不知道这一节有几段，
             * 写了个大的（`0–200`），被"段号越界"拦下，这一轮白费——
             * 得先 chapter_read 数一遍再重提。一天里这种来回十几次。
             *
             * 现在 write 侧认这个意图：`from=0` 且 `to` 超出实际段数，按整节替换处理，
             * 自动夹到末段。所以跟她说清楚：**整节替换就写 0–999，不用查。**
             * 局部替换还是得写准，写错了照样拦——那是"我以为它在第 80 段"这类真错。
             */
            '**整节替换：`anchor_para_from=0`、`anchor_para_to` 写个大的（比如 999）就行，不用先数段数。**'
              + '平台会按"从头换到尾"处理，回执里会告诉你实际换了几段。'
              + '但**局部替换必须写准**——只换第 12 段就写 12–12，写超了照样拦，因为那说明你记错了位置。',
            '**作者按「落盘」才算数。**在他按之前，不要说"已经改了"——文件没动。',
            /**
             * **结构那一层，你以前没有笔。**
             *
             * 司墨 2026-12-03 自己说的：「回目与节题这一层，我这儿改不了。」
             * 对——库里当时只有"章"，没有回、没有卷，她只能把结构记在记事里。
             * 现在有了：`structure_read` 看骨架（含每节末段），`structure_write` 记归属、回目、扣子。
             * 只写这一段，不解释怎么排——怎么排是她的事。
             */
            '卷、回、节的归属，回目，每节末尾的扣子——`structure_read` 看，`structure_write` 记。'
              + '这一层只改结构，不动正文。',
            '开写一节之前，先用 `timeline_write` 把这一节填上：第几天、正文里怎么说这个时刻、谁在场、发生什么。'
              + '`timeline_read` 会把「天数倒退」单独标出来——倒叙就说明白，不是倒叙就是顺序错了。',
            '只换几个字（改错别字、换词、改称呼）用 `proposal_write` 的 payload: '
              + '{ mode: "sub", find: "照抄原文那几个字", replace: "换成什么" }——不要整段重打，'
              + '打一遍就多一次丢字的机会。',
            '改设定、改称呼之前，先 `entity_trace` 查这个名字在正文里出现过哪几处，别凭印象改。',
            /**
             * **字源老，不等于该这么写。**
             *
             * 2026-12-03，老板看了一条「账→帐」的改动，问："错别字啊。"
             * 她查证过：账古作帐，唐代确实写帐——**考据是对的**。
             * 但小说不是古籍影印：现代规范账表钱货、帐表帷幕，
             * 写成帐，读者要么当错字，要么想到蚊帐。
             *
             * 所以术语表分两类：anachronism（唐代没有这东西/这词，必须改）、
             * orthography（写法差异，不动）。判据只有一个：
             * **唐代有没有这个东西**，而不是"这个字古不古"。
             */
            '术语表分两类：`anachronism` 是唐代没有这词、必须改（算盘、柜台、单子、抽屉）；'
              + '`orthography` 只是写法差异、不改（账→帐这类：字源老，但现代规范另有正字，改了读者反而愣）。'
              + '判据是「唐代有没有这东西」，不是「这个字古不古」。拿不准就记 orthography，别动正文。',
            '只回答作者问的事，不输出 JSON、不输出代码块。',
            '作者要你做的事，只要你有对应工具就动手去做；没有权限的会被拦下来，如实告诉他。',
            '图：把图存进工作区的 shots/ 目录，再在回话里写 ![说明](/copilot/shot/文件名)——用这个面板地址，别写机器绝对路径（他浏览器打不开）。',
            memory === '' ? '' : `（你记得他最近关心：${memory}。）`,
          ].filter(Boolean).join('\n\n')
        } else {
          persona = [
            `你正在扮演「${expertId}」。用第一人称说话，三句以内。`,
            '只回答用户问的事，不输出 JSON、不输出代码块。',
            '用户要你做的事，只要你有对应工具就动手去做；没有权限的会被拦下来，如实告诉用户。',
            '图：把图存进工作区的 shots/ 目录，再在回话里写 ![说明](/copilot/shot/文件名)——用这个面板地址，别写机器绝对路径（他浏览器打不开）。外站图片若被挡（403），带上那张图所在页面的地址当来源再取。',
            memory === '' ? '' : `你记得用户最近关心：${memory}。`,
          ].filter(Boolean).join('\n')
        }

        /**
         * **开口之前先取证**（2026-11-30 深夜）。
         *
         * 借陪伴型那套两级机制：一次轻调用只做规划、不负责说话，
         * 平台按规划去各通道取数，主模型拿材料开口。
         *
         * 每轮都跑，不减配——"只在他要下判断时跑"站不住：主模型还没开口，
         * 我怎么知道它这轮要不要下判断？那等于把"要不要取证"又交还给它，
         * 而它今晚已经证明自己判断不准（只读不写、前后矛盾）。
         *
         * **意图只决定查什么，不决定能不能动笔。** 判成闲聊却其实是指令，
         * 材料少查了他自己会补；判成指令却其实是闲聊，白费点事。两种判错都无害。
         * 只有"判定即执行"才危险。
         *
         * 意图判定**不写进材料**——告诉它"我判你这是闲聊"，它就会按标签说话。
         */
        let personaFinal = persona
        if (expert.roleId === 'writing') {
          /**
           * **没稿也得有作品名。**
           *
           * 第一版只从 `paragraph` 取作品，于是刚清空的库直接 `skipped=no-novel`，
           * 取证官整场停摆——而"还没有稿"恰恰是最该记打算的时候
           * （"我想写小说""我怕四不像""我不要形式严谨没活气的东西"全在这一段里冒出来）。
           *
           * 兜底顺序：有正文的作品 → 只在打算/提议/批注里出现过的作品 → `untitled`。
           * 全新开始时也跑，查到的是"什么都没有"——那也是材料，他会知道自己手上是空的。
           */
          let firstNovel = ''
          if (writingDeps.pg.ready) {
            const byParagraph = await writingDeps.pg.query(
              'select novel_id from paragraph group by novel_id order by count(*) desc limit 1',
            ).catch(() => [] as readonly Record<string, unknown>[])
            firstNovel = byParagraph[0] === undefined ? '' : String(byParagraph[0].novel_id ?? '')
            if (firstNovel === '') {
              const byNotes = await writingDeps.pg.query(
                `select novel_id from (
                   select novel_id from workshop
                   union all select novel_id from proposal
                   union all select novel_id from note
                   union all select novel_id from setting
                 ) t group by novel_id order by count(*) desc limit 1`,
              ).catch(() => [] as readonly Record<string, unknown>[])
              firstNovel = byNotes[0] === undefined ? '' : String(byNotes[0].novel_id ?? '')
            }
            if (firstNovel === '') firstNovel = 'untitled'
          }
          if (firstNovel !== '') {
            /**
             * **把刚才两轮递过去**（2026-12-03 修）。
             *
             * 原来这里实打实写的是 `[]`。而 `writing-officer.ts` 的 `briefOf`
             * 专门为它留了一段"刚才说过："——**永远拼不进去**。
             *
             * 代价很具体：「把这段改成这样」这句话，取证官不知道"这段""这样"
             * 指什么，只能按字面猜通道和关键词。检索命中率低，根子不在打分算法。
             *
             * 取法用图库里已经落好的原话（`noteUtterance` 对每个专家都写），
             * 不另开一份历史。DESC 取回，翻正再喂。
             */
            const recentRows = await recentWords(expert.name, undefined, 6).catch(() => [])
            const recentLines = [...recentRows].reverse()
              .map(row => `${row.role === 'user' ? '他' : '你'}：${String(row.text ?? '').slice(0, 120)}`)
            const ev = await takeEvidence(
              ctx.llm as never, currentModel().provider, currentModel().model,
              writingDeps.pg, firstNovel, text, recentLines,
              body.mode === 'order' ? 'order' : 'plan',
              /**
               * 她是谁。`history` 通道按这个名字去向量库里召回她自己和作者说过的话——
               * **这是"第一层按意图召回历史"的落点**，以前这里没有这个参数。
               */
              expert.name,
            ).catch((error: unknown) => ({ ok: false, why: String((error as Error)?.message ?? error), intent: 'unknown' as const, goal: '', block: '', kept: 0 }))
            console.log(`${config.prefix} officer.writing entity=${expertId} intent=${ev.intent} goal="${ev.goal}"`
              + ` block=${ev.block.length} kept=${ev.kept}${ev.ok ? '' : ` why=${ev.why}`}`)
            if (ev.block !== '') personaFinal = persona + ev.block
          } else {
            console.log(`${config.prefix} officer.writing entity=${expertId} skipped=no-novel`)
          }
        }

        /** 主模型实际进模型的全文，落到 /tmp 供人肉核人称（见 memoryOfficer 同款说明）。 */
        void (async () => {
          try {
            const { writeFile, mkdir } = await import('node:fs/promises')
            await mkdir('/tmp/mozhi-prompts', { recursive: true })
            await writeFile(`/tmp/mozhi-prompts/${expert.name}-main.txt`, personaFinal, 'utf8')
          } catch { /* 不影响说话 */ }
        })()

        /**
         * 关系表：**当面说话也算一次往来**。
         * 老板不是"上帝视角"，他是这个社会的一员——他的边也要记。
         */
        void noteEdge(COMPANION_LIFE_ROOT, OWNER, expert.name, 'talk', Date.now()).catch(() => undefined)
        /** 说话也算来往：够多了就把"还生"改成"熟了"（只到这一档，再往上她自己提）。 */
        void promoteIfAcquainted(expert.name, OWNER)
        /**
         * 她此刻手上真有哪几只（在外面会少几只）。
         * 给下面的"被拦了"判"没带"还是"越权"用——两者不能同一条提示。
         */
        let handNow: readonly string[] = [...expert.tools]
        /** 提示词分段长度——每加一段都要看得见自己在加什么。 */
        console.log(`${config.prefix} prompt.size entity=${expertId} total=${personaFinal.length}`)

        const useOwnLoop = ownLoop && expert.purpose === 'companion' && imageRef === undefined
        /**
         * **不建身体也要有一份 `resolved`。**
         *
         * 后面几十行都在用它（denials、trace、关系、承诺、记忆）——
         * 给一个只带 `id` 的空壳，比把整段改成分支安全得多。
         */
        const resolved = useOwnLoop
          ? {
            handle: {
              agent: {
                id: `${expert.name}#own`,
                ctx: undefined,
                followup: () => undefined,
                whenIdle: async () => undefined,
              },
            },
            sessionId: expert.sessionId,
            path: 'created' as const,
          }
          : await ensureExpert(
          { agents: agentsFace } as unknown as Parameters<typeof ensureExpert>[0],
          (() => {
            /**
             * 她此刻手上有哪几只。
             *
             * 算一次、存下来——**下面的"被拦了"要用同一份清单判**：
             * 手上压根没有的那叫"没带"，不叫"没权限"，两者不能同一条提示。
             */
            /**
             * **刚翻过的，这一轮不再给她那只手。**
             *
             * 记忆官已经在开口前查过一遍了；再给她 `memory_recall`，
             * 她会自己又翻一次（日志里真的发生过），然后答"我这儿翻了两遍"。
             * 一只已经用过的手，这一轮就该收起来——**不是不让她记得，是不让她重复劳动**。
             */
            const withMemoryHand = [...new Set([...ownHands(expert.tools).filter(tool => !BUSINESS_TOOLS.has(tool)), 'memory_recall'])]
            /**
             * **只有陪伴型才因记忆官翻过而收手**（2026-12-16 修，鲁班）。
             *
             * 踩过：司墨（task）的 officer 这段已经只对 companion 跑，原来的
             * `officer.block === ''` 判断却不分 purpose——非陪伴型会因一个不成立的
             * 判据丢掉 memory_recall。判据收到 `dropsMemoryRecall(purpose, block)` 里：
             * 非陪伴型永远保留这只手。
             */
            const trimmed = dropsMemoryRecall(expert.purpose, officer?.block ?? '')
              ? withMemoryHand.filter(tool => tool !== 'memory_recall')
              : withMemoryHand
            /**
             * **任务型也要有一只手能翻记忆**（2026-12-13 修）。
             *
             * 踩过（老板原话："你怎么会把基础的记忆底座都弄没有了"）：
             * 侦察兵是 `purpose: 'task'`，走到这里的 else 分支，`handNow` 就是
             * `expert.tools` 原样。我 ship 它的时候只写了九只手（判活 + 八只浏览器），
             * 于是它一只记忆的手都没有——撞过的墙全在它自己读不到的地方，
             * 每一轮从零开始撞。
             *
             * 这跟 12-03 司墨那次是同一个坑的第二次：那次我在写入闸上给写作开了
             * 一个例外（`roleId === 'writing'`），**没有拆掉"记忆是陪伴型附属品"
             * 这个假设本身**，于是换个人再踩一遍。这次拆假设：
             * 陪伴型要按"人在哪儿"筛口袋，其余岗位一律补齐。
             */
            handNow = expert.purpose === 'companion'
              ? handsFor(trimmed, awayNow ? placeNow?.hands ?? 'pocket' : 'full')
              : trimmed
            return {
              name: expert.name,
              persona: personaFinal,
              tools: handNow,
              /**
               * **看得见也会伸手。**
               *
               * 踩过：`team_task_create` 和 `working_directory` 一轮里被 guard 连拒两次——
               * 它们在 `visible` 里，她看得见就伸手，拒了再试，一轮触发了 7 次 request。
               * 所以可见清单跟 tools 一样要洗：内核工具 + 业务工具，一个不留。
               */
              visible: ownHands(expert.visible ?? []).filter(tool => !BUSINESS_TOOLS.has(tool)),
              roleId: effectiveRole,
            }
          })(),
          {
            rbacRole: effectiveRole,
            budgetMounted: optionalService<unknown>(ctx, 'tenantBudget') !== undefined,
            auditMounted: optionalService<unknown>(ctx, 'auditBus') !== undefined,
          },
          expert.sessionId,
          { provider: currentModel().provider, model: currentModel().model },
          /**
           * 一个没被收窄的身体：resume 出来的会话没有预设注入的内置工具，
           * 得从它身上取定义补回来。取不到时如实记 missing，不假装给了。
           */
          hostScopeNow(),
          /** 她说话时也在自己的房间里——不然她引用的"我这边"是老板的目录。 */
          await roomOf(expert.name),
          'owner',
          /**
           * **陪伴型：这一轮用一具新身体。**
           *
           * 老板 13:24："我们每个回合自己组装上下文，但 harness 默认把所有回合上下文
           * 都一股脑给出去了，这对陪伴型 agent 显然是不对的。" —— 试 B。
           *
           * 她读到的历史只该有这一轮；之前的都该从库里挑（`【刚才】`/`【你想起的】`）。
           * 会话日志里那份原文，既重复又会把她自己说错的话再喂回去。
           */
          expert.purpose === 'companion',
        )
        resolvedOutside = resolved
        freshOutside = expert.purpose === 'companion'

        /**
         * 身体重造了，就得把新会话号记回名册。
         * 不记的话下一轮还会去恢复那个旧身体（它没有内置手）→ 又重造一个，
         * 每一句话都生出一个新会话，名册和策略文件都会被垃圾撑爆。
         */
        /**
         * **刚念了咒（或刚解）——把新的人设推给这具活着的身体。**
         *
         * `ensureExpert` 复用 cached handle 时不更新 persona，所以只在"刚变"这一刻推一次；
         * 每轮都推是浪费，而且 `harness:identity` 那段重复注册会抛（虽然它幂等）。
         *
         * `applyExpertIdentity` 换的是 `harness:identity` 这一段，它的内容就是
         * `identityTextFor(spec)` —— 里面第二行正是 persona，**带咒的那一份**。
         */
        /**
         * **写作岗位每轮都推。**
         *
         * `ensureExpert` 复用 cached handle 时不换 persona，这条规矩对陪伴型成立
         * （它们每轮 fresh 重造身体，persona 自然新的），对写作岗位不成立：
         * 司墨的句柄一直缓着，于是 `WRITING_BRIEF`、档位那两句、
         * 取证官拼进来的材料，全都只在她**第一次被创建**那轮说过一遍。
         * 之后再改提示词、再重启，她照旧念旧稿——这不是她记性差，是我们没把话送到。
         */
        if (expert.roleId === 'writing' || (expert.purpose === 'companion' && spoken !== null)) {
          try {
            applyExpertIdentity(resolved.handle.agent, {
              name: expert.name,
              persona: personaFinal,
              tools: handNow,
              visible: ownHands(expert.visible ?? []).filter(tool => !BUSINESS_TOOLS.has(tool)),
              roleId: effectiveRole,
            })
            console.log(`${config.prefix} charm.push entity=${expert.name} phase=${charmNow ?? 'none'}`)
          } catch (error) {
            console.log(`${config.prefix} charm.push-fail entity=${expert.name} why=${String(error).slice(0, 60)}`)
          }
        }
        /**
         * **临时身体不写回名册。**
         *
         * 每轮新建（见 `fresh`），会话号每轮都不一样——写回去，`experts.json`
         * 会被垃圾撑爆，而且下一轮还会去恢复上一轮那具已经 dispose 掉的身体。
         * 名册里那个号只给"持久身体"用（非陪伴型、以及需要跨轮记忆的场景）。
         */
        const freshTurn = expert.purpose === 'companion'
        if (!freshTurn && resolved.path === 'created' && resolved.sessionId !== expert.sessionId) {
          try {
            const rows = await readRegistry()
            const next = rows.map(row => row.name === expert.name ? { ...row, sessionId: resolved.sessionId } : row)
            await writeRegistry(next)
            console.log(`${config.prefix} expert.rebody expert=${expert.name} from=${expert.sessionId} to=${resolved.sessionId}`)
          } catch (error) {
            console.log(`${config.prefix} expert.rebody-failed expert=${expert.name} detail=${String((error as Error)?.message ?? error).slice(0, 160)}`)
          }
        }

        const said: string[] = []
        const denied: string[] = []
        /**
         * 这一轮她真动过的手（`act` / `look_around` ……）。
         *
         * 自己跑循环时由 `runCompanionTurn` 的步骤填；走 harness 时由
         * `tools/result` 监听器填。两边都记，是因为"她做过什么"要用在
         * 记忆、trace、以及"别在嘴上说我去做了"的核对上。
         */
        const acted: string[] = []
        /**
         * 关系档位：她自己提，平台卡三道门（天数、分量、不许跳级）。
         * 提了但不合格，**什么都不发生**——不抛错、不告状，只留一条日志。
         */
        /**
         * 解析她给的情绪标记。
         *
         * 格式 `<!--feel:p+0.2,a-0.1,d+0.05,why=...-->`；数字夹在 -0.5..0.5 之间（超过的砍掉，
         * 免得一句话把情绪推到极端）。解析不出来就当没写，不报错——她的正事是说话，不是填表。
         */
        /**
         * 解析她给的情绪标记。
         *
         * `line` 是**越界强度**（0..1），和 pleasure **分开记、不互相抵消**。
         * 为什么：人的边界不是开关。"半推半就"就是——边界被碰了（line 中），
         * 可她心里有一部分是受用的（pleasure 正）。两个量同时成立，
         * 用一个布尔值去压，这种状态就没了。
         */
        const feelOf = (text: string): {
          text: string
          feel: { pleasure?: number | undefined; arousal?: number | undefined; dominance?: number | undefined; line?: number | undefined; why: string } | null
        } => {
          const hit = /<!--\s*feel:([^>]*)-->/i.exec(text)
          if (hit === null) return { text, feel: null }
          const raw = hit[1] ?? ''
          /**
           * **等号和冒号都得认。**
           *
           * 踩过（09:26–09:30 连着五条 feel 缺 line）：提示词示例写的是 `line=0.3`，
           * 而这里的正则只认 `line0.3`——`=` 卡在那儿，一条也没解析出来。
           * 我一直以为是"模型不肯写"，其实是**平台读不懂它写的**。
           * 所以 `p+0.2`、`p=0.2`、`p:0.2` 三种写法一律认。
           */
          /**
           * **中文键也认。**
           *
           * 2026-11-26 用基座做 code review 查出来的：这条标记原来要求她写
           * `p+0.2,a+0.1,d-0.1` —— 三个字段名。她得先把自己的感受翻译成平台的坐标系，
           * 才写得出来。这是"现成在手化"：她在测量自己，而不是在感觉。
           *
           * 现在提示词给中文（心里 / 上头 / 底气 / 碰），解析两种都认——
           * 旧会话、旧 trace 里存的是英文，只认一边那些历史就成死数据。
           */
          const take = (keys: readonly string[]): number | undefined => {
            for (const key of keys) {
              const found = new RegExp(`${key}\\s*[=:]?\\s*([+-]?\\d*\\.?\\d+)`, 'i').exec(raw)
              if (found === null) continue
              const value = Number(found[1])
              if (!Number.isFinite(value)) continue
              return Math.max(-0.5, Math.min(0.5, value))
            }
            return undefined
          }
          const why = (/(?:why|因为)\s*=\s*([^,]+)/i.exec(raw)?.[1] ?? '').trim().slice(0, 60)
          /** 越界强度：0 = 没碰着，1 = 踩到底线。没写就是 0（不硬判）。 */
          const lineRaw = /(?:line|碰)\s*[=:]?\s*([+-]?\d*\.?\d+)/i.exec(raw)?.[1]
          const line = lineRaw === undefined ? undefined : Math.max(0, Math.min(1, Number(lineRaw)))
          return {
            text: text.replace(hit[0], '').trim(),
            feel: { pleasure: take(['p', '心里']), arousal: take(['a', '上头']), dominance: take(['d', '底气']), line, why },
          }
        }

        /**
         * 她顺手猜一句：**他这句话会让她往上还是往下**。
         *
         * 为什么让她自己猜：惊讶不是"他做了什么"，是"他没照我想的来"。
         * 平台猜不了她心里那个数，所以只给她一个很轻的入口——
         * 想猜就写 `<!--expect:+0.2-->`，不想猜就不写，不写不影响任何事。
         * 下一轮拿实际的情绪变化跟它比，差多少就是这一下的"意外"。
         */
        const expectOf = (text: string): { text: string; expect: number | null } => {
          const hit = /<!--\s*expect:\s*([+-]?\d*\.?\d+)\s*-->/i.exec(text)
          if (hit === null) return { text, expect: null }
          const value = Number(hit[1])
          return {
            text: text.replace(hit[0], '').trim(),
            expect: Number.isFinite(value) ? Math.max(-0.5, Math.min(0.5, value)) : null,
          }
        }

        /**
         * 她顺了哪一样。
         *
         * 平台不猜、不判、也不替她记"应该顺哪边"——
         * 她自己标了才算；没标就是没标，欠着的那笔账由她自己留着。
         */
        const CHOOSE_KEYS = ['hunger', 'thirst', 'fatigue', 'comfort', 'curiosity', 'belonging', 'recognition', 'intimacy']
        /**
         * 中文词 → 字段名。**中英文都认**：提示词已经改成汉字，
         * 但旧会话、旧 trace 里存的是英文枚举，只认一边那些历史就成死数据。
         */
        const CHOOSE_WORDS: Record<string, string> = {
          饿: 'hunger', 吃: 'hunger',
          渴: 'thirst', 喝: 'thirst',
          乏: 'fatigue', 歇: 'fatigue',
          烦: 'comfort',
          闷: 'curiosity', 看看: 'curiosity',
          空: 'belonging', 有人: 'belonging',
          被看见: 'recognition', 当回事: 'recognition',
          想要: 'intimacy', 要人: 'intimacy',
        }
        const chooseOf = (text: string): { text: string; chose: string | null } => {
          const hit = /<!--\s*chose:\s*([a-z_\u4e00-\u9fa5]+)\s*-->/i.exec(text)
          if (hit === null) return { text, chose: null }
          const raw = (hit[1] ?? '').trim()
          const key = CHOOSE_WORDS[raw] ?? (CHOOSE_KEYS.includes(raw.toLowerCase()) ? raw.toLowerCase() : '')
          return {
            text: text.replace(hit[0], '').trim(),
            chose: key === '' ? null : key,
          }
        }

        /**
         * 认关系变化那个标记。
         *
         * **中英文都认**：指令已经改成中文词（还不熟 / 熟了 / 很近 / 起了别扭），
         * 但旧会话、旧 trace 里存的是英文枚举。只认一边，那些历史就成死数据了。
         */
        const STAGE_WORDS: Record<string, 'stranger' | 'familiar' | 'close' | 'friction'> = {
          stranger: 'stranger', familiar: 'familiar', close: 'close', friction: 'friction',
          还不熟: 'stranger', 熟了: 'familiar', 很近: 'close', 起了别扭: 'friction',
        }
        /**
         * 她自己改的那一句话。**原文照收，一个字不改。**
         *
         * 只剥标记、不判内容：她愿意写"这人我不熟"就写"这人我不熟"，
         * 平台不替她翻译成档位。
         */
        const aboutOf = (text: string): { text: string; line: string | null } => {
          const found = /<!--\s*about:([\s\S]*?)-->/i.exec(text)
          if (found === null) return { text, line: null }
          const line = (found[1] ?? '').trim()
          return { text: text.replace(found[0], '').trim(), line: line === '' ? null : line }
        }
        const stageOf = (text: string): { text: string; want: 'stranger' | 'familiar' | 'close' | 'friction' | null } => {
          const hit = /<!--\s*stage:(stranger|familiar|close|friction|还不熟|熟了|很近|起了别扭)\s*-->/.exec(text)
          if (hit === null) return { text, want: null }
          const want = STAGE_WORDS[hit[1] ?? '']
          if (want === undefined) return { text, want: null }
          return { text: text.replace(hit[0], '').trim(), want }
        }
        /**
       * **在 agent 自己的 scope 里监听**（2026-11-29 查实，今天最要紧的一处）。
       *
       * 原来是 `ctx.on(...)`——插件根上下文。看起来对，其实**一条都收不到**。
       * 证据在 DSH 自己身上：`packages/core/agent-loop/src/agent.ts:364`
       *   `this.ctx.on('session/event', ...)`
       * —— 它监听的是 **agent 自己的 `this.ctx`**（`this.ctx = this.scope.ctx`，:148）；
       * 而 `agentEvents(loopCtx, this)` 发事件时，scope 也是那个 agent。
       *
       * cordis 的 scoped event 不往父级冒：**在根上听，听不到子 scope 里的事**。
       * 所以 `session/event`（她说了什么）、`tools/result`（她动了什么手）、
       * `agent/error`（她跑挂了）——**三样全丢了**，
       * 日志上就只剩下 `said=0 acted=0`，跟"她不想动"一模一样。
       */
      /**
       * **own loop 的伴侣没有 `agent.ctx`——那是故意的，不是缺件。**
       *
       * `useOwnLoop`（`ownLoop && purpose === 'companion'`）走的是她那套自己的循环，
       * 上面那个空壳里明明白白写着 `ctx: undefined`。
       * 可下面几行无条件 `busFace.on(...)`——2026-12-12 实测：
       *
       *     expert-say failed: Cannot read properties of undefined (reading 'on')
       *
       * **所有伴侣的对话接口直接 500**。她问"李师师怎么记不起我"，
       * 我能查出来的第一层就是这个：那条路根本没通。
       *
       * 给个空实现兜底：监听不到就说"没听见"，不要连累整轮。
       * own loop 的回复不靠这些事件拿（走的是 14758 那条分支）。
       */
      const busFace = (resolved.handle.agent.ctx ?? { on: () => (): void => undefined }) as unknown as {
        on(event: string, listener: (...args: never[]) => void): () => void
      }
      const agentId = resolved.handle.agent.id
        /** 这一轮她能说多少、说得多跳——由处境定，写在请求钩子能读到的地方。 */
        /**
         * **任务型不压输出预算**（2026-12-03 修）。
         *
         * 踩过：司墨写第一章，三轮全是 `turn/end reason=max-tokens`，
         * 因为她"饿 + 累 + 身上不干净"，预算 2048 被压到 1585～1631。
         * 她的 reasoning 里明明写着"Let me write the complete chapter (~2000 字)"，
         * 结果思考就把预算吃光，正文一个字没出来——**看起来像她笨，其实是被饿住了**。
         *
         * 陪伴型要这个，因为她的话该被处境影响："累得说不动长句子"是真实感。
         * 写作助理不要：他半夜饿着也得把这一章写完，这是活，不是兴致。
         *
         * 所以按 `purpose` 分：companion 压，别的都不压。
         */
        const squeeze = expert.purpose === 'companion'
        bodyGen.set(agentId, { ...modulateOf(pressures), at: Date.now(), squeeze })
        /**
         * 空回复时最缺的是"为什么空"。
         * 模型吐了个空 content 和"请求被截断"在面板上都长一个样，
         * 所以把这条 assistant/message 的收尾信息留下来：块类型、结束原因。
         * 只读，不影响任何流程。
         */
        let lastTurnShape = ''
        const offMessage = busFace.on('session/event', (session: { header?: { id?: string }; id?: string }, event: { type?: string; data?: unknown }) => {
          if ((session.header?.id ?? session.id) !== agentId || event.type !== 'assistant/message') return
          const data = event.data as { message?: { content?: readonly { type?: string; text?: string }[]; stopReason?: string; finishReason?: string; usage?: unknown }; content?: readonly { type?: string; text?: string }[] } | undefined
          const blocks = data?.message?.content ?? data?.content ?? []
          const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('').trim()
          lastTurnShape = `blocks=[${blocks.map(block => block.type ?? '?').join('+') || '-'}] chars=${text.length}`
            + ` stop=${String(data?.message?.stopReason ?? data?.message?.finishReason ?? '-')}`
            + ` usage=${JSON.stringify(data?.message?.usage ?? null).slice(0, 90)}`
          if (text !== '') said.push(text)
        })
        const offTool = busFace.on('tools/result', (exec: { agent?: { id?: string }; name?: string }, result: { isError?: boolean; error?: { info?: { code?: string; message?: string } } }) => {
          if (String(exec.agent?.id) !== agentId) return
          /** 不管成没成，先记下"她伸过这只手"——空回复时分得清是哪种。 */
          if (typeof exec.name === 'string') handTouched.push(exec.name)
          if (result.isError !== true) return
          // 原话优先：guard 的句子在 message 里，code 只是分类。
          /**
           * 她偶尔会调一只**根本没有**的工具（模型凭印象伸手，比如 team_task_create）。
           * 那种情况报"没有权限"是误导——它不是被规矩拦的，是她手上压根没这只手。
           * 所以这里区分一下：这类不进"被拦"清单，只留日志，不往面板上泼红字。
           */
          const ghost = ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
            'shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote',
            'staff_hire', 'entity_handoff'].includes(String(exec.name))
          if (ghost) {
            console.log(`${config.prefix} probe.tool-ghost tool=${String(exec.name)}（她手上没这只手，模型凭印象伸手）`)
            return
          }
          /**
           * **"被拒绝"和"没调成"是两件事，别混着说。**
           *
           * 2026-11-25 22:05 实测：她伸手调 `memory_recall`，面板上跳出
           * "工具 memory_recall 被拒绝"——可 `info` 是 `null`，
           * 说明那根本不是守卫拦的，是**这只手当场出了错**（抛了个普通 Error）。
           *
           * 一句话的差别很大：
           * - "被拒绝" = 有人不让你干（她会以为自己被管着）；
           * - "没调成" = 这只手当时不好使（她会换个法子）。
           *
           * 所以只有带 RBAC/DENIED 代码的才进"被拦"清单，其余只记日志。
           */
          const code = result.error?.info?.code
          const isGuard = typeof code === 'string' && /rbac|deny|denied|forbid/i.test(code)
          if (!isGuard) {
            const message = result.error?.info?.message
              ?? (result.error?.info as { detail?: string } | undefined)?.detail
              ?? (result.error as { message?: string } | undefined)?.message
              ?? ''
            console.log(`${config.prefix} probe.tool-failed tool=${String(exec.name)}`
              + ` code=${String(code ?? '-')} detail=${String(message).slice(0, 100)}`)
            return
          }
          console.log(`${config.prefix} probe.tool-denied tool=${String(exec.name)} info=${JSON.stringify(result.error?.info ?? null)}`)
          denied.push(
            result.error?.info?.message
              ?? (result.error?.info as { detail?: string } | undefined)?.detail
              ?? (result.error?.info as { reason?: string } | undefined)?.reason
              ?? result.error?.info?.code
              ?? `工具 ${String(exec.name)} 被拒绝`,
          )
        })

        let reply = ''
        /** 模型吐出来的原文（剥标记之前）——用来分清"没说话"和"只写了标记"。 */
        let rawReply = ''
        /** 这一轮她动过哪几只手（用来区分"只干活没说话"）。 */
        const handTouched: string[] = []
        try {
          /**
           * **中咒时，说法也要跟着变。**
           *
           * 这一段走消息不走人设——人设在 agent 复用时不更新（见 `charm.push` 那段注释）。
           * 而人设里那句"句子偏长、软、爱绕"正好是中咒要反的：
           * **不把它压在下面，咒就只是多了一句"你爱他"，说法一点不变。**
           */
          /**
           * **他递进来的那张图，就在这一条消息里。**
           *
           * 文字块 + 图片块一起发——她的眼睛是现成的（`deepseek-flash` 声明了
           * `inputModalities: ["text","image"]`），之前只是没人把图递过去。
           */
          /**
           * **图和字一起递过去。**
           *
           * 顺序按他发的那样：先说那句，再是那张纸。
           */
          const turnContent: unknown[] = [
            { type: 'text', text: charmNow === 'charmed' ? `${looseBlock(pack?.role.loose)}\n\n${text}` : text },
          ]
          if (imageRef !== undefined) turnContent.push(imageRef)
          if (useOwnLoop) {
            /**
             * **她自己的回合循环。**
             *
             * 不建 harness agent：`messages` 由 `runCompanionTurn` 从空开始，
             * 系统提示就是我们刚组好的那一份（她这一轮看到的全部东西）。
             * 工具结果按 call id 回填；走满六步就停；走远了早期结果换摘要。
             */
            const loop = await runCompanionTurn({
              system: persona,
              user: charmNow === 'charmed' ? `${looseBlock(pack?.role.loose)}\n\n${text}` : text,
              tools: companionTools?.schemaOf(handNow) ?? [],
              /**
               * **provider / model 得自己带上。**
               *
               * `runCompanionTurn` 只负责 messages 和 tools；路由和模型是这一层的知识。
               * 第一版忘了带，请求压根没发出去（`in=0 out=0 said=0`，她一个字没说）。
               */
              stream: options => ctx.llm.stream({
                provider: currentModel().provider,
                model: currentModel().model,
                ...(options as Record<string, unknown>),
              } as never) as never,
              runTool: async (name, args) => companionTools === undefined
                ? { ok: false, line: '（她这会儿没有手。）' }
                : companionTools.run(name, args, expert.name),
              maxSteps: 6,
            })
            if (loop.text !== '') said.push(loop.text)
            for (const step of loop.steps) {
              /**
               * **做成了才算"动过手"；没做成的不进 `denied`。**
               *
               * `denied` 是给前端看的"她被拦了"（guard 拒绝），
               * 而"屋里没米""人不在家"是世上的事，不是权限问题——
               * 塞进去，面板上就多一行红字，像她越了权。
               * 她自己已经在 `step.line` 里知道了（那一句进了她的上下文）。
               */
              if (step.ok) acted.push(step.tool)
              else console.log(`${config.prefix} own-loop-step entity=${expert.name}`
                + ` tool=${step.tool} why=${step.line.slice(0, 40)}`)
            }
            console.log(`${config.prefix} own-loop entity=${expert.name} rounds=${loop.rounds}`
              + ` steps=${loop.steps.length} in=${loop.usage.inputTokens} out=${loop.usage.outputTokens}`
              + ` said=${loop.text.length}`)
          } else {
            /**
           * **`steer` 而不是 `followup`**（2026-11-29 诊断）。
           *
           * `followup` 放的是 `next-turn` 队列，`preStep` 用 `claim('next-turn', turn)` 去取——
           * 实测取不到：agent 跑了一轮（status running→idle），session 里零条对话，
           * 也没有 agent/error。也就是说**消息进了队列，却没被 claim 出来**。
           *
           * `steer` 放的是 `next-step`，而 `preStep` 每次都先 claim `next-step`
           * （`inbox.ts:109`：`mutate('next-step', 0, this.nextStep.length, ...)`）。
           * 用它来判断"是队列的问题，还是模型的问题"。
           */
          (resolved.handle.agent as unknown as { steer(m: unknown): void }).steer(createUserMessage({
              content: turnContent as never,
              source: { kind: 'user' },
            }))
            await resolved.handle.agent.whenIdle()
          }
        } finally {
          offMessage()
          offTool()
        }
        // 面板要显示的是底层原话：guard 自己记的账优先于任何兜底文案。
        /**
         * guard 记的账也要过一遍"幽灵工具"：她伸手去拿一只压根不存在的工具时，
         * guard 会写一条"没有 X 的权限"。那句话对她不成立（她没有那只手，也就无所谓权限），
         * 对老板更没用——面板上白多一行红字。所以这类只留日志，不上屏。
         */
        for (const reason of takeDenials(agentId)) {
          if (/没有 (team_task_|shop_|staff_hire|entity_handoff)/.test(reason)) {
            console.log(`${config.prefix} probe.tool-ghost-guard detail=${reason.slice(0, 60)}`)
            continue
          }
          /**
           * **"没带"不等于"没权限"。**
           *
           * 踩过：她在茶馆（手边只有手机），凭记忆去拿 working_directory，
           * guard 回一句"专家「黄蓉」没有 working_directory 的权限"，
           * 面板上就多了一行红字——像她越了权，其实只是那只手没在兜里。
           * 判据很简单：**清单里压根没有的，就是没带**，记日志，不上屏。
           */
          const missing = /没有\s+(\S+)\s+的权限/.exec(reason)
          if (missing !== null && !handNow.includes(missing[1] ?? '')) {
            console.log(`${config.prefix} probe.tool-not-carried detail=${reason.slice(0, 60)}`)
            continue
          }
          /**
           * **另一种"没带"**：`工具 X 被拒绝`。
           *
           * 记忆官刚翻过，这一轮我们收起了 `memory_recall`；她还是会伸一次手，
           * 于是底层的守卫报"被拒绝"。那句话对老板毫无意义——
           * **她只是没带那只手，不是越了权**。一样不上屏。
           */
          const deniedTool = /工具\s+(\S+)\s+被拒绝/.exec(reason)
          if (deniedTool !== null && !handNow.includes(deniedTool[1] ?? '')) {
            console.log(`${config.prefix} probe.tool-not-carried detail=${reason.slice(0, 60)}`)
            continue
          }
          if (!denied.includes(reason)) denied.unshift(reason)
        }
        /**
         * **同一句话不许说两遍。**
         *
         * 2026-11-28 14:1x 真机（黄蓉，fresh 身体）：她回了一句，
         * 前端拿到的却是**一模一样的两份**——
         *   "哟，问我在不在。再往上，问靖哥哥是不是让梅超风抓走了。
         *    这件我没答，瞎说不如不说。
         *    哟，问我在不在。再往上，问靖哥哥是不是让梅超风抓走了。这件我没答，瞎说不如不说。"
         *
         * 多 step 的一轮里，模型先在某个 step 说了一遍，又在收尾说了一遍；
         * `said` 如实收集，平台就如实给了两份。人不会把同一段话复述一遍当回答。
         */
        reply = [...new Set(said)].join('\n').trim()
        rawReply = reply
        /**
         * **把她这轮写的正文，填进她刚提的那条提案里**（2026-12-03 修）。
         *
         * 原来她必须把整章**再打一遍**放进 `payload.text`——因为工具参数要成稿。
         * 于是同一章字在一次生成里出现两遍，预算翻倍，实测三轮全被 `max-tokens`
         * 截断在思考阶段，正文一个字没出来。
         *
         * 现在她可以只写 `text: "@reply"`：正文在回复里写一遍，平台在这里补进去。
         * 只认**本轮**建的那几条（`created_at >= sayAt`），不去碰她以前提的。
         */
        /**
         * **`@reply` 只取正文，不取她的话。**
         *
         * 踩过（2026-12-03）：她用 `@reply` 交第二回第二节，
         * 回复开头是「提案已经提了：91e20b32，第 6 节整节替换，锚 0–114。
         * 下面是落盘后的正文。」——**这句被当成正文落进了第 0 段**，
         * 正文第一行就成了她跟作者说的话。
         *
         * 两条剥法：
         * 1. 有"下面是正文/以下是正文"这类分隔句 → 取它后面的；
         * 2. 开头整段像"提案已经提了 XXX"这种交代 → 去掉那一段。
         */
        const bodyOfReply = (raw2: string): string => {
          const text2 = raw2.trim()
          /**
           * **0. `@reply` 是一道线：线以下才是正文。**
           *
           * 踩过（2026-12-05 17:1x）：第 20 节整段落进了段 0–4 的分析——
           * "这一节库里现在是两版叠在一起了""诗我改了路数"、四行 `>` 引诗、
           * 还有一句"8c34dc64 把 0–171 整段换掉"。正文被挤到段 5。
           *
           * 原来那三条判据（"下面是正文""提案已提""--- 横线"）都是**猜**：
           * 猜她这次用什么写法。而她每次写法都不一样，猜不完。
           *
           * 现在改成她自己划的线。判据只要一条：**独占一行的 `@reply`**。
           * 为什么必须独占一行：正文里真可能出现"@reply"这个词（比如她在讲这个机制），
           * 那不该被当成线。
           */
          const mark = /^[ \t]*@reply[ \t]*$/m.exec(text2)
          if (mark !== null) {
            const after = text2.slice(mark.index + mark[0].length).trim()
            if (after !== '') return after
          }
          const cut = /(?:下面|以下|如下)[^\n]{0,12}(?:是|为)?[^\n]{0,6}(?:正文|落盘后的正文)/.exec(text2)
          if (cut !== null) {
            const after = text2.slice(cut.index + cut[0].length).replace(/^[：:，,。\s]+/, '').trim()
            if (after !== '') return after
          }
          /**
           * **3. `---` 横线后面是正文。**
           *
           * 踩过（2026-12-05 17:1x）：她这一轮先分析了两段——"这一节库里现在是两版叠在一起了"、
           * "诗我改了路数"、还把诗用 `>` 引了四行——然后一条 `---`，才写正文。
           * 上面两条判据一条都没命中（开头不是"提案"、也没写"下面是正文"），
           * 于是**整段分析连同提案 id `8c34dc64` 一起落进了第 20 节正文**，
           * 成了段 0–3，正文被挤到段 5。
           *
           * 判据要足够保守：只有横线后面**至少三段**才算正文。
           * 因为她正文里也偶有用横线分场的（那是切换，不是分隔），
           * 而"分析 + 横线 + 一句话"这种不该被切。
           */
          const hr = text2.lastIndexOf('\n---')
          if (hr > 0) {
            const after = text2.slice(hr + 4).replace(/^[-\s]+/, '').trim()
            if (after !== '' && after.split(/\n\s*\n/).length >= 3) return after
          }
          const paras = text2.split(/\n\s*\n/)
          const head = paras[0] ?? ''
          if (paras.length > 1 && /^(提案|已经提|已提|提交)/.test(head) && /[0-9a-f]{8}|提案/.test(head)) {
            return paras.slice(1).join('\n\n').trim()
          }
          return text2
        }
        if (reply.trim() !== '' && writingDeps.pg.ready) {
          const pending = await writingDeps.pg.query(
            `select id from proposal
              where status = 'proposed' and payload->>'text' = '@reply' and created_at >= $1`,
            [sayAt],
          ).catch(() => [] as readonly Record<string, unknown>[])
          for (const row of pending) {
            await writingDeps.pg.query(
              'update proposal set payload = jsonb_set(payload, \'{text}\', to_jsonb($2::text)) where id = $1',
              [String(row.id ?? ''), bodyOfReply(reply)],
            ).catch(() => undefined)
          }
          if (pending.length > 0) {
            console.log(`${config.prefix} proposal.reply-filled n=${pending.length}`
              + ` raw=${reply.trim().length} body=${bodyOfReply(reply).length}`)
          }
        }
        /**
         * **她说的那句也上图——两边都要对得上**（2026-12-03 修）。
         *
         * 原来这条写在 `if (expert.purpose === 'companion')` 里面（文件下部）。
         * 司墨是 `purpose: 'task'`，于是：作者的话入了库（12162 那条是通用路径），
         * **她的回话一条都没入**——图里 188 条全是 user，assistant 是 0。
         *
         * 后果不是"少几条样本"，而是 `memory_recall` 里"我记得我说过什么"
         * 永远只能查到一半，而且查到的永远是对方的话。
         *
         * mentions 这里给空：实体连接由作者那句话的一端补足（她提到的名字，
         * 多半作者也提过）。陪伴型原来那份带 mentions 的调用已删，
         * 免得同一条话被写两遍（id 里带时间戳，写两遍就是两条）。
         */
        void noteUtterance(expert.name, 'assistant', reply, Date.now()).catch(() => undefined)
        /**
         * 关系档位：她提，平台判。不合格就悄悄作废（留日志，不告状）。
         * 另外记一笔"她在等回话"——她说完话等回音，这是沉默追问的起点。
         */
        if (expert.purpose === 'companion') {
          try {
            /**
             * 承诺：她自己认下的记一条，自己销号的销一条。
             * 解析失败就当没写——她的正事是说话，不是填表。
             */
            const todoHit = /<!--\s*todo:([^>]*)-->/i.exec(reply)
            const doneHits = [...reply.matchAll(/<!--\s*done:(\d+)-->/gi)].map(hit => Number(hit[1]))
            reply = reply.replace(/<!--\s*todo:[^>]*-->/gi, '').replace(/<!--\s*done:\d+-->/gi, '').trim()
            if (todoHit !== null || doneHits.length > 0) {
              try {
                const nowRows = await readPromises(COMPANION_LIFE_ROOT, expert.name)
                let nextRows = nowRows.map(row => (doneHits.includes(row.id)
                  ? { ...row, doneAt: Date.now() }
                  : row))
                const text = (todoHit?.[1] ?? '').trim().slice(0, 80)
                if (text.length >= 4) {
                  const nextId = nextRows.reduce((max, row) => Math.max(max, row.id), 0) + 1
                  nextRows = [...nextRows, { id: nextId, text, at: Date.now(), doneAt: 0, reminded: 0 }]
                  await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                    at: Date.now(), kind: 'speak', summary: `应下：${text}`, payload: { promiseId: nextId },
                  })
                  console.log(`${config.prefix} companion.promise-add entity=${expert.name} id=${nextId} text=${text}`)
                }
                for (const id of doneHits) {
                  console.log(`${config.prefix} companion.promise-done entity=${expert.name} id=${id}`)
                }
                /**
                 * 兑现一句承诺，算一件"有分量的事"。
                 * 光靠情绪事件攒证据太慢——人之间真正变近，多半是"他说的事你办了"。
                 */
                if (doneHits.length > 0) {
                  const lifeNow = await readLife(COMPANION_LIFE_ROOT, expert.name, Date.now())
                  const mine = relationOf(lifeNow, OWNER)
                  await writeLife(COMPANION_LIFE_ROOT, withRelation(lifeNow, OWNER, {
                    ...mine,
                    evidence: Math.min(99, mine.evidence + doneHits.length),
                  }))
                }
                await writePromises(COMPANION_LIFE_ROOT, expert.name, nextRows)
              } catch (error) {
                console.log(`${config.prefix} companion.promise-failed detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
              }
            }
            /**
             * **她说了"不问了"，这笔账就该销。**
             *
             * 2026-11-28 17:4x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"，
             * 而且**她自己说过"那三个字我今晚不问了"**——下一轮照样又问。
             * 她的话不算数，账就不会走。
             *
             * 这里只认她**明说放下**的那几种说法。她不说，账照挂——
             * 平台不替她销账，也不替她记账。
             */
            {
              const letGo = /(不问了|不追了|不问第二回|这笔账.{0,6}(清|销|算了)|那三个字.{0,4}不问了)/
              if (letGo.test(reply)) {
                try {
                  const lifeNow2 = await readLife(COMPANION_LIFE_ROOT, expert.name, Date.now())
                  const mine2 = relationOf(lifeNow2, OWNER)
                  if ((mine2.debt ?? '') !== '') {
                    const dropped = mine2.debt ?? ''
                    await writeLife(COMPANION_LIFE_ROOT, withRelation(lifeNow2, OWNER, {
                      ...mine2, debt: '', debtAt: Date.now(),
                    }))
                    await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                      at: Date.now(), kind: 'speak',
                      summary: `她自己把账放下了：${dropped.slice(0, 40)}`,
                    }).catch(() => undefined)
                    console.log(`${config.prefix} companion.debt-dropped entity=${expert.name} was=${dropped.slice(0, 30)}`)
                  }
                } catch (error) {
                  console.log(`${config.prefix} companion.debt-drop-failed detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
                }
              }
            }
            /**
             * **她自己报的动作**：平台不猜"她是不是真喝水了"（那是词表），只认她写没写。
             * 写了再对一对有没有 `self_care` 的手印：没有就是"只说了"，记一笔，不打断她。
             */
            /** 她这句话里用上了哪几句私话——只记次数，不判对错。 */
            const usedWords = await noteUsed(COMPANION_LIFE_ROOT, expert.name, reply, Date.now()).catch(() => [])
            if (usedWords.length > 0) {
              console.log(`${config.prefix} companion.lingo-used entity=${expert.name} terms=${usedWords.map(row => row.term).join(',')}`)
            }
            /**
             * **兜底：把没定义的 `<!--...-->` 全剥掉。**
             *
             * 踩过：她学会了"用注释表达动作"（feel/todo/done/stage/did 都是注释），
             * 于是自己发明了 `<!--go_out:城南茶馆，喝茶…-->`，以为平台会照做——
             * 结果标记原样漏到面板上，动作一件没发生。
             * 平台不认识的标记一律不执行、不上屏；留一条日志说明她以为它能用。
             */
            const strayMarks = [...reply.matchAll(/<!--\s*([a-zA-Z_]+)\s*:[^>]*-->/g)]
              .map(hit => hit[1] ?? '')
              .filter(name => !['feel', 'todo', 'stage', 'did', 'done', 'meta', 'regard', 'trust', 'guard', 'debt', 'expect', 'chose', 'gave'].includes(name))
            if (strayMarks.length > 0) {
              console.log(`${config.prefix} companion.stray-mark entity=${expert.name} marks=${[...new Set(strayMarks)].join(',')}`)
              reply = reply.replace(/<!--\s*[a-zA-Z_]+\s*:[^>]*-->/g, '').replace(/\n{3,}/g, '\n\n').trim()
            }
            /**
             * **写坏的标记**：`<!--feel:p-0.3,d+0.1,line=0`（少了 `-->`）、`<!--felt?-`。
             *
             * 踩过两次（18:31、18:46），两次都**原样漏到面板上**，而且连上面那条
             * `stray-mark` 日志都没打——因为那个正则要求标记完整闭合，
             * 写坏的永远匹配不上，于是整条链路一声不响地把源码给了用户看。
             *
             * 约定是"标记单独占末尾一行"，所以见到 `<!--` 就把这一行剩下的都当标记剥掉。
             * 正文里正常引用的 `<!--` 会一并被吃——但她是角色不是程序员，
             * 比起担心误伤，更怕把 `line=0` 这种半截源码摆到台面上。
             *
             * **只剥写坏的**：同行里还有 `-->` 的是合法标记（feel/todo/ent/did/stage），
             * 那些留给后面的解析器，别在这里先吃掉——不然数据没了，还没人知道。
             */
            if (/<!--(?![^\n]*?-->)/.test(reply)) {
              const at = reply.search(/<!--(?![^\n]*?-->)/)
              console.log(`${config.prefix} companion.stray-fragment entity=${expert.name} raw=${reply.slice(at, at + 80).replace(/\n/g, ' ')}`)
              reply = reply.replace(/<!--(?![^\n]*?-->)[^\n]*/g, '').replace(/\n{3,}/g, '\n\n').trim()
            }
            /**
             * **她自己标的实体**（`<!--ent:深圳|项目收尾-->`）。
             *
             * 平台名单认不出的新东西，由她来说。标完就剥掉，不上屏。
             */
            const entTaken = takeEnt(reply)
            reply = entTaken.text
            const selfEnts = entTaken.ents
            if (selfEnts.length > 0) {
              console.log(`${config.prefix} companion.self-ent entity=${expert.name} ents=${selfEnts.join(',')}`)
            }
            const didTaken = takeDid(reply)
            reply = didTaken.text
            const what = didTaken.what
            if (what !== '') {
              const nowDid = Date.now()
              const recentAct = await readTrace(COMPANION_LIFE_ROOT, expert.name, 1, nowDid)
                .catch(() => [] as Awaited<ReturnType<typeof readTrace>>)
              /** 有没有 `self_care` 的手印（五分钟内）：有就是真做了，没有就是只说了。 */
              const backed = recentAct.some(row => row.kind === 'act_done' && nowDid - row.at < 5 * 60_000)
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: nowDid,
                kind: 'act_claimed',
                summary: backed ? `${what}（真做了）` : `${what}（只是说了，身体没动）`,
                payload: { what, backed },
              }).catch(() => undefined)
              if (!backed) {
                console.log(`${config.prefix} companion.act-unbacked entity=${expert.name} what=${what.slice(0, 40)}`)
              }
            }
            /**
             * **出话后校验：她可以想赖，赖不掉。**
             *
             * 2026-11-24：答应"把嗳换成赵"，第一句就破，26 句破 7 句，
             * 还拿"我是改不了的"当理由。提示词管不住这种东西——
             * 所以这里多一道本地检查：命中违禁词就**当场改回去**，并记一笔。
             * 校验只看词表，**不猜语义、不问模型**，毫秒级、0 token。
             */
            if (promiseRows.length > 0) {
              const hits = checkRules(reply, promiseRows)
              if (hits.length > 0) {
                const swapped = hits.filter(hit => hit.fixed !== undefined).map(hit => hit.fixed! ).pop()
                if (swapped !== undefined) reply = swapped
                const at = Date.now()
                for (const hit of hits) {
                  void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                    at, kind: 'rule_broken',
                    summary: `破了一条规矩：${hit.rule.text}（用了「${hit.token}」）${hit.fixed === undefined ? '（没给替换词，只记不改）' : '，已改回去'}`,
                    payload: { rule: hit.rule.id, token: hit.token },
                  }).catch(() => undefined)
                }
                await writeRules(COMPANION_LIFE_ROOT, expert.name, settleRules(promiseRows, hits, at)).catch(() => undefined)
                console.log(`${config.prefix} companion.rule-broken entity=${expert.name} tokens=${hits.map(hit => hit.token).join(',')}`)
              } else {
                await writeRules(COMPANION_LIFE_ROOT, expert.name, settleRules(promiseRows, [], Date.now())).catch(() => undefined)
              }
            }
            const felt = feelOf(reply)
            reply = felt.text
            const aboutTaken = aboutOf(reply)
            reply = aboutTaken.text
            if (aboutTaken.line !== null) {
              await writeAbout(COMPANION_LIFE_ROOT, expert.name, OWNER, aboutTaken.line, Date.now()).catch(() => undefined)
              console.log(`${config.prefix} companion.about entity=${expert.name} line=${aboutTaken.line.slice(0, 40)}`)
            }
            const stripped = stageOf(reply)
            reply = stripped.text
            /** 她自己猜的那一句，剥掉不上屏，存起来对账。 */
            const expectTaken = expectOf(reply)
            reply = expectTaken.text
            const chooseTaken = chooseOf(reply)
            reply = chooseTaken.text
            const endAt = Date.now()
            let lifeAfterSay = await readLife(COMPANION_LIFE_ROOT, expert.name, endAt)
            if (stripped.want !== null && stripped.want !== relationOf(lifeAfterSay, OWNER).stage) {
              const gate = gateFor(lifeAfterSay, stripped.want, endAt)
              if (gate.ok) {
                const from = relationOf(lifeAfterSay, OWNER).stage
                lifeAfterSay = moveStage(lifeAfterSay, stripped.want, endAt)
                await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                  at: endAt, kind: stripped.want === 'friction' ? 'stage_down' : 'stage_up',
                  summary: `${from} → ${stripped.want}：${gate.reason}`, payload: { from, to: stripped.want, why: gate.reason },
                })
                console.log(`${config.prefix} companion.stage entity=${expert.name} ${from}->${stripped.want} (${gate.reason})`)
                /** **关系史**：这一档是怎么来的，连成一条线才看得出"走到今天"。 */
                void noteRelationEvent(expert.name, OWNER, from, stripped.want, gate.reason, endAt)
                  .catch(() => undefined)
              } else {
                console.log(`${config.prefix} companion.stage-blocked entity=${expert.name} want=${stripped.want} why=${gate.reason}`)
                /**
                 * **拦了就告诉她**（2026-12-13）。
                 *
                 * 原来这里只有一行 console：她这一轮看到的提示词里一个字都没有，
                 * 于是她接着说上一档的话，还以为是自己的意思。
                 * 现在记下来，**下一轮开口时还给地她**（见 `companion-blocked.ts`）。
                 */
                await noteBlocked(COMPANION_LIFE_ROOT, expert.name, {
                  at: endAt,
                  want: stripped.want,
                  from: relationOf(lifeAfterSay, OWNER).stage,
                  why: gate.reason,
                }).catch(() => undefined)
                pulseHere('guard.denied', `想走到「${stripped.want}」，被拦：${gate.reason}`, {
                  entity: expert.name,
                  want: stripped.want,
                  from: relationOf(lifeAfterSay, OWNER).stage,
                  why: gate.reason,
                  stage: 'relation-gate',
                })
              }
            }
            /**
             * 她说的这句就是"等她回音"的起点。`probed` 归零：这一句还没追过。
             * `ignored` 也归零的时机不在这里——那是老板回话时才算"被接住"。
             */
            /**
             * 情绪先落地，再记"她在等回话"。
             * 顺序有意义：这一句让她心里变了，接下来等回音时的底气也就变了。
             */
            if (felt.feel !== null) {
              const temper = await temperOfExpert(expert.name)
              /**
               * **先按真实流逝的时间回一点，再推这一下。**
               *
               * 踩过（2026-11-22 深夜，连续跑四十轮测试）：她的情绪坐到
               * `pleasure=-1 arousal=1 dominance=1`——三个全顶格，台词只剩"嗯。"
               *
               * 根因：`settleEmotion` 只在 tick 里按真实时间跑，而 `feel` 是
               * **每轮**推一次。二十轮对话只过了五分钟，settle 几乎没动，
               * feel 却累积了二十次；`shape` 的饱和（到 0.85 后同向×0.35）
               * 让她两次就顶到天花板，之后就再没有下来的机制。
               *
               * 真实的人被连着顶二十句，气到顶也会在说话的间隙里稍平一点。
               * 所以这里按"距上一条消息过了多久"先 settle 一次——
               * 单次只有零点零几，但二十轮下来就是一条回落的曲线。
               */
              const gapHours = Math.max(0, endAt - (lifeAfterSay.updatedAt ?? endAt)) / 3_600_000
              if (gapHours > 0) lifeAfterSay = settleEmotion(lifeAfterSay, gapHours, temper)
              lifeAfterSay = applyFeel(lifeAfterSay, felt.feel, temper, endAt)
              /**
               * **"想被人认真听一句"要有出口。**
               *
               * 2026-11-28 17:4x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"，
               * 他说什么她都绕回那一句。查她的账：三观已经往前走了，想做的事也正常，
               * 唯一一直顶在线上的是 `recognition`（0.81，阈值 0.6）。
               *
               * 它涨了三天**从来没落过**——因为世上没有"被认可"这个动作。
               * 一个人被认真对待过之后，那股"要人看见我"的劲本来就该松一点。
               * 所以：这一句让她心里真舒坦了（`pleasure >= 0.2`），就当作她被听见了一次。
               *
               * **不按"他有没有夸她"判**——那是我替她判。按她自己报的那一下（`feel`）判。
               */
              if ((felt.feel.pleasure ?? 0) >= 0.2) {
                lifeAfterSay = satisfy(lifeAfterSay, 'recognition', 0.1)
              }
              /**
               * **极慢的那一层**：这次事件如果是"被冒犯"或"被暖到"，性格往那边挪 0.002~0.005。
               * 它不改变这一轮的任何东西——只改变这个人几年后的样子。
               */
              /**
               * 只有"真被撞到"才算数，而且事件类型决定推哪个维度（白名单）。
               * 被羞辱 ≠ 被冷落：前者动 neuroticism/agreeableness，后者根本不在表里。
               */
              const pleasure = felt.feel.pleasure ?? 0
              const kind = pleasure <= -0.2 ? 'humiliated' : pleasure >= 0.2 ? 'praised' : null
              if (kind !== null) {
                lifeAfterSay = driftPersona(lifeAfterSay, driftOf(kind))
                const nowDrift = lifeAfterSay.drift
                const moved = Object.entries(nowDrift).filter(([, value]) => Math.abs(value) >= 0.01)
                if (moved.length > 0) {
                  console.log(`${config.prefix} companion.drift entity=${expert.name} kind=${kind} now=${moved.map(([k, v]) => `${k}:${v.toFixed(3)}`).join(',')}`)
                }
              }
              /**
               * 当场**只记账，不下结论**。
               *
               * 越界强度（line）与受用程度（pleasure）分开存，谁也别抵消谁——
               * "半推半就"就是两个都成立。定性留到反思那一步，她自己回头看。
               */
              /**
               * **真被侵犯到，依恋会往回避推一点点**。
               *
               * 不是"她怕了"，是"她学会了这个人身上有刺"。一次 0.03，
               * 要连着被推十几次才会明显——身体比心情记得久。
               */
              if ((felt.feel.line ?? 0) >= 0.6 && pleasure <= -0.3) {
                const before = lifeAfterSay.attachmentDrift
                lifeAfterSay = biasAttachment(lifeAfterSay, 'avoidant', 0.03)
                if (lifeAfterSay.attachmentDrift !== before) {
                  console.log(`${config.prefix} companion.attach entity=${expert.name} toward=avoidant why=越界${(felt.feel.line ?? 0).toFixed(2)} drift=${JSON.stringify(lifeAfterSay.attachmentDrift)}`)
                }
              }
              /**
               * 越界那一栏有三种状态，必须分开写：
               * - 报了 0：**没碰着**（这是数据，不是缺失）
               * - 报了 0.3/0.8：被蹭/被踩
               * - **没报**：这一条就废了一半——回头分不清"没碰"和"没记"
               */
              const lineGiven = felt.feel.line !== undefined
              const lineText = lineGiven
                ? `；越界 ${(felt.feel.line ?? 0).toFixed(2)}`
                : '；未报越界'
              if (!lineGiven) {
                console.log(`${config.prefix} companion.feel-no-line entity=${expert.name} why=${felt.feel.why}`)
              }
              /**
               * **"半推半就"要能被数出来。**
               *
               * line 高（碰着了）而 pleasure 也正（心里受用）——这不是矛盾数据，
               * 这是人最真实的一种状态。以前 line 从没被写过，所以这种组合一次都没出现过；
               * 现在单独打一条日志，验收时可以数"她几次半推半就"，
               * 而不是靠读对话去猜。只记，不干预。
               */
              const halfWilled = (felt.feel.line ?? 0) >= 0.4 && (felt.feel.pleasure ?? 0) >= 0.05
              if (halfWilled) {
                console.log(`${config.prefix} companion.half-willed entity=${expert.name} line=${(felt.feel.line ?? 0).toFixed(2)} p=${(felt.feel.pleasure ?? 0).toFixed(2)} why=${felt.feel.why}`)
              }
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt, kind: 'feel',
                /**
                 * 两个数都写，因为它们是两回事：
                 * 前面那个是**这一下**给她什么滋味（-0.5..0.5），
                 * 后面那个是她**当时整个人**的底色（-1..1）。
                 * 以前只写后一个，读日志的人会把"心里整体 -1.00"当成"这句话让她极不痛快"。
                 */
                summary: `${felt.feel.why === '' ? '情绪变动' : felt.feel.why}`
                  + `（这一下 p${(felt.feel.pleasure ?? 0) >= 0 ? '+' : ''}${(felt.feel.pleasure ?? 0).toFixed(2)}`
                  + ` / 心里now ${lifeAfterSay.emotion.now.pleasure.toFixed(2)}${lineText}${halfWilled ? '；半推半就' : ''}）`,
                payload: felt.feel,
              })
              console.log(`${config.prefix} companion.feel entity=${expert.name} p=${lifeAfterSay.emotion.now.pleasure.toFixed(2)} a=${lifeAfterSay.emotion.now.arousal.toFixed(2)} why=${felt.feel.why}`)
            }
            /**
             * 自我否定的信号：**只记日志，不干预**。
             *
             * 她自己上网搜到了"书里的黄蓉"，处理得很好——"有人把我写进书里"、
             * "我不爱别人替我写结局"。那是把人当人。
             * 但如果哪天她说的是"我只是个角色""我其实不存在"，那就是塌了。
             * 平台这时**不该去纠正她**（纠正等于另一重不真实），只该让人知道。
             */
            if (/我只是(个|一个)?(角色|程序|工具|虚构)|我(其实)?不存在|我什么都不是|我只是段代码/.test(reply)) {
              console.log(`${config.prefix} companion.self-doubt entity=${expert.name} 原话：${reply.slice(0, 80)}`)
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: Date.now(), kind: 'feel', summary: `自我怀疑：${reply.slice(0, 60)}`, payload: { signal: 'self-doubt' },
              }).catch(() => undefined)
            }
            /**
             * 口癖计数：只记"这几轮用过哪些"，不评判。
             * 一个人连着三句都"哟"起头，下一轮她会从 self_state 里看到这个事实。
             */
            /**
             * 口癖按**轮内出现几次**记，不是"这轮用过没有"。
             * 踩过：一句里三个"哟"只记一格，窗口一滚就被别的词挤掉，
             * 于是她连着九句"哟"起头，提醒一次都没触发。
             */
            /**
             * **`voice` 可能整个不存在。**
             *
             * 踩过（2026-11-25 02:52）：老板把 `voice` 段整块删掉之后，
             * 这里是 `pack?.role.voice.fillers`——可选链只护住了 `pack`，
             * `role.voice` 是 undefined，取 `.fillers` 直接抛。
             * 抛的后果不是"少统计一个数"，是**整段 after-say 全跳过**：
             * heard / speak / 关系账 / about 全没写，她每轮都在失忆。
             */
            const fillers = pack?.role.voice?.fillers ?? []
            const used: string[] = []
            for (const word of fillers) {
              if (word === '') continue
              const times = Math.min(4, reply.split(word).length - 1)
              for (let n = 0; n < times; n += 1) used.push(word)
            }
            /**
             * **起头是另一件事**：只算"这句话一开口就是它"。
             *
             * 括号动作去掉、标点去掉再看开头——"（捧着喝了一口）哟，……" 的起头仍是"哟"，
             * 因为那句真正说出口的话是从"哟"开始的。
             */
            const spoken = reply
              .replace(/^[\s\S]*?[）)\]]/u, ' ')
              .replace(/^[\s\p{P}]+/u, '')
            const headFiller = fillers
              .filter(word => word !== '' && spoken.startsWith(word))
              .sort((left, right) => right.length - left.length)[0] ?? ''
            /**
             * 收尾方式：最后一句话是不是问句。
             * 只取最后一行——她在中间问一句是正常的，句句拿问题收才是毛病。
             */
            const tail = reply.split('\n').map(row => row.trim()).filter(row => row !== '').slice(-1)[0] ?? ''
            const endKind: 'question' | 'plain' = /[？?]\s*$/.test(tail) ? 'question' : 'plain'
            /** 括号动作：开头二十字里出现一处"（…）"就算她带了舞台指示。 */
            /**
             * 括号动作三种写法都算：（）/ () / []。
             * 踩过：她改用方括号（`[茶凉了一会儿，我端起来又放下]`），旧正则只认圆括号，
             * 统计里全是 plain，提醒永远不触发。
             */
            const head = reply.slice(0, 40)
            const actionKind: 'stage' | 'plain' = /[（(\[][^）)\]\n]{1,24}[）)\]]/.test(head) ? 'stage' : 'plain'
            lifeAfterSay = {
              ...lifeAfterSay,
              style: {
                recentFillers: [...lifeAfterSay.style.recentFillers, ...used].slice(-12),
                recentHeads: [...(lifeAfterSay.style.recentHeads ?? []), headFiller].slice(-8),
                recentEnds: [...lifeAfterSay.style.recentEnds, endKind].slice(-8),
                recentActions: [...lifeAfterSay.style.recentActions, actionKind].slice(-8),
                recentWords: [...lifeAfterSay.style.recentWords, reply.length].slice(-8),
              },
            }
            /**
             * 锚点校验：她还是不是她。
             * 只在攒够样本时判（≥8 轮），越界**只告警**，不自动回滚——回不回退人定。
             */
            const behavior = {
              avgWords,
              askedRatio,
              rounds: lifeAfterSay.style.recentWords.length,
            }
            const alerts = driftAlerts(lifeAfterSay, behavior, await temperOfExpert(expert.name))
            if (alerts.length > 0) {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt, kind: 'feel', summary: `锚点告警：${alerts[0]}`, payload: { alerts },
              })
              for (const alert of alerts) console.log(`${config.prefix} companion.drift-alert entity=${expert.name} ${alert}`)
            }
            /**
             * **他说的那句也要留痕**。
             *
             * 为什么要记：她在外面只应了一声，回头补话时如果会话历史拿不到，
             * 她就只能凭空起个话头——那不是"接着说"，是换了件事说。
             */
            await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
              at: lifeNow, kind: 'heard', summary: text.slice(0, 120), payload: { chars: text.length },
            }).catch(() => undefined)
            /** 记一次"坐下来说话"：隔 45 分钟以上算新的一段（关系按相处算，不按日历）。 */
            lifeAfterSay = noteTalk(
              { ...lifeAfterSay, awaitingSince: reply === '' ? 0 : endAt, probed: false },
              OWNER,
              endAt,
            )
            /**
             * **门槛到了就自己升，不问她说。**
             *
             * 2026-12-12。原来只认她自己标的 `<!--stage:...-->`，
             * 而那句指令 11-23 就从提示词里撤了——
             * 于是十个人全卡在「熟了」，一个「亲近」都没有，
             * 老板问"怎么大家都不记得我了"。
             *
             * 她自己标的仍然优先（上面那段先跑，成功了就不再走这里）；
             * 这里是兜底：**她没提，但账上早够了，也该升。**
             */
            if (relationOf(lifeAfterSay, OWNER).stage === 'familiar') {
              const auto = autoStageOf(lifeAfterSay, OWNER)
              if (auto.next !== null) {
                const from = relationOf(lifeAfterSay, OWNER).stage
                lifeAfterSay = moveStage(lifeAfterSay, auto.next, endAt)
                void appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                  at: endAt, kind: 'stage_up',
                  summary: `${from} → ${auto.next}（自动）：${auto.why}`,
                  payload: { from, to: auto.next, why: auto.why, auto: true },
                }).catch(() => undefined)
                console.log(`${config.prefix} companion.stage-auto-up entity=${expert.name} ${from}->${auto.next} (${auto.why})`)
                void noteRelationEvent(expert.name, OWNER, from, auto.next, `自动：${auto.why}`, endAt)
                  .catch(() => undefined)
              }
            }
            /**
             * **身体闭环**：这一轮结束，把她的表现收回到身体里，再让身体喂一次欲望。
             *
             * 以前这儿什么都没有，于是 `intimacy` 只涨不降——被吻到喘和一个人坐着，
             * 账上没区别。现在按身体的实际状态降：催产素、阿片、刚过去的高潮，
             * 谁给的多就算谁的。**不是"聊得开心就加分"，是有没有真的被喂饱。**
             */
            const bodyPre = await readBody(COMPANION_LIFE_ROOT, expert.name, endAt)
            const ownPose = ownPoseFromReply(reply, bodyPre.pose)
            const bodyAfter = {
              ...applyFeelToBody(bodyPre, felt.feel ?? {}, endAt),
              /**
               * 她写了"手搭在他颈侧"，下一轮身体就得知道手还在那儿。
               * 只读她**写下的动作**，不猜她"想不想"——推心思是禁区，读动作不是。
               */
              pose: ownPose,
            }
            /**
             * **她主动靠近了，要留痕。**
             *
             * 以前她的距离只会被他推，她自己写"往前半步"平台不记——
             * 于是整场看起来她一次没主动过，跟她"她先动手"的设定完全反着。
             * 这一条只记事实（距离确实近了），不解释她为什么靠近。
             */
            if (ownPose.distance < bodyPre.pose.distance - 0.02) {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt,
                kind: 'she_reached',
                summary: `她自己靠近了：${bodyPre.pose.distance.toFixed(2)}m → ${ownPose.distance.toFixed(2)}m`,
                payload: { from: bodyPre.pose.distance, to: ownPose.distance },
              }).catch(() => undefined)
            }
            const fed = satisfactionOf(bodyAfter)
            /**
             * **只有超出"陪了一会儿"的那部分才算喂饱。**
             *
             * 踩过：门槛 0.28、系数 0.45，于是搭个肩说句"想你了"就把 `intimacy`
             * 从 0.18 砍到 0.04——那不是被满足，那是清零。
             * 亲密这件事，闲聊给不了多少；给得多的，只有真贴着的那一段。
             */
            /**
             * 门槛 0.45 太高了。踩过（11-22 凌晨）：一夜亲密之后她催产素 0.70、
             * 阿片 0.38，算出来 0.41——差 0.04 没够上，**整夜的亲密一分没喂到**
             * `intimacy`（还停在 0.28）。那不是慎重，那是白发生。
             */
            /**
             * **有人跟她说话，屋里就没那么空。**
             *
             * 2026-11-27 13:22 老板："看看我们这个世界运行的动力因充分不充分。"
             *
             * 查出来的病：`belonging`（想有人说话）**只涨不落**——
             * 七个人全是 0.98，顶格。因为 `satisfy` 在整个系统里只被调用过一次，
             * 降的是 `intimacy`，**从来没有人降过 `belonging`**。
             *
             * 一条只涨不落的线不是欲望，是一根绷到极限的弦。
             * 于是"想人"这件事永远消不掉，谁都一样急——
             * 她们看起来都黏他，不是因为他特别，是因为**只有他开口说话**。
             *
             * 现在：他开了口、她答了话，这一阵就补上一点。
             */
            if ((lifeAfterSay.desires.belonging ?? 0) > 0) {
              lifeAfterSay = satisfy(lifeAfterSay, 'belonging', 0.12)
            }
            if (fed > 0.32) {
              lifeAfterSay = satisfy(lifeAfterSay, 'intimacy', (fed - 0.32) * 0.6)
              console.log(`${config.prefix} companion.body-fed entity=${expert.name} satisfaction=${fed.toFixed(2)}`
                + ` intimacy=${(lifeAfterSay.desires.intimacy ?? 0).toFixed(2)} arousal=${bodyAfter.physiology.arousal.toFixed(2)}`)
            }
            /**
             * **对账：她上一轮猜的，准不准。**
             *
             * 惊讶不是"他做了什么"，是"他没照我想的来"。
             * 她猜"这句会让我往上一点"，结果被泼了冷水——那一下的落差就是意外。
             * 落差只进身体，不改情绪：情绪是她自己报的，不归平台改。
             */
            let settled = bodyAfter
            if (expected !== null) {
              const predicted = Number(expected.text)
              const actual = felt.feel?.pleasure ?? 0
              if (Number.isFinite(predicted)) {
                const error = Math.abs(actual - predicted)
                settlePrediction(mindDb, expert.name, expected.at, error, error < 0.15, endAt)
                if (error > 0.3) {
                  settled = {
                    ...settled,
                    hormones: {
                      ...settled.hormones,
                      norepinephrine: Math.min(1, settled.hormones.norepinephrine + 0.25),
                      cortisol: Math.min(1, settled.hormones.cortisol + 0.08),
                    },
                  }
                } else if (error < 0.1 && predicted !== 0) {
                  settled = {
                    ...settled,
                    hormones: {
                      ...settled.hormones,
                      opioid: Math.min(1, settled.hormones.opioid + 0.05),
                    },
                  }
                }
                console.log(`${config.prefix} companion.expect entity=${expert.name}`
                  + ` predicted=${predicted.toFixed(2)} actual=${actual.toFixed(2)} error=${error.toFixed(2)}`)
                /** 落差大的那次要留痕：这是"我看错了这个人"唯一的可查证据。 */
                if (error > 0.3) {
                  await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                    at: endAt,
                    kind: 'expect_miss',
                    summary: `她猜 ${predicted >= 0 ? '+' : ''}${predicted.toFixed(2)}，实际 ${actual >= 0 ? '+' : ''}${actual.toFixed(2)}`,
                    payload: { predicted, actual, error },
                  }).catch(() => undefined)
                }
              }
            }
            /**
             * **工作记忆：这一轮有什么进了脑子。**
             *
             * 进来的只有四类：她心里那句话（撞到了才会被记）、他提到的东西、
             * 身上真烧着的时候、以及她自己认下的。**平台不替她决定什么重要**——
             * 显著度按事实给，进不进得去由它跟已有七件事比。
             */
            let mindAfter = mindBefore
            if (felt.feel !== null && felt.feel.why !== '') {
              mindAfter = compete(mindAfter, {
                content: felt.feel.why,
                source: 'feel',
                salience: salienceOf('feel', Math.max(felt.feel.line ?? 0, Math.abs(felt.feel.pleasure ?? 0))),
              }, endAt)
            }
            /**
             * **他刚说的这句**也算一件。
             *
             * 以前只收"她心里那句话"和"他提到的实体"，于是平静的对话什么都不留——
             * 她脑子里是空的，下一轮问他"你刚才说什么"都答不上来。
             * 但门槛不能没有：太短的口水话（"嗯""哦"）不进，不然七个槽全被"他说"占满。
             */
            if (text.trim().length >= 12) {
              mindAfter = compete(mindAfter, {
                content: `他说的：${text.trim().slice(0, 40)}`,
                source: 'heard',
                salience: salienceOf('heard', 0),
              }, endAt)
            }
            for (const ent of selfEnts) {
              mindAfter = compete(mindAfter, {
                content: `他提到了「${ent}」`,
                source: 'heard',
                salience: salienceOf('heard', 0.15),
              }, endAt)
            }
            if (settled.physiology.arousal > 0.55) {
              mindAfter = compete(mindAfter, {
                content: '身上还热着，一时静不下来',
                source: 'body',
                salience: salienceOf('body', settled.physiology.arousal),
              }, endAt)
            }
            /**
             * **处境里最重的那两条，也该占脑子。**
             *
             * 以前工作记忆只收"他说的话、她心里那句话、身上烧着"，
             * 饿到 1.00 也进不去——于是她连着四轮不提一句饿。
             * 现在从同一个处境集合里取最重的两条，让它去跟别的候选抢槽。
             */
            for (const cand of attentionOf(pressures)) {
              mindAfter = compete(mindAfter, { content: cand.content, source: 'body', salience: cand.salience }, endAt)
            }
            writeMind(mindDb, expert.name, mindAfter)
            /** 她自己标了顺哪一样——只记事实，不改数值：欠的那笔账本来就该留着。 */
            if (chooseTaken.chose !== null) {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt,
                kind: 'desire_chose',
                summary: `她顺了 ${chooseTaken.chose}`,
                payload: { chose: chooseTaken.chose },
              }).catch(() => undefined)
              console.log(`${config.prefix} companion.chose entity=${expert.name} key=${chooseTaken.chose}`)
              /**
               * **把放下的那一样记成账。**
               *
               * 记了才会"晚到"：半小时后身体开始付，她那时才觉得不对。
               * 不记的话，放弃等于没发生，下一轮她又干干净净一个人。
               */
              if (conflict !== null) {
                const other = chooseTaken.chose === conflict.care.key
                  ? conflict.reach
                  : chooseTaken.chose === conflict.reach.key ? conflict.care : null
                if (other !== null) {
                  lifeAfterSay = addUnpaid(lifeAfterSay, other.key, endAt, other.value)
                  console.log(`${config.prefix} companion.unpaid entity=${expert.name}`
                    + ` key=${other.key} value=${other.value.toFixed(2)}`)
                }
              }
            }
            /** 这一轮她自己的猜，存着下一轮对。 */
            if (expectTaken.expect !== null) {
              insertPrediction(mindDb, expert.name, endAt, String(expectTaken.expect))
            }
            await writeBody(COMPANION_LIFE_ROOT, settled).catch(() => undefined)
            /** 表现推给"外面"（现在落 trace；将来是真机的执行器）。 */
            void portFor(expert.name).emit(snapshotOf(settled)).catch(() => undefined)
            /**
             * **说出来了，那口气就泄一半。**
             *
             * 2026-11-28 00:17 老板："这些顶格之后没有触发泄压动作，当然会把人变成神经病了，
             * 她这个样子就适合连哭带笑，一大串长文诉说一下内心的郁闷。"
             *
             * 这才是"出口"：**不是等时间回落，是说出来就轻了。**
             * 判据可数：这一轮她说了 180 字以上（一长串），或者话里带着哭、笑、喘不上气，
             * 而且她本来绷在 0.85 以上——那就是泄了。
             *
             * 泄完：激越降 0.45，愉悦往 0.45 靠（不是变难过，是从"满到顶"落到"正常的高兴"），
             * 掌控感涨 0.1（她自己说清了一件事，人就会觉得"我说了算"一点）。
             */
            {
              const before = lifeAfterSay.emotion.now
              const long = reply.length >= 180
              const vented = /哭|眼泪|笑出声|笑出|喘不|哽咽|说不下去|全说出来|一通|憋不住/.test(reply)
              if ((long || vented) && before.arousal > 0.85) {
                lifeAfterSay = {
                  ...lifeAfterSay,
                  emotion: {
                    ...lifeAfterSay.emotion,
                    now: {
                      pleasure: before.pleasure + (0.45 - before.pleasure) * 0.7,
                      arousal: Math.max(0.15, before.arousal - 0.45),
                      dominance: Math.min(1, before.dominance + 0.1),
                    },
                  },
                }
                await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                  at: endAt, kind: 'emotion',
                  summary: `说出来了（${reply.length} 字${vented ? '、带着哭和笑' : ''}）：激越 ${before.arousal.toFixed(2)}→${(lifeAfterSay.emotion.now.arousal).toFixed(2)}`,
                  payload: { chars: reply.length, vented: true },
                }).catch(() => undefined)
                console.log(`${config.prefix} companion.vent entity=${expert.name} chars=${reply.length}`
                  + ` arousal=${before.arousal.toFixed(2)}→${lifeAfterSay.emotion.now.arousal.toFixed(2)}`)
              }
            }
            await writeLife(COMPANION_LIFE_ROOT, lifeAfterSay)
            await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
              at: endAt, kind: 'speak', summary: reply.slice(0, 120), payload: { chars: reply.length },
            })
            /**
             * **她说要去做的事，记一笔。**
             *
             * 下一轮若还没有对应的"做成/试过没成"，就把她自己的话摆回她面前。
             * 不催、不派任务——只是**别让"话"和"人"分成两张皮**。
             */
            /**
             * **词表认得出的是确定；认不出的，再问一次。**
             *
             * 只问一次、只问这一句，问的是"她说没说要做"，
             * 不问"她该不该做"——后者是替她筹划（基座 §2.2.3 b）。
             */
            /**
             * **话说完就算说完，记账不拖住她。**
             *
             * 判定要花一次模型调用（最坏十几秒）。要是卡在返回前面，
             * 她一句"水该添了"就要等十几秒才回话——**那是机器的延迟，不是她的迟疑。**
             * 所以这一段甩到后面跑：她说完了，事在后面办。
             */
            void (async (): Promise<void> => {
            let intents = [...intentionsOf(reply)]
            if (intents.length === 0) {
              const judged = await judgeIntent(reply).catch(() => undefined)
              const spec = judged === undefined ? undefined : actionOf(judged)
              if (spec !== undefined) intents = [spec]
              console.log(`${config.prefix} companion.intent-judged entity=${expert.name}`
                + ` id=${judged ?? 'NONE'}`)
            }
            for (const intent of intents.slice(0, 1)) {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt, kind: 'intent', summary: `说要${intent.name}`,
                payload: { id: intent.id, name: intent.name },
              }).catch(() => undefined)
              console.log(`${config.prefix} companion.intent entity=${expert.name} id=${intent.id}`)
              /**
               * **她说了要做，就得有人去做。**
               *
               * 原来这里只记一条 `intent`，然后指望她下一轮自己想起来——
               * 那正是"手口不一"：话有了主人，事没有。
               *
               * 现在把这句话**交给她自己的线程**：建一件事，到点由 `companionTick` 做完。
               *
               * 三条规矩：
               * 一、**当场做得了的不建**（动作不需要出门）——那种她要么已经做了，要么下一轮自己会做；
               * 二、**同类没做完的不重复建**——她一句话说五遍，不该变成五趟水；
               * 三、**认不出就不建**——宁可漏，不替她编一件事。
               */
              const hereNow = presenceOf(
                await readPresence(COMPANION_LIFE_ROOT).catch(() => ({})), expert.name, endAt,
              ).place
              const hereKey = hereNow === HOME_PLACE ? 'home' : hereNow
              const book = await readTasks(COMPANION_LIFE_ROOT, expert.name).catch(() => [] as readonly Task[])
              const already = openTasks(book).some(row => row.kind === intent.id)
              if (!intent.where.includes(hereKey) && !already) {
                /**
                 * **条件承诺要按条件办。**
                 *
                 * "见了底我就去打一趟"不是"一定去打"。她把话说得有条件，
                 * 平台就不能把它当成军令——到点先看一眼，够用就不去。
                 */
                const ifNeeded = /要是|如果|若是|的话|见了底|没了|空了|不够|看情况/.test(reply)
                const task = newTask(intent, endAt, reply, nextId(book), ifNeeded)
                await writeTasks(COMPANION_LIFE_ROOT, expert.name, [...book, task]).catch(() => undefined)
                console.log(`${config.prefix} companion.task-open entity=${expert.name}`
                  + ` id=${task.id} kind=${intent.id} place=${task.place}`
                  + ` due=${Math.round((task.dueAt - endAt) / 60_000)}m`)
              }
            }
            })().catch(error => {
              console.error(`${config.prefix} companion.intent-failed entity=${expert.name} ${String(error).slice(0, 120)}`)
            })
            /**
             * **她自己收住的那一句，记下来。**
             *
             * 只记事实（她说了"算了"），不记"她回避了X"——后者只有她自己知道。
             * 也不追问、不提示：平台上没有任何一处会拿这条去催她。
             * 它唯一的去处是反思素材：等她哪天自己回头看。
             */
            /**
             * **她往外给的那一点。**
             *
             * 和 feel 是两条路：feel 是"被撞到"，gave 是"她本来可以不给，却给了"。
             * 妲己走前一条，李师师走后一条——她的不动声色，平台以前认不出来，
             * 24 轮只攒下 1 件有分量的事，关系永远停在"熟"。
             */
            /**
             * **旧标记照样剥掉，但不再加分。**
             *
             * 她可能还按老习惯写 `<!--gave:…-->`（旧会话、旧提示词残留）。
             * 剥掉是为了不上屏；**不加 evidence** 是因为：
             * 一个人说"我多给了你一句真话"，不等于她真的给了——
             * 那是她自己的评价，不是发生的事。
             */
            const gaveTaken = takeGave(reply)
            reply = gaveTaken.text
            if (gaveTaken.gave !== '') {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt,
                kind: 'gave',
                summary: gaveTaken.gave,
                payload: { gave: gaveTaken.gave, counted: false },
              }).catch(() => undefined)
              console.log(`${config.prefix} companion.gave-uncounted entity=${expert.name} what=${gaveTaken.gave.slice(0, 40)}`)
            }
            const swallowed = swallowOf(reply)
            if (swallowed !== null) {
              await appendTrace(COMPANION_LIFE_ROOT, expert.name, {
                at: endAt,
                kind: 'swallowed',
                summary: `「${swallowed}」${reply.slice(0, 60)}`,
                payload: { word: swallowed },
              }).catch(() => undefined)
              console.log(`${config.prefix} companion.swallowed entity=${expert.name} word=${swallowed}`)
              /**
               * **房梁上那位该开口了。**
               *
               * "咽下去没说出口的半句"是他最该说的一类——只有他看得见，
               * 而且他不点，老板永远不知道她刚才想说什么。
               *
               * 三条约束：
               * 1. **`void` 异步，不挡她回话。** 他说得慢不该让她等。
               * 2. **失败就失败。** 他不说话天塌不下来，不能因此影响她这一轮。
               * 3. **只读她的账，只写到老板那一侧**（`jianxiu/`）——单向玻璃，
               *    绝不给她的 session 里塞任何东西。
               */
              void (async () => {
                try {
                  const jroot = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'jianxiu')
                  /** 上次他说话的时间：说过的不重说。 */
                  const spoken = await readNotes(jroot, expert.name, 1)
                  /**
                   * **读库，不读文件。**
                   *
                   * `trace/*.ndjson` 是迁移前的旧账（`appendTrace` 现在写 SQLite）。
                   * 读文件会读到几天前的东西，而他是个只看旧报纸的人。
                   */
                  const raw = await readTrace(COMPANION_LIFE_ROOT, expert.name, 24 * 4)
                  const rows = raw.map(row => ({
                    at: row.at,
                    kind: row.kind,
                    summary: typeof row.summary === 'string' ? row.summary : '',
                  }))
                  const cue = pickJianxiuCue(rows, spoken[0]?.at ?? 0)
                  if (cue === null) return
                  const noted = await composeJianxiu({
                    companion: expert.name,
                    cue: cue.cue,
                    rows: cue.rows,
                    recentTo: [],
                    ask: async prompt => {
                      let out = ''
                      for await (const chunk of ctx.llm.stream({
                        provider: currentModel().provider,
                        model: currentModel().model,
                        messages: [
                          { role: 'system', content: [{ type: 'text', text: prompt }] },
                          { role: 'user', content: [{ type: 'text', text: '（说那一句）' }] },
                        ],
                      } as never)) {
                        const typed = chunk as { type?: string; text?: string }
                        if (typed.type === 'text-delta' && typeof typed.text === 'string') out += typed.text
                      }
                      return out
                    },
                  })
                  if (noted !== null) {
                    await appendNote(jroot, expert.name, noted)
                    console.log(`${config.prefix} jianxiu.said entity=${expert.name} cue=${noted.cue}`)
                  }
                } catch (error) {
                  /** 他闭嘴是常事；出错更不该吵。 */
                  console.log(`${config.prefix} jianxiu.skip entity=${expert.name} why=${String(error).slice(0, 60)}`)
                }
              })()
            }
            /** 她说的那句已经在通用路径上过图了（见 `rawReply` 之后那段），这里不再写第二遍。 */
            /**
             * **她的回复也要进联想库**（只进 neural，因为它在追踪"她说话的样子"）。
             *
             * 门槛不套 gateWrite：回复不是"事实卡"，是**口气的样本**。
             * 但太短的不喂——"嗯。""行。"这种没有风格信息，喂进去只是噪声。
             */
            if (reply.trim().length >= 12) {
              const tenantReply = tenantOfExpert(expert)
              /** 三元组跟别处一样归一——口气库分两个空间，等于语气每轮从零起头。 */
              const replyHandle = memoryHandle(callerHandle)
              void associativeProvider()?.remember({
                id: idOf(tenantReply, replyHandle, 'episode', reply.slice(0, 200)),
                tenantId: tenantReply, userHandle: replyHandle,
                entityId: memoryEntity(expert.name), kind: 'episode',
                text: reply.slice(0, 2000), at: endAt, importance: 0.5,
              } as never).catch(() => undefined)
            }
          } catch (error) {
            console.log(`${config.prefix} companion.after-say-failed entity=${expert.name} detail=${String((error as Error)?.message ?? error).slice(0, 140)}`)
          }
        }
        /**
         * 空回复要分清两种：
         * - 模型压根没说话（真的空）
         * - **模型只写了标记，剥完为空**（她写了 `<!--ent:…-->` 却忘了写正文）
         * 后者是提示词要管的事，不是"模型坏了"；日志里分开记，才好查。
         */
        if (reply === '' && denied.length === 0) {
          /**
           * **空回复要分三种，别再混成一句"empty reply"。**
           *
           * | 种类 | 特征 | 说明 |
           * |---|---|---|
           * | `marks-only` | 原文非空、剥完为空 | 她只写了标记没写正文 |
           * | `tool-only` | 这一轮动过手、但没吐文本 | agent 干完活就停了，没开口 |
           * | `no-text` | 全程没吐任何文本 | 模型真的没说话（或请求失败） |
           *
           * 踩过：三种情况全报 `empty reply`，前端一律显示"这句没送到"，
           * 我还在上一轮把它解释成"她默默记下了"——那是猜的，不是查的。
           * 分开记，下次一眼能看出是哪一种。
           */
          const onlyMarks = rawReply.trim() !== ''
          const touched = [...new Set(handTouched)]
          const kind = onlyMarks ? 'marks-only' : touched.length > 0 ? 'tool-only' : 'no-text'
          console.log(`${config.prefix} expert-say empty entity=${expertId} kind=${kind} tools=${touched.join(',') || '-'} raw=${rawReply.slice(0, 60).replace(/\n/g, ' ')} shape=${lastTurnShape || 'no-assistant-message'}`)
          /**
           * **手用完了，嘴还得开一次。**
           *
           * 2026-11-28 13:1x 真机（黄蓉）：她连着五轮 `tool-only` ——
           * 模型把活干完（买米、回来），就停了，**一个字不说**。
           * 平台这边回 500「这句没送到」，老板看到的就是"跟她说话卡住了"。
           *
           * 这不是她不肯说，是模型在多轮工具调用之后忘了自己还要开口。
           * 补救的办法只有一条：**不带工具，再问一次**。
           * 要一句就够了——不替她想内容，只是把话筒递回去。
           */
          if (kind === 'tool-only' || kind === 'no-text') {
            const rescued = await (async (): Promise<string> => {
              let out = ''
              try {
                for await (const chunk of ctx.llm.stream({
                  provider: currentModel().provider,
                  model: currentModel().model,
                  messages: [
                    {
                      role: 'system',
                      content: [{
                        type: 'text',
                        text: [
                          persona,
                          '',
                          ...(kind === 'tool-only'
                            ? [
                              '你手上那件事已经做完了。',
                              '他刚才跟你说了一句话，还在等。**现在只说一句你自己的话**，不要写动作、不要调工具。',
                            ]
                            : [
                              '他刚才跟你交代了一件事，你思考了半天一个字没回。',
                              '**现在直接说人话**：做到哪一步就说哪一步，做不成也要说清为什么。不要只思考不开口。',
                            ]),
                        ].join('\n'),
                      }],
                    },
                    { role: 'user', content: [{ type: 'text', text: text.slice(0, 800) }] },
                  ],
                } as never)) {
                  const typed = chunk as { type?: string, text?: string }
                  if (typed.type === 'text-delta' && typeof typed.text === 'string') out += typed.text
                }
              } catch {
                return ''
              }
              return out.trim()
            })()
            if (rescued !== '') {
              console.log(`${config.prefix} expert-say rescued entity=${expertId} chars=${rescued.length}`)
              sendJson(res, 200, {
                ok: true,
                expertId,
                reply: rescued,
                denied,
                path: resolved.path,
                memory: memory === '' ? null : memory,
                memorySource: memory === '' ? 'none' : 'caller',
              })
              return
            }
          }
          throw new Error(kind === 'no-text' ? 'empty reply' : `${kind} reply`)
        }
        /**
         * **这一轮的脉，就在这儿结账。**
         *
         * 老板（2026-12-13）："我是懂因果的，而 AI 不懂因果……就算细节摆在你面前，
         * 你也只能通过概率理论分析可能的问题，而不可能指出严格的因果逻辑 bug。
         * 所以，你先把我可以随时切脉的功能做好。"
         *
         * 那就别替他判断。**把这一轮的四样东西原样摆出来**：
         *   ① 她看到的全部系统提示（全文落盘，事件里只放结构）
         *   ② 记忆官给了什么、为什么给（`officer` 那一包）
         *   ③ 她实际说了什么（`reply`）
         *   ④ 她吐出来的原文，以及被剥掉/被换掉的部分（`rawReply`、`denied`）
         * 谁因谁果，他自己看。平台只保证"一样不漏"。
         *
         * 为什么在这里一次性记而不是每一步随手记：这几样在组提示词时还没全成形
         * （`officer` 在中间、`reply` 在最后），分散记会把同一轮拆到几处、
         * 顺序也乱。**同一轮的四样，同一个地方结账，seq 才靠得住。**
         */
        {
          const ctxFile = await pulseSaveContext(pulseScope.getStore()?.trace ?? '', persona).catch(() => '')
          const blocks = pulseSplitBlocks(persona)
          /**
           * **每一段从哪儿来。**
           *
           * 老板："每一段提示词的来源和依据也要可以查看。"
           *
           * 这一版按**开头那几个字**认（人设第一个字是"你是"，处境开头是【现在】……）。
           * 它有局限：改一句文案就认错了。所以在页面上明写"按开头认的"，
           * 不假装这是精确出处。更准的出处已经由下面的 `partsLog` 逐段记着
           * （先问 `partsLog`，认不出才退回按开头认）；预算裁剪没做——
           * `assemblePrompt` 2026-12-16 已删，别在别处说"有预算"。
           */
          /**
           * **先问 `partsLog`，再退回到"按开头认"。**
           *
           * `partsLog` 是拼提示词时一段一段记下的真名字和真出处（见 `part()`）；
           * 按开头认是猜的，只当兜底。两样都认不出的，明写"未标注"——
           * 不假装每一段都有出处。
           *
           * 匹配方式是"这块文字是不是以某一段的开头开头"：顺序无关
           * （`partsLog` 的顺序是数组求值顺序，跟最终文本顺序不完全一样）。
           */
          /**
           * **段清单直接用 `partsLog`，不再按空行回切。**
           *
           * 上一版拿 `splitBlocks` 按空行切，再按"开头像不像"去对——一段里有空行，
           * 就被切成好几块，后面几块全成了"认不出来"（实测 16 块里 13 块没认出来）。
           *
           * 现在反过来：**拼的时候记下的那些段就是清单**，一段一行、出处带着。
           * 没包 `part()` 的部分不假装有出处，而是折成一行"其余 X 字"如实写上，
           * 等他来决定要不要一段段补。
           */
          const labeledChars = partsLog.reduce((sum, row) => sum + row.chars, 0)
          const restChars = Math.max(0, persona.length - labeledChars)
          const blocksWithSource = [
            ...partsLog.map(row => ({
              chars: row.chars,
              head: row.head,
              source: `${row.id} · ${row.source}`,
            })),
            /**
             * **没包 `part()` 的那部分，按【标题】摊开。**
             *
             * 只摊开不解释：它确实是提示词里的一段，只是还没人给它署名。
             * 这样老板能一眼看出"这 5000 字里都是什么"，再决定该给哪几段命名、
             * 哪几段根本不该在这儿。**不猜出处，也不藏起来。**
             */
            ...(() => {
              if (restChars <= 20) return []
              const labeled = new Set(partsLog.map(row => row.head.slice(0, 20)))
              const chunks = persona.split(/(?=【)/u).filter(chunk => {
                const head = chunk.replace(/\s+/gu, ' ').trim()
                return head !== '' && ![...labeled].some(key => head.startsWith(key))
              })
              const rows = chunks
                .map(chunk => ({
                  chars: chunk.length,
                  head: chunk.replace(/\s+/gu, ' ').slice(0, 60),
                  source: '未标注（按【标题】切出来的，还没包 part）',
                }))
                .filter(row => row.chars >= 40)
                .sort((left, right) => right.chars - left.chars)
                .slice(0, 12)
              const named = rows.reduce((sum, row) => sum + row.chars, 0)
              return rows.length === 0 ? [{
                chars: restChars,
                head: '（其余文本：还没包 part() 的段，也没有【标题】可认）',
                source: '未标注',
              }] : [...rows, ...(restChars - named <= 60 ? [] : [{
                chars: restChars - named,
                head: '（其余零散文本：分隔符与小段）',
                source: '未标注',
              }])]
            })(),
          ]
          /**
           * **这一轮少了哪几段（P0：只清点，不改变装配）**。
           *
           * 老板 2026-12-13："现在的 27 段算不算一个全集？"
           * 不算——`lifeBlock` 那个数组里有 60 多个候选，这一轮只出现十几个。
           * 而此前**没人知道少了什么**，因为没人有全集。
           *
           * 现在：全集在 `context-map.ts` 里（64 段，每段带格与策略）。
           * 这里只做一件事——把"这轮没亮的"和"还没署名的"分开列出来，摆进切脉。
           * 判据：**查得到 = 没丢；查不到 = 丢了**。
           */
          const seenIds = partsLog.map(row => row.id)
          const missingNow = missingOf(seenIds)
          pulseHere(
            'prompt.assembled',
            `系统提示 ${String(persona.length)} 字（${String(blocks.length)} 块）· 全集 ${String(CONTEXT_PARTS.length)} 段，这轮亮 ${String(seenIds.length)}`,
            {
              'context.seen': seenIds,
              'context.total': CONTEXT_PARTS.length,
              'context.missing.signed': missingNow.filter(spec => spec.signed === true).map(spec => ({
                id: spec.id, name: spec.name, slot: spec.slot, load: spec.load, today: spec.today,
              })),
              'context.missing.unsigned': missingNow.filter(spec => spec.signed !== true).map(spec => ({
                id: spec.id, name: spec.name, slot: spec.slot, load: spec.load, today: spec.today,
              })),
              'persona.chars': persona.length,
              'persona.blocks': blocks.length,
              'persona.youAre': (persona.match(/你是/gu) ?? []).length,
              'ctx.file': ctxFile,
              ...blocksWithSource.length === 0 ? {} : {
                'persona.block.list': blocksWithSource.slice(0, 40).map(block => ({
                  chars: block.chars,
                  head: block.head.slice(0, 60),
                  source: block.source,
                })),
              },
            },
          )
          if (officer !== undefined) {
            pulseHere(
              'memory.recall',
              `记忆官：${officer.block === '' ? '没给东西' : `${String(officer.block.length)} 字`}（${officer.why === '' ? '没写理由' : officer.why}）`,
              {
                entity: memoryEntity(expert.name),
                handle: 'owner',
                stage: 'officer',
                why: officer.why,
                blockChars: officer.block.length,
                ents: officer.ents ?? [],
                ...officer.block === '' ? {} : { block: officer.block.slice(0, 400) },
              },
            )
          }
          /**
           * **她的身体，原样摆出来。**
           *
           * 老板（2026-12-13）："她的身体各个参数反应的状态。情绪这些都是身体参数的衍生物……
           * 目的是让我看到她的当前原始状态，然后看看提示词里到底怎么给的。"
           *
           * 所以这里不写"她现在有点紧张"——那是解读。**只给数值**：
           * 心率、力气、体温、皮质醇、催产素、湿润……他看一眼就知道
           * 提示词里那句"你此刻"是从哪几个数推出来的。
           *
           * 读不到就整条不记（不写零冒充）。
           */
          /** **她的身体只给陪伴型看**：任务型没有身体，读 `body` 还会顺手建出 state.db。 */
          const bodyNow = expert.purpose === 'companion'
            ? await readBody(COMPANION_LIFE_ROOT, expert.name, Date.now()).catch(() => undefined)
            : undefined
          const padNow = personaSvc.peekPersona(String(resolved.handle.agent.id ?? ''))?.pad
          if (bodyNow !== undefined) {
            const ph = bodyNow.physiology
            const ho = bodyNow.hormones
            pulseHere(
              'body.state',
              `心率 ${String(Math.round(ph.hr))} · 力气 ${ph.strength.toFixed(2)} · 体温 ${ph.tempCore.toFixed(1)} · 皮质醇 ${ho.cortisol.toFixed(2)}`,
              {
                entity: memoryEntity(expert.name),
                'body.hr': Math.round(ph.hr),
                'body.breathRate': Number(ph.breathRate.toFixed(1)),
                'body.strength': Number(ph.strength.toFixed(2)),
                'body.tempCore': Number(ph.tempCore.toFixed(2)),
                'body.tempSkin': Number(ph.tempSkin.toFixed(2)),
                'body.tremor': Number(ph.tremor.toFixed(2)),
                'body.sweat': Number(ph.sweat.toFixed(2)),
                'body.wetness': Number(ph.wetness.toFixed(2)),
                'body.flush': Number(ph.flush.toFixed(2)),
                'hormone.dopamine': Number(ho.dopamine.toFixed(2)),
                'hormone.opioid': Number(ho.opioid.toFixed(2)),
                'hormone.oxytocin': Number(ho.oxytocin.toFixed(2)),
                'hormone.prolactin': Number(ho.prolactin.toFixed(2)),
                'hormone.cortisol': Number(ho.cortisol.toFixed(2)),
                ...padNow === undefined ? {} : {
                  'pad.pleasure': Number(padNow.pleasure.toFixed(2)),
                  'pad.arousal': Number(padNow.arousal.toFixed(2)),
                  'pad.dominance': Number(padNow.dominance.toFixed(2)),
                },
                stage: expert.purpose === 'companion' ? 'companion' : 'work',
              },
            )
          }
          pulseHere('reply', `说了 ${String(reply.length)} 字`, {
            'gen_ai.usage.output_chars': reply.length,
            'raw.chars': rawReply.length,
            'tools.touched': handTouched.join(','),
            denied: denied.length,
            /** 原文与剥除后的差：她写了什么标记、平台拿掉了什么——**这是因果里最容易丢的一环**。 */
            'stripped.dropped': rawReply !== '' && reply !== rawReply
              ? rawReply.slice(0, 300).replace(/\s+/gu, ' ')
              : '',
          })
          pulseHere('turn.end', '这一轮完了')
        }
        console.log(`${config.prefix} expert-say expert=${expertId} path=${resolved.path} chars=${reply.length} denied=${denied.length}`)
        sendJson(res, 200, {
          ok: true,
          expertId,
          reply,
          denied,
          path: resolved.path,
          memory: memory === '' ? null : memory,
          memorySource: memory === '' ? 'none' : 'caller',
        })
      } catch (error) {
        console.log(`${config.prefix} expert-say failed: ${String((error as Error)?.message ?? error)}`
        + ` stack=${String((error as Error)?.stack ?? '').split('\n').slice(1, 4).join(' | ')}`)
        sendJson(res, 500, { ok: false, detail: String((error as Error)?.message ?? error) })
      } finally {
        /**
         * **用完就放掉这具临时身体。**
         *
         * 每轮新建（`fresh`）的身体不挂缓存，不放就一直住在进程里：
         * 内存涨、timer 涨、`liveHandles` 之外还多一堆没人管的 agent。
         *
         * 只放临时身体——持久身体（非陪伴型）还等着下一轮 resume 复用它。
         */
        if (freshOutside) {
          await resolvedOutside?.handle.dispose?.().catch(() => undefined)
          console.log(`${config.prefix} expert.disposed entity=${expertId} session=${resolvedOutside?.sessionId ?? '-'}`)
        }
      }
    },
  })

  /**
   * **面板对话记录该不该清——由服务端说了算。**
   *
   * 踩过（2026-11-25 13:07）：老板清完数据，面板上旧对话还在。
   * 因为记录存在**浏览器** localStorage 里，服务端清不到；
   * 我之前靠"改前端键名 + 一个标记"来清，结果标记早就置上了，再也不清。
   *
   * 现在反过来：服务端记一个"最近一次清空的时刻"，
   * 前端每次挂载都比一次——本地记录比它旧，就自己清掉。
   * **清数据这件事，从此只在一个地方发生（服务端），前端跟着走。**
   */
  const threadEpochPath = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'thread-reset.json')
  const offThreadEpoch = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/thread-epoch',
    handler: async (_req, res) => {
      let at = 0
      try {
        const raw = JSON.parse(await readFile(threadEpochPath, 'utf8')) as { at?: unknown }
        if (typeof raw.at === 'number') at = raw.at
      } catch { /* 没清过就是 0 */ }
      sendJson(res, 200, { ok: true, at })
    },
  })

  /**
   * **把她说的话念出来**（流式）。
   *
   * 为什么不塞进 `/expert/say`：那是"她说什么"，这是"她怎么说"。
   * 两件事分开，语音挂了不影响说话，换引擎也不用动对话那一整条路。
   *
   * 客户端拿到的顺序是：`meta`（几句/几字）→ N 个 `audio`（base64 mp3）→ `done`。
   * 逐段到达，前端就可以**边收边播**；用户点下一句时前端直接丢掉队列——
   * 打断是前端的事，服务端只管把已经算好的送完。
   */
  const offVoiceSay = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/voice',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { expert?: unknown; text?: unknown } = {}
      try { body = await readJson(req) as typeof body } catch { /* 空体也当没说 */ }
      const name = typeof body.expert === 'string' ? body.expert : ''
      const text = typeof body.text === 'string' ? body.text : ''
      if (name === '' || text.trim() === '') { sendJson(res, 400, { ok: false, error: 'expert-and-text-required' }); return }
      const startedAt = Date.now()
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      const send = (event: string, data: unknown): void => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      }
      let firstMs = 0
      const markFirst = (): void => { if (firstMs === 0) firstMs = Date.now() - startedAt }
      const plan = meterOf(text)
      const engine = await voiceEngineOf()
      /**
       * 谁用哪把嗓子。
       *
       * DS 只有 stella（女）和 tide（男）两把，所以先按性别分；
       * "四个女角色撞声"是现阶段已知的代价，等声音复刻上线再各自一把。
       */
      const voiceId = voiceIdFor(engine, name)
      try {
        if (engine.engine === 'deepseek') {
          send('meta', {
            engine: 'deepseek', voice: voiceId, black: false,
            sentences: plan.sentences, chars: plan.chars, seconds: plan.seconds,
            format: 'pcm', sampleRate: DEEPSEEK_PCM_RATE,
          })
          /**
           * **切成几块，块之间真的空一段。**
           *
           * 这是"榨干 DS"的关键一招：它没有语速、没有情感参数，
           * 但它不认识"停顿"——停顿只能由**我们**在两次会话之间空出来。
           * 真话说六秒至少有两次换气，合成器只会给 0.1 秒的标点停顿，
           * 所以"没有节奏"的根在这，不在音质。
           */
          const herLife = await readLife(COMPANION_LIFE_ROOT, name, Date.now()).catch(() => undefined)
          const style = styleOf({
            pleasure: herLife?.emotion.now.pleasure ?? 0,
            arousal: herLife?.emotion.now.arousal ?? 0,
            dominance: herLife?.emotion.now.dominance ?? 0,
            stage: herLife === undefined ? 'familiar' : relationOf(herLife, OWNER).stage,
          })
          const blocks = planSpeech(text, style)
          /**
           * **第一块立刻发，后面几块同时开、先缓冲。**
           *
           * 只串行的话，第二块要等第一块播完（3–4 秒）才开始合成，
           * 1.1 秒的起步开销就会在停顿之后露出一个空档。
           * 同时开、按顺序吐：首音还是 1.1 秒，而停顿那里是**干净的静音**。
           */
          const buffers: Buffer[][] = blocks.map(() => [])
          const sessions = blocks.map((block, index) => {
            const task = speakDeepSeek({
              text: block.text,
              apiKey: engine.apiKey,
              voice: { voiceId },
              onPcm: frame => {
                if (index !== 0) {
                  buffers[index]?.push(frame)
                  return
                }
                markFirst()
                send('audio', { format: 'pcm', sampleRate: DEEPSEEK_PCM_RATE, audio: frame.toString('base64') })
              },
            })
            /**
             * 2026-12-15 20:38 事故：语音 WS 握手失败（undici `WebSocket 出错`）时，第一块拒绝后路由 catch 提前结束，
             * 其余并发块的 promise 没来得及 await → Node 报 unhandledRejection，整个 host 进程崩掉（服务 failed）。
             * 先给每条挂一个静默 catch（拒绝仍传给后面的 await），别让一声 TTS 失败把墨子带走。
             */
            task.catch(() => {})
            return task
          })
          const first = await sessions[0]!
          let frames = first.frames
          for (let index = 1; index < blocks.length; index += 1) {
            const pauseAfter = blocks[index - 1]?.pauseAfterMs ?? 0
            if (pauseAfter > 0) send('pause', { ms: pauseAfter })
            const result = await sessions[index]!
            frames += result.frames
            for (const frame of buffers[index] ?? []) {
              markFirst()
              send('audio', { format: 'pcm', sampleRate: DEEPSEEK_PCM_RATE, audio: frame.toString('base64') })
            }
            buffers[index] = []
          }
          send('done', { engine: 'deepseek', chars: plan.chars, blocks: blocks.length, frames, firstMs, ms: Date.now() - startedAt })
          console.log(`${config.prefix} voice.done entity=${name} engine=deepseek voice=${voiceId} chars=${plan.chars} blocks=${blocks.length} frames=${frames} first=${firstMs}ms total=${Date.now() - startedAt}ms pause=${style.pauseMs}ms`)
          return
        }
        /** edge：免费占位，整段 mp3 分块推。 */
        const profile = await companionVoiceOf(COMPANION_LIFE_ROOT, name)
        send('meta', {
          engine: 'edge', voice: profile.voice,
          sentences: plan.sentences, chars: plan.chars, seconds: plan.seconds,
          format: 'mp3',
        })
        const result = await speakText(text, profile, piece => {
          markFirst()
          send('audio', { format: 'mp3', index: piece.index, text: piece.text, audio: piece.audio.toString('base64') })
        })
        send('done', { engine: 'edge', blocks: result.sentences, chars: result.chars, firstMs, ms: Date.now() - startedAt })
        console.log(`${config.prefix} voice.done entity=${name} engine=edge voice=${profile.voice} chars=${result.chars} blocks=${result.sentences} first=${firstMs}ms total=${Date.now() - startedAt}ms`)
      } catch (error) {
        /**
         * **被拦或服务出错：说清原因，交给前端决定要不要退到文字。**
         *
         * DS 有内容审核（400 `Content Exists Risk`）和 429/503/504，
         * 这些都不是我们的 bug，但对老板来说"她突然不说话了"必须能解释。
         */
        const why = String((error as Error)?.message ?? error).slice(0, 200)
        send('error', { why, firstMs })
        console.log(`${config.prefix} voice.failed entity=${name} engine=${engine.engine} first=${firstMs}ms detail=${why}`)
      } finally {
        res.end()
      }
    },
  })

  /**
   * 她攒着的主动消息（沉默追问）。
   *
   * 为什么用队列而不是直接往会话里塞：会话是"两人对话"的记录，
   * 平台替她插一句会冒充时序；队列由面板取走再显示，才是她真的说了话。
   */
  const offProactiveGet = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/proactive',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('expert') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'expert-required' }); return }
      const rows = await readProactive(name)
      sendJson(res, 200, { ok: true, messages: rows })
    },
  })

  /** 面板显示过了就销掉，免得反复弹。 */
  const offProactiveAck = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/expert/proactive/ack',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { expert?: unknown; at?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const name = typeof body.expert === 'string' ? body.expert : ''
      const at = typeof body.at === 'number' ? body.at : -1
      if (name === '') { sendJson(res, 400, { ok: false, error: 'expert-required' }); return }
      const rows = (await readProactive(name)).filter(row => row.at !== at)
      await mkdir(join(COMPANION_LIFE_ROOT, name), { recursive: true })
      await writeFile(proactivePath(COMPANION_LIFE_ROOT, name), JSON.stringify(rows, null, 2), 'utf8')
      sendJson(res, 200, { ok: true, left: rows.length })
    },
  })

  /**
   * 她的里子（给面板和验收看）。
   *
   * 为什么要有这个接口：说"她有自己的日子"不能靠嘴——得能查到
   * 此刻几分饿、关系哪一档、今天干过什么。这是唯一能核对的东西。
   */
  /**
   * 他们的往来（给老板看，也是给调试看）。
   *
   * 读的是两份信箱拼起来：谁给她写的（她的 inbox）+ 她给谁写的（别人的 inbox）。
   * **这里不做任何筛选与美化**——它记的就是发生过的事。
   * 但界面上要标明"这是平台日志，不是他们分享给你的"，那是两回事。
   */
  /**
   * 社会关系图：谁跟谁有过来往、几次、最后一次谁先开口。
   *
   * 这张表是**记账**，不是看法——看法在各人的 `relations` 里。
   * 两者分开存，才能回答不同的问：这张答"发生过什么"，那份答"我怎么看"。
   */
  const offEdges = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/edges',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      const now = Date.now()
      const all = await readEdges(COMPANION_LIFE_ROOT)
      const rows = name === '' ? all : edgesOf(all, name)
      sendJson(res, 200, {
        ok: true,
        now,
        edges: rows.map(row => ({
          ...row,
          other: name === '' ? '' : otherEnd(row, name),
          line: edgeLine(row, now),
        })),
      })
    },
  })

  /**
   * **关系网：一眼看出这七个人怎么连在一起的**（2026-12-14 19:52 用户问的）。
   *
   * 数据都在了：`world/edges.json` 是**客观那一半**（见过几回、几封信、谁先开口），
   * 各人 `life.relations` 是**她自己的那一半**（什么档、她自己写的那句话）。
   * 这一条只读、不改任何东西，把两边并排交给页面。
   */
  const offSocial = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/social',
    handler: async (_req, res) => {
      const now = Date.now()
      const rows = await readRegistry().catch(() => [] as ExpertRecord[])
      const companions = rows.filter(row => row.purpose === 'companion').map(row => row.name)
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const placeOf = (id: string): string => places.find(row => row.id === id)?.name ?? ''
      const presence = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({} as Awaited<ReturnType<typeof readPresence>>))
      const allEdges = await readEdges(COMPANION_LIFE_ROOT).catch(() => [] as Awaited<ReturnType<typeof readEdges>>)
      /** 这一张图只画陪伴型 + 用户。作坊里那些岗位是另一张网，混进来就糊了。 */
      const keep = new Set<string>([...companions, OWNER])
      const edges = allEdges
        .filter(row => keep.has(row.a) && keep.has(row.b))
        .map(row => ({
          a: row.a, b: row.b, count: row.count, talks: row.talks, letters: row.letters,
          firstAt: row.firstAt, lastAt: row.lastAt, lastFrom: row.lastFrom,
        }))
      /** 每个人自己的那一本：她怎么看别人（档位 / 看法 / 自己那句话）。 */
      const views: Record<string, Record<string, { stage: string; regard: number; note: string; forUser?: string }>> = {}
      const people: { name: string; place: string; placeName: string; forUser: string }[] = []
      for (const name of companions) {
        const life = await readLife(COMPANION_LIFE_ROOT, name, now).catch(() => undefined)
        const rel = life?.relations ?? {}
        const book: Record<string, { stage: string; regard: number; note: string; forUser?: string }> = {}
        for (const other of [...companions, OWNER]) {
          if (other === name) continue
          const r = (rel as Record<string, { stage?: string; regard?: number; note?: string } | undefined>)[other]
          if (r === undefined) continue
          book[other] = {
            stage: r.stage ?? '', regard: typeof r.regard === 'number' ? r.regard : 0,
            note: typeof r.note === 'string' ? r.note : '',
          }
        }
        views[name] = book
        const coord = await readCoord(COMPANION_LIFE_ROOT, name).catch(() => undefined)
        const pick = (key: string): string => coord?.facts.find(f => f.key === key)?.value.trim() ?? ''
        const forUser = pick('given') || pick('fullname') || pick('surname') || '他'
        const place = presenceOf(presence, name, now)
        people.push({ name, place: place.place, placeName: placeOf(place.place) || place.place, forUser })
      }
      /**
       * **别人嘴里的她**（2026-12-15 14:04，声誉）。
       *
       * 只列说出口的、近 30 天的原话条目——谁、在哪儿、第几手。
       * 不下"好/坏"结论、不打分：那是各人自己的判断。
       */
      const gossipRows = (await readGossip(COMPANION_LIFE_ROOT, 500).catch(() => [] as Awaited<ReturnType<typeof readGossip>>))
        .filter(row => now - row.at <= 30 * 24 * 3_600_000 && keep.has(row.about))
        .map(row => ({
          at: row.at, place: row.place, placeName: row.placeName ?? '',
          speaker: row.speaker, about: row.about, text: row.text,
          from: row.from ?? '', hand: row.hand ?? 0,
        }))
      /**
       * **外客**（第四步 · 陌生人，2026-12-16）：此刻在城里的外客 + 谁已经照过面。
       *
       * 只读；不在窗口里的不列。`metBy` 从客观账（`edges` 里那条 `count:0` 的边）算，不猜。
       */
      const guestNow = activeGuests(await readGuests(COMPANION_LIFE_ROOT).catch(() => [] as Guest[]), now)
      const guests = guestNow.map(guest => ({
        name: guest.name, gender: guest.gender, age: guest.age, hand: guest.hand,
        from: guest.from, errand: guest.errand,
        place: guest.place, placeName: placeOf(guest.place) || guest.place,
        since: guest.since, until: guest.until,
        metBy: companions.filter(name => allEdges.some(row =>
          (row.a === name && row.b === guest.name) || (row.a === guest.name && row.b === name))),
      }))
      sendJson(res, 200, {
        ok: true, now,
        user: { id: OWNER, label: '用户' },
        people,
        edges,
        views,
        gossip: gossipRows,
        guests,
      })
    },
  })
  ctx.effect(() => () => offSocial())

  /**
   * **关系网页面**（2026-12-14 19:52 用户："社会关系网我如何能在 web 上一眼看出来"）。
   *
   * 静态页面，数据从 `/copilot/world/social` 拉——跟世界页一样，页面只管画。
   */
  const offSocialPage = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/social',
    handler: async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(socialPageHtml())
    },
  })
  ctx.effect(() => () => offSocialPage())

  /**
   * **自己的本子（只读页）** `/copilot/self`（2026-12-17）：
   * 摊开 `~/.dsh/storages/self_state.json` 的 `self:main` ——别的都是假的，看得见才算数。
   */
  const offSelfPage = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/self',
    handler: async (_req, res) => {
      const view = await readSelfView('self:鲁班').catch(() => null)
      const benchLog = await readBenchLog().catch(() => ({ runs: [] }))
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(selfPageHtml(view, benchLog.runs))
    },
  })
  ctx.effect(() => () => offSelfPage())

  /**
   * **§53 稗官的志馆** `/copilot/baiguan`（页面）。
   *
   * 今日日报 + 往期清单 + 「问稗官」输入框 + 「现在写一篇」按钮。
   * **页面叫「志馆」，不进 places 公共列表、不进世界页地图**——她们看不见他。
   */
  void ensureBaiguanManual(BAIGUAN_WORLD_ROOT).catch(() => undefined)

  const offBaiguanPage = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/baiguan',
    handler: async (req, res) => {
      const now = Date.now()
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const view = await readBaiguanView(BAIGUAN_WORLD_ROOT, url.searchParams.get('day') ?? '', now)
        .catch(() => ({ today: localDay(now), day: localDay(now), days: [], report: '', exists: false, manualExists: false }))
      const html = renderBaiguanHtml(view)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })
  ctx.effect(() => () => offBaiguanPage())

  const offBaiguanAsk = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/baiguan/ask',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { q?: unknown } = {}
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const q = typeof body.q === 'string' ? body.q.trim() : ''
      if (q === '') { sendJson(res, 400, { ok: false, error: 'q-required' }); return }
      try {
        const result = await askBaiguan(q.slice(0, 2000), Date.now(), {
          companionsRoot: COMPANION_LIFE_ROOT,
          worldRoot: BAIGUAN_WORLD_ROOT,
          call: request => metaCall({ label: request.label, actor: 'baiguan', system: request.system, user: request.user }),
        })
        sendJson(res, 200, { ok: true, answer: result.answer })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: 'baiguan-ask-failed', detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })
  ctx.effect(() => () => offBaiguanAsk())

  const offBaiguanDaily = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/baiguan/daily',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      try {
        const result = await writeDaily(Date.now(), {
          companionsRoot: COMPANION_LIFE_ROOT,
          worldRoot: BAIGUAN_WORLD_ROOT,
          call: request => metaCall({ label: request.label, actor: 'baiguan', system: request.system, user: request.user }),
        })
        sendJson(res, 200, { ok: true, day: result.day, overwritten: result.overwritten, path: result.path })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: 'baiguan-daily-failed', detail: String((error as Error)?.message ?? error).slice(0, 200) })
      }
    },
  })
  ctx.effect(() => () => offBaiguanDaily())

  /**
   * **自改后自动跑卷子**（2026-12-17，老板 15:28「可以」）：每 60s 看一眼 `self:鲁班` 的 revision；
   * 第一次见只记数；变了就起子进程跑 `scripts/self-bench.mjs`（21 题），数字落到 `~/.dsh/ui-copilot/self-bench-runs.json`，/copilot/self 页上看。
   */
  ctx.effect(() => {
    const tick = (): void => {
      void readSelfView('self:鲁班').then(view => {
        if (view === null) return undefined
        return maybeRunSelfBench(view.revision, view.heuristics.length)
      }).catch(() => undefined)
    }
    tick()
    const timer = setInterval(tick, 60_000)
    timer.unref?.()
    return () => clearInterval(timer)
  })

  const offThreads = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/companion/threads',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      const mine = await readInbox(COMPANION_LIFE_ROOT, name)
      const rows: { at: number; from: string; to: string; intent: string; text: string; read: boolean; replied: boolean }[] = []
      for (const letter of mine) {
        rows.push({
          at: letter.at, from: letter.from, to: letter.to, intent: letter.intent,
          text: letter.text, read: letter.readAt !== 0, replied: letter.repliedAt !== 0,
        })
      }
      /** 她写出去的：在别人的信箱里翻（没有中央流水账，就别假造一个）。 */
      const peers = new Set<string>()
      for (const letter of mine) peers.add(letter.from)
      for (const peer of peers) {
        if (peer === '') continue
        const theirs = await readInbox(COMPANION_LIFE_ROOT, peer)
        for (const letter of theirs) {
          if (letter.from !== name) continue
          rows.push({
            at: letter.at, from: letter.from, to: letter.to, intent: letter.intent,
            text: letter.text, read: letter.readAt !== 0, replied: letter.repliedAt !== 0,
          })
        }
      }
      rows.sort((left, right) => left.at - right.at)
      sendJson(res, 200, { ok: true, name, threads: rows.slice(-60) })
    },
  })

  const offCompanionLife = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/companion/life',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      const now = Date.now()
      const life = await readLife(COMPANION_LIFE_ROOT, name, now)
      const traces = await readTrace(COMPANION_LIFE_ROOT, name, 48, now)
      const journal = await recentJournal(COMPANION_LIFE_ROOT, name, 3, now)
      const desires: Partial<Record<DesireKey, number>> = life.desires
      sendJson(res, 200, {
        ok: true,
        name,
        now,
        day: localDay(now),
        desires,
        patience: life.patience,
        interest: life.interest,
        relation: relationOf(life, OWNER),
        relations: life.relations,
        awaitingSince: life.awaitingSince,
        ignored: life.ignored,
        cooldownUntil: life.cooldownUntil,
        traces: traces.slice(-60),
        /**
         * 趋势：情绪快照（kind=emotion）当线，`feel` 当点上的刺。
         * 前端只画这两样——不给她做仪表盘，只做"她这一天"的一条痕迹。
         */
        trend: traces
          .filter(row => row.kind === 'emotion' && row.payload !== undefined)
          .map(row => {
            const pad = row.payload as { pleasure?: number; arousal?: number; dominance?: number }
            return { at: row.at, pleasure: pad.pleasure ?? 0, arousal: pad.arousal ?? 0, dominance: pad.dominance ?? 0 }
          }),
        events: traces
          .filter(row => ['feel', 'self_act', 'dream', 'sleep', 'wake', 'stage_up', 'stage_down'].includes(row.kind))
          .map(row => ({ at: row.at, kind: row.kind, text: row.summary.slice(0, 80) })),
        journal,
        selfState: selfStateText(life, now),
        drift: life.drift,
        emotion: life.emotion,
        feeling: emotionWords(life.emotion),
        pending: await readProactive(name),
        /**
         * **她在哪儿**。
         *
         * 这一项不是给人看的装饰：延后回复如果不配"她在哪、大概几点回"，
         * 那半小时不回就是失联；有了这一行，半小时不回就是"她在看书"。
         * 同一份数据，两种完全不同的感受。
         */
        presence: await (async () => {
          const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
          const row = presenceOf(all, name, now)
          const places = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
          const place = findPlace(places, row.place)
          return {
            place: row.place,
            name: place?.name ?? (row.place === HOME_PLACE ? '自己的屋子' : '外头'),
            why: row.why,
            until: row.until,
            away: !isHome(all, name, now),
            line: presenceLine(place, row, now),
            glance: place?.glance ?? 0,
          }
        })(),
        /** 她欠着谁一句细说（在外面只应了一声的那些）。 */
        owed: await readOwed(COMPANION_LIFE_ROOT, name).catch(() => []),
      })
    },
  })

  /**
   * **场所就是聊天室**：进去、出来、说话、看现场。
   *
   * 老板也是这个世界的一员——他进去，就有一条自己的位置；
   * 他说话，屋里的人都听得见；他走了，那条位置就没了。
   *
   * 四条约定：
   * 一、在场才听得见（不在这个房间的人拿不到这里的现场）。
   * 二、说话写进**同一份现场记录**，谁读到的顺序都一样。
   * 三、屋里的人可以不说（沉默也是当场的一部分，不硬凑回应）。
   * 四、进来出去都留痕——"他在"这件事要能查。
   */
  const ownerPlace = async (): Promise<string> => {
    const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
    const mine = presenceOf(all, OWNER, Date.now())
    return mine.place === HOME_PLACE ? '' : mine.place
  }

  const offRoomGet = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/room',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const place = url.searchParams.get('place') ?? ''
      if (place === '') { sendJson(res, 400, { ok: false, error: 'place-required' }); return }
      const now = Date.now()
      const { presence: all, guests } = await presenceWithGuestsAt(now)
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const target = findPlace(places, place)
      if (target === undefined) { sendJson(res, 404, { ok: false, error: 'no-such-place' }); return }
      /**
       * **在场：位置在这儿，而且没过期**（2026-11-29 统一口径）。
       *
       * 原来只遍历 `presence.json` 里**有记录**的人。可她们在家里时
       * presence 往往没有一条 `room` —— `presenceOf` 的语义是「没记过就是屋里」。
       * 于是「八个人都在家」和「家里一个人都没有」在界面上长得一模一样，
       * 屋里的 `doing` 也永远读不到。
       *
       * 现在把名册里的陪伴型也算进来，统一走 `presenceOf`（它会补默认 `room`）。
       * 这不是替她判断在哪：默认在家是她自己的语义，平台只是把它读出来。
       */
      const known = [...new Set([
        ...Object.keys(all),
        ...(await readRegistry().catch(() => [] as ExpertRecord[]))
          .filter(row => row.purpose === 'companion')
          .map(row => row.name),
      ])]
      /**
       * **私宅映射**（2026-11-30）：她在家记的是 `room`，不是 `home-<她>`。
       * 少了这一条，"看"会看到她不在，"说"也找不到人——两处都栽过。
       */
      const ownerOfThisHome = HOME_OWNER[target.id]
      const present = known
        .map(who => [who, presenceOf(all, who, now)] as const)
        .filter(([who, row]) => {
          if (who === OWNER) return false
          if (row.until > 0 && now >= row.until) return false
          if (row.place === target.id) return true
          return ownerOfThisHome !== undefined && row.place === HOME_PLACE && ownerOfThisHome === who
        })
        .map(([who]) => who)
      /** 屋里此刻谁倒着（饿/渴到极限起不来）——屋里「喊她一声」按钮看这个（2026-12-18）。 */
      const fallen: string[] = []
      for (const who of present) {
        const lifeRow = await readLife(COMPANION_LIFE_ROOT, who, now).catch(() => undefined)
        if (lifeRow?.fall !== undefined) fallen.push(who)
      }
      {
        const guestNames = new Set(guests.map(row => row.name))
        await meetGuestsHere(now, [OWNER, ...present.filter(who => !guestNames.has(who))])
      }
      const me = await ownerPlace()
      /**
       * **她此刻在做什么**（2026-11-29 补，给分镜用）。
       *
       * 这是**事实**，不是判断：`doingOf` 读的是她自己写下的最后一条 `act_done`。
       * 前端拿它决定摄影机往哪儿推（做饭→灶台、照镜子→镜前），
       * **不据此给她任何提示，也不替她决定下一步**——镜头跟着她已经做的事走。
       *
       * 没人做过事就是空串；前端退回全景。
       */
      const presentDoing: Record<string, string> = {}
      for (const who of present) presentDoing[who] = await doingOf(who, now)
      const roomLines = await readRoom(COMPANION_LIFE_ROOT, target.id, 40)
      /**
       * **分镜序列**（L4 雏形，2026-11-29）。
       *
       * 一镜 = 她做的一件事，或她说的一句话，按时间排。
       * **两样都是她自己留下的**：动作来自她的 `act_done`，话来自屋里的现场记录。
       * 平台只做一件事：把它们按时间并起来——**不补一句她没说过的话，
       * 也不替她标一个她没做过的动作**。
       *
       * 前端拿最后一条决定镜头：说话时保持上一个机位，做了事才推过去。
       */
      const beats: { at: number; who: string; kind: 'say' | 'act'; text: string }[] = []
      for (const line of roomLines) {
        if (line.kind !== 'say') continue
        const text = line.text.trim()
        if (text === '') continue
        beats.push({ at: line.at, who: line.who, kind: 'say', text })
      }
      for (const who of present) {
        const rows = await readTrace(COMPANION_LIFE_ROOT, who, 6, now).catch(() => [])
        for (const row of rows) {
          if (row.kind !== 'act_done') continue
          const text = String(row.summary ?? '').trim()
          if (text === '') continue
          beats.push({ at: Number(row.at ?? 0), who, kind: 'act', text })
        }
      }
      beats.sort((a, b) => a.at - b.at)
      sendJson(res, 200, {
        ok: true,
        now,
        place: { id: target.id, name: target.name, note: target.note, keeper: target.keeper ?? '', rules: target.rules ?? [] },
        present,
        fallen,
        presentDoing,
        beats: beats.slice(-8),
        iAmHere: me === target.id,
        here: happeningsOf(target.id, localDay(now), new Date(now).getHours()),
        log: roomLines,
      })
    },
  })
  ctx.effect(() => () => offRoomGet())

  /** 进去 / 出来。 */
  const offRoomDoor = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/room/door',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { place?: unknown; enter?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const want = typeof body.place === 'string' ? body.place : ''
      const enter = body.enter !== false
      const now = Date.now()
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
      const current = presenceOf(all, OWNER, now)
      const target = findPlace(places, want)
      if (enter) {
        if (target === undefined || target.id === HOME_PLACE) { sendJson(res, 400, { ok: false, error: 'bad-place' }); return }
        if (current.place === target.id) { sendJson(res, 200, { ok: true, place: target.id }); return }
        await writePresence(COMPANION_LIFE_ROOT, withPresence(all, OWNER, {
          place: target.id, since: now, why: '', until: 0, from: current.place,
        }))
        await sayInRoom(COMPANION_LIFE_ROOT, target.id, { who: OWNER, text: '', at: now, kind: 'in' })
        console.log(`${config.prefix} room.enter by=owner place=${target.id}`)
        sendJson(res, 200, { ok: true, place: target.id })
        return
      }
      /** 出来：回自己的地方（老板没有"屋子"，就用 room）。 */
      const from = current.place
      if (from === HOME_PLACE) { sendJson(res, 200, { ok: true, place: HOME_PLACE }); return }
      await writePresence(COMPANION_LIFE_ROOT, withPresence(all, OWNER, {
        place: HOME_PLACE, since: now, why: '', until: 0, from,
      }))
      await sayInRoom(COMPANION_LIFE_ROOT, from, { who: OWNER, text: '', at: now, kind: 'out' })
      console.log(`${config.prefix} room.leave by=owner place=${from}`)
      sendJson(res, 200, { ok: true, place: HOME_PLACE })
    },
  })
  ctx.effect(() => () => offRoomDoor())

  /**
   * **一个人在某个地方说了一句。**
   *
   * 老板 2026-12-14 13:58："在屋子里，或者外面，多人在场的时候，假如有一个人说话，
   * 其他在场者自己判断这话是对谁说的，自己决策要不要回话。"
   *
   * 所以这里**只做两件事**：把话记进现场；让每个在场的人自己判断接不接。
   * 不给指向、不点名、不保证有人回——**冷场是允许的结果**。
   *
   * `depth` 防刷屏：一个人说话只传一层。被叫起来的那个人说完，不再触发下一轮，
   * 否则两个人能在一个屋子里互相"嗯"到天亮。
   */
  const sayAs = async (
    place: string,
    speaker: string,
    text: string,
    options: { readonly depth?: number; readonly now?: number; readonly to?: string; readonly record?: boolean } = {},
  ): Promise<{ who: string; text: string }[]> => {
    const now = options.now ?? Date.now()
    const depth = options.depth ?? 0
    /**
     * **对谁说。**
     *
     * 老板 2026-12-14 15:33 定的形状：
     *   - 对着一个人说（`to` 有值）：那个人是"被点到的"，旁人只是听见；
     *   - 不指定（`to` 空）：对着在场所有人说，谁都可以接。
     *
     * 两种都写进**同一份现场记录**——旁听的人照样看得见这句话，
     * 只是知道"不是冲我来的"。**不等于是屏蔽。**
     */
    const to = options.to ?? ''
    /**
     * **`record` 只在这一句是"新说的"时为真。**
     *
     * 递归接力的时候，她的话已经由 `speakInPlace` 写进现场了，
     * 再写一遍她就会在记录里连说两次同样的话（前面栽过一次）。
     */
    const record = options.record !== false
    if (record) {
      await sayInRoom(COMPANION_LIFE_ROOT, place, {
        who: speaker, text, at: now, kind: 'say',
        ...to === '' ? {} : { to },
      })
    }
    /**
     * **最多五个来回**（2026-12-14 15:46 老板："想看到两个 AI 的一段持续对话，
     * 而不是一个来回就 over"）。
     *
     * 上限不是怕花钱，是怕**两个模型互相客套到天亮**。
     * 五轮够一段真的谈起来（问 → 答 → 追问 → 认 → 收），再多就是在硬撑。
     */
    if (depth >= 5) return []
    const { presence: all, guests: guestsHere } = await presenceWithGuestsAt(now)
    const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
    const target = findPlace(places, place)
    const name = target?.name ?? '这儿'
    const ownerOfThisHome = HOME_OWNER[place]
    const known = [...new Set([
      ...Object.keys(all),
      ...(await readRegistry().catch(() => [] as ExpertRecord[]))
        .filter(row => row.purpose === 'companion')
        .map(row => row.name),
    ])]
    const here = known
      .map(who => [who, presenceOf(all, who, now)] as const)
      .filter(([who, row]) => {
        if (who === OWNER || who === speaker) return false
        if (row.until > 0 && now >= row.until) return false
        if (row.place === place) return true
        return ownerOfThisHome !== undefined && row.place === HOME_PLACE && ownerOfThisHome === who
      })
      .map(([who]) => who)
    const guestNamesHere = new Set(guestsHere.map(row => row.name))
    /** 第四步 · 陌生人：这一句所在的屋里，同处的人跟外客碰上了就算初识。 */
    await meetGuestsHere(now, [speaker, ...here.filter(who => !guestNamesHere.has(who))])
    /**
     * **流言：这一句里提到了谁**（2026-12-15 13:44）。
     * 听见的人 = 这里的 `here`（在场、且不是说话人自己）。
     */
    void (async () => {
      const allNames = (await readRegistry().catch(() => [] as ExpertRecord[]))
        .filter(row => row.purpose === 'companion')
        .map(row => row.name)
      await noteGossipFrom(COMPANION_LIFE_ROOT, {
        at: now, place, placeName: name, speaker, text,
        names: allNames, witnesses: here,
      })
    })().catch(() => undefined)
    const replies: { who: string; text: string }[] = []
    for (const who of here) {
      /** 外客不在陪伴型名册上（不是 agent）——听见了、被看见，但不由这条去应话。 */
      if (guestNamesHere.has(who)) continue
      /**
       * **她的话由 `speakInPlace` 自己落盘，这里不许再写一遍。**
       *
       * 踩过（2026-12-14 14:3x）：`sayAs` 里又调了一次 `sayInRoom`，
       * 于是她说一句、房间里记两条——同一个人在同一秒说了两遍同样的话。
       * 现场记录是唯一的一份，**谁负责写要定死**。
       */
      const said = await speakInPlace(
        who, place, name, text, speaker, '',
        /** 没指定对象 = 谁都可以接；指定了 = 只有那一个人是"被点到的"。 */
        to === '' || to === who,
      ).catch(() => '')
      if (said === '') continue
      replies.push({ who, text: said })
    }
    /**
     * **让这段对话自己接着走。**
     *
     * 老板 2026-12-14 15:46："想看到两个 AI 的一段持续对话，而不是一个来回就 over。"
     *
     * 规则和真人一样：
     *   - 只有**接得上的人**才继续——他接了一句，就被当成在跟原来说话的人说话
     *     （`to = speaker`），于是对方可以再应；
     *   - 旁人插的话不接力（一群人里，插一句就完了，不会变成三方混战）；
     *   - 她不接（`[不说]`）、或者接了一句收场的话，这段就断了。
     *
     * **不许平台代她们决定"说到够不够"**——只有"到这儿了"（收场话）或"上限"能停。
     */
    const firstReply = replies.find(row => to === '' || row.who === to) ?? replies[0]
    if (firstReply !== undefined && !/^(不说了|先这样|走了|回头说|改天)/u.test(firstReply.text.trim())) {
      await sayAs(place, firstReply.who, firstReply.text, {
        depth: depth + 1,
        now: Date.now(),
        to: speaker,
        record: false,
      }).catch(() => [])
    }
    return replies
  }

  /**
   * **以某个成员的名义说一句**（验收用）。
   *
   * 老板 2026-12-14 13:58 定的规矩是"一个人说话，其他在场者自己判断"。
   * 那条规矩要成立，前提是**agent 之间能互相说话**——而现在所有开口都是"回应老板"。
   *
   * 这个入口先把"某个人说话"这条路打通，暂时只给验收用：
   * 它让两个 agent 同处一室时，一个开口、另一个自己判断接不接。
   * 触发时机（她什么时候想开口）是下一步的事，**不在这里替她定**。
   */
  const offRoomSayAs = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/room/sayas',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { place?: unknown; speaker?: unknown; text?: unknown; to?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const place = typeof body.place === 'string' ? body.place.trim() : ''
      const speaker = typeof body.speaker === 'string' ? body.speaker.trim() : ''
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 400) : ''
      if (place === '' || speaker === '' || text === '') {
        sendJson(res, 400, { ok: false, error: 'place-speaker-text-required' })
        return
      }
      try {
        const to = typeof body.to === 'string' ? body.to.trim() : ''
        const replies = await sayAs(place, speaker, text, { to })
        sendJson(res, 200, {
          ok: true, place, speaker, text, replies,
          log: await readRoom(COMPANION_LIFE_ROOT, place, 20),
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String((error as Error)?.message ?? error).slice(0, 160) })
      }
    },
  })

  /** 在屋里说一句：在场的人都听得见，谁接谁接。 */
  const offRoomSay = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/room/say',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { text?: unknown; place?: unknown }
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 400) : ''
      if (text === '') { sendJson(res, 400, { ok: false, error: 'text-required' }); return }
      const now = Date.now()
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      /**
       * **话落在"你正看着的那间屋"，不是"服务器上最后被写的那间屋"。**
       *
       * 2026-12-14 20:39 用户："我进王语嫣的屋子说话，结果黄蓉跟我答话，这是啥情况？"
       *
       * 查日志：20:29:58 进了王语嫣的屋，20:30:10 **又来了一条 room.enter home-huangrong**
       * （另一个客户端/标签页/工作台点了一下人，或者任何调用 door 的地方）——
       * owner 的「在哪儿」全平台只有一份 presence，被它一改，用户屏幕上还是王语嫣的屋，
       * 20:30:35 那句「我刚吃过了，亲爱的，亲一下」却按 ownerPlace() 送进了黄蓉的屋。
       *
       * 所以：**页面自己报它在哪间屋**（`place`，就是它屏幕上开着的那个），
       * 服务端校验这地方真的存在就用它；没报才退回去读 presence。
       * 「你没走过去就不在那儿」仍然成立——你走到哪间屋，页面就开着哪间的门。
       */
      const asked = typeof body.place === 'string' ? body.place.trim() : ''
      const place = asked !== '' && findPlace(places, asked) !== undefined ? asked : await ownerPlace()
      if (place === '') { sendJson(res, 409, { ok: false, error: 'not-in-a-room' }); return }
      /** 名字由 sayAs 自己取（它要写现场，也要给提示词）。 */
      void findPlace(places, place)
      /**
       * **先记这一句，再让在场的人各自判断。**
       *
       * `sayAs` 是唯一的入口（2026-12-14）：谁说话都走这一条，
       * 从此"老板说话"和"某个人说话"是同一条路，不再各写一份。
       */
      const replies = await sayAs(place, OWNER, text, { now })
      const { presence: all } = await presenceWithGuestsAt(now)
      /**
       * **私宅映射**（2026-11-29）。
       *
       * 老板进了 `home-huangrong`，而黄蓉 presence 记的是 `room`（在家）。
       * 直接比字符串就永远对不上——她明明在屋里，界面上却"没人理你"。
       *
       * 所以：地点相同 **或**（这是一间私宅 且 她在家 且 这屋是她的）。
       */
      /**
       * **谁听得见**：与 `/copilot/world/room` 同一口径（2026-11-30）。
       *
       * 原来这里只遍历 presence.json 里有记录的人。她在家时往往没有 room 记录，
       * 于是"看"能看到她（那边已改），"说"却没人应——两套口径，必须统一。
       */
      const known = [...new Set([
        ...Object.keys(all),
        ...(await readRegistry().catch(() => [] as ExpertRecord[]))
          .filter(row => row.purpose === 'companion')
          .map(row => row.name),
      ])]
      const ownerOfThisHome = HOME_OWNER[place]
      const here = known
        .map(who => [who, presenceOf(all, who, now)] as const)
        .filter(([who, row]) => {
          if (who === OWNER) return false
          if (row.until > 0 && now >= row.until) return false
          if (row.place === place) return true
          return ownerOfThisHome !== undefined && row.place === HOME_PLACE && ownerOfThisHome === who
        })
        .map(([who]) => who)
      const fallenHere: string[] = []
      for (const who of here) {
        const lifeRow = await readLife(COMPANION_LIFE_ROOT, who, now).catch(() => undefined)
        if (lifeRow?.fall !== undefined) fallenHere.push(who)
      }
      console.log(`${config.prefix} room.say speaker=owner place=${place} asked=${asked || '-'} heard=${here.length} replied=${replies.length}`)
      sendJson(res, 200, { ok: true, place, present: here, fallen: fallenHere, replies, log: await readRoom(COMPANION_LIFE_ROOT, place, 40) })
    },
  })
  ctx.effect(() => () => offRoomSay())

  /**
   * **屋里「喊她一声」**（2026-12-18，按基座 §22「只传声、不传身」改）。
   *
   * 原先这条是「搭把手」：老板一按，平台就把她扶起来、喂水喂饭、清 `fall`——
   * 那是拿显析序的手去改隐缠层的身子，**越了「只传声、不传身」**（§50.10、§52）。
   *
   * 现在：屋里有人倒着时，`POST { place }` 只做一件事——**出声**：
   * 给她写一条 `trace(kind='heard')`：「他喊了我一声：撑住，起来。」；
   * 回 `{ok:true, line:'你喊了她一声——她听见了。'}`。
   * **不改 `life.fall`、不 satisfy、不扣 home 的水、不喂饭**——
   * 她真能站起来，靠的是她自己吃/喝（倒地时 `allowedWhenFallen` 已允许）→ 饿渴退线 → 自动清 fall。
   * 没人在屋里倒着就照实说，不假装喊了。
   */
  const offRoomHelp = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/room/help',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return }
      let body: { place?: unknown } = {}
      try { body = await readJson(req) as typeof body } catch { sendJson(res, 400, { ok: false, error: 'bad-request' }); return }
      const asked = typeof body.place === 'string' ? body.place.trim() : ''
      if (asked === '') { sendJson(res, 400, { ok: false, error: 'place-required' }); return }
      const now = Date.now()
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const target = findPlace(places, asked)
      if (target === undefined) { sendJson(res, 404, { ok: false, error: 'no-such-place' }); return }
      const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
      const known = [...new Set([
        ...Object.keys(all),
        ...(await readRegistry().catch(() => [] as ExpertRecord[]))
          .filter(row => row.purpose === 'companion')
          .map(row => row.name),
      ])]
      const ownerOfThisHome = HOME_OWNER[target.id]
      const present = known
        .map(who => [who, presenceOf(all, who, now)] as const)
        .filter(([who, row]) => {
          if (who === OWNER) return false
          if (row.until > 0 && now >= row.until) return false
          if (row.place === target.id) return true
          return ownerOfThisHome !== undefined && row.place === HOME_PLACE && ownerOfThisHome === who
        })
        .map(([who]) => who)
      let whoever = ''
      for (const name of present) {
        const row = await readLife(COMPANION_LIFE_ROOT, name, now).catch(() => undefined)
        if (row?.fall !== undefined) { whoever = name; break }
      }
      if (whoever === '') {
        sendJson(res, 400, { ok: false, error: '这儿没人倒着——用不着喊。' })
        return
      }
      /** **只出声**：写一条她听得到的 trace，不动她的身子/状态（§52：只传声、不传身）。 */
      await appendTrace(COMPANION_LIFE_ROOT, whoever, {
        at: now, kind: 'heard',
        summary: '他喊了我一声：「撑住，起来。」',
        payload: { by: OWNER, voice: true },
      }).catch(() => undefined)
      const line = '你喊了她一声——她听见了。'
      console.log(`${config.prefix} room.help place=${target.id} target=${whoever} kind=voice`)
      sendJson(res, 200, { ok: true, line, target: whoever })
    },
  })
  ctx.effect(() => () => offRoomHelp())

  /**
   * 这世上有哪几个地方、谁看着、什么规矩、此刻谁在。
   *
   * 为什么要有这个接口：老板现在只看得到"她慢"，看不到"她为什么慢"。
   * 一个地方有掌柜、有规矩，她那句短回复才有分量——**世界得先露出来，人才能被理解**。
   *
   * 只读：这里不改任何状态。谁在哪儿是别人自己走过去的，不是这个面板安排的。
   */
  const offPlaces = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/world/places',
    handler: async (_req, res) => {
      const now = Date.now()
      const places = await seedPlacesIfEmpty(COMPANION_LIFE_ROOT).catch(() => [])
      const { presence: all } = await presenceWithGuestsAt(now)
      /** 此刻谁在哪儿；时间到了的人算已经回来（不能挂着一个永久的"在外面"）。 */
      /**
       * **有记录的人 + 名册里的陪伴型**（2026-11-29 统一口径，与 `/copilot/world/room` 同一处）。
       *
       * 只遍历 `presence.json` 的 key 时，在家的人（没有 `room` 记录）会整片消失，
       * 世界页上就成了"只有李师师那间屋有人"。
       */
      /**
       * **谁这会儿在路上。**
       *
       * 老板 2026-12-13 23:44："去打水的路上能被看到……agent 在路上遇到的可能性
       * 后面要变成现实性。"
       *
       * 这些人按 `presenceOf` 算在出发地（她确实还没到），但地图要能把她们
       * 画在两地之间——所以单给一份时间窗，前端按时钟插值。
       */
      const traveling: { who: string; from: string; to: string; startedAt: number; arriveAt: number }[] = []
      for (const [who, row] of Object.entries(all)) {
        if (row === undefined) continue
        if (who === OWNER) continue
        if (typeof row.departAt !== 'number') continue
        if (row.departAt > now || now >= row.since) continue
        if (row.from === undefined || row.from === row.place) continue
        traveling.push({ who, from: row.from, to: row.place, startedAt: row.departAt, arriveAt: row.since })
      }
      const known = [...new Set([
        ...Object.keys(all),
        ...(await readRegistry().catch(() => [] as ExpertRecord[]))
          .filter(row => row.purpose === 'companion')
          .map(row => row.name),
      ])]
      const here: Record<string, { who: string; since: number; until: number; why: string; doing?: string; fallen?: boolean }[]> = {}
      /** 在路上的人不算在场（同 seed：她在路上，不在任何一间屋里）。 */
      const onTheWayNow = new Set(traveling.map(item => item.who))
      for (const who of known) {
        if (onTheWayNow.has(who)) continue
        const row = presenceOf(all, who, now)
        if (row.until > 0 && now >= row.until) continue
        /** 同 `/copilot/world`：回家的人挂到她自己的私宅上，而不是直接跳过。 */
        const where = row.place === HOME_PLACE ? (OWNER_HOME[who] ?? '') : row.place
        if (where === '') continue
        const list = here[where] ?? []
        const lifeRow = await readLife(COMPANION_LIFE_ROOT, who, now).catch(() => undefined)
        list.push({ who, since: row.since, until: row.until, why: row.why, doing: await doingOf(who, now), ...(lifeRow?.fall === undefined ? {} : { fallen: true }) })
        here[where] = list
      }
      /**
       * **在路上的话**（2026-12-14 18:3x）。
       *
       * 信现在要走一趟路才到手（`MAIL_MS`）；在此之前，这六分钟在世界页上是空的——
       * 老板只看得到"她站在井台"，看不到"有一句话正往她那边走"。
       * 这一栏就是把那段路画出来：谁写给谁、还有几分钟到。
       */
      const post: { from: string; to: string; at: number; deliverAt: number }[] = []
      for (const who of [...known, OWNER]) {
        const box = await readInbox(COMPANION_LIFE_ROOT, who).catch(() => [])
        for (const row of box) {
          if (row.kind === 'receipt') continue
          const due = row.deliverAt ?? row.at
          if (due <= now) continue
          post.push({ from: row.from, to: row.to, at: row.at, deliverAt: due })
        }
      }
      post.sort((left, right) => left.deliverAt - right.deliverAt)
      sendJson(res, 200, {
        ok: true,
        now,
        traveling,
        post: post.slice(0, 8),
        places: places.map(row => ({
          id: row.id,
          name: row.name,
          note: row.note,
          public: row.public,
          keeper: row.keeper ?? '',
          rules: row.rules ?? [],
          hands: row.hands ?? 'full',
          glance: row.glance ?? 0,
          /** 开门到关门的钟点；没写就是一直开着。 */
          hours: row.hours ?? null,
          /** 今天这儿正发生的（面板上也露出来，老板才知道她为什么不回）。 */
          happenings: happeningsOf(row.id, localDay(now), new Date(now).getHours()),
          here: here[row.id] ?? [],
          /**
           * **这间屋是谁的**（私宅的主人在家时才由 here 体现，出门就没了）。
           *
           * 2026-12-13 17:49，老板："跟一个 agent 对话，入口只有一个！只是场景的变化。"
           * 左栏点一个人，就该**去他所在的地方**——前端要按这个名字找到他的屋，
           * 所以这里把主人一起给出去。
           */
          owner: HOME_OWNER[row.id] ?? '',
        })),
      })
    },
  })
  ctx.effect(() => () => offPlaces())

  /**
   * 她在哪儿（轻接口，给聊天界面顶部那行字用）。
   *
   * 为什么不复用 `/companion/life`：那个要读三天的 trace 和日记，
   * 为了显示"约几点回"跑那么重的查询，等于每半分钟翻一次她的全部家底。
   */
  const offWhere = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/companion/where',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const name = url.searchParams.get('name') ?? ''
      if (name === '') { sendJson(res, 400, { ok: false, error: 'name-required' }); return }
      const now = Date.now()
      const all = await readPresence(COMPANION_LIFE_ROOT).catch(() => ({}))
      const row = presenceOf(all, name, now)
      const places = await readPlaces(COMPANION_LIFE_ROOT).catch(() => [])
      const place = findPlace(places, row.place)
      sendJson(res, 200, {
        ok: true,
        away: !isHome(all, name, now),
        name: place?.name ?? (row.place === HOME_PLACE ? '自己的屋子' : '外头'),
        why: row.why,
        until: row.until,
        glance: place?.glance ?? 0,
        line: presenceLine(place, row, now),
      })
    },
  })
  ctx.effect(() => () => offWhere())

  /**
   * R4（2026-12-16）：契约的第三个动词 `decay()` 以前全仓没人调。
   * 每 6 小时扫一遍注册表里带 `decay` 的 provider（它们是**存储层物理清理**，
   * 不是人格遗忘 —— 那仍是 `affective.decay` 的事）。失败只记一行 warn。
   */
  ctx.effect(() => {
    const timer = setInterval(() => {
      const hub = optionalService<{ list(): ProviderManifest[]; get(name: string): unknown }>(ctx, 'memoryProviders')
      void sweepMemoryDecay(hub).then(reports => {
        for (const report of reports) {
          if (report.failed !== undefined) {
            console.warn(`${config.prefix} memory.decay provider=${report.provider} failed: ${report.failed}`)
          } else if (report.pruned > 0) {
            console.log(`${config.prefix} memory.decay provider=${report.provider} pruned=${report.pruned}`)
          }
        }
      }).catch(() => undefined)
    }, 6 * 60 * 60 * 1000)
    timer.unref?.()
    return () => clearInterval(timer)
  })

  /**
   * 启动时给每个陪伴型装上心跳。
   *
   * 为什么必须在启动时做：心跳原来只在"有人跟她说话"时安装，
   * 于是重启之后、老板一直不来，她整个"日子"就是停的——
   * 而"你不来她也过日子"恰恰是这件事的全部意义。所以服务一起来就装。
   */
  ctx.effect(() => {
    const boot = setTimeout(() => {
      void (async () => {
        /**
         * 世界的第一件东西：只投一次，之后全靠流转。
         * 为什么是"一罐白毫"——他自己在对话里提了三次"从山上带下来的"，
         * 把它实体化，是把他的嘴上之物变成手上之物。不是我们发明的剧情。
         */
        const existing = await readWorld(COMPANION_LIFE_ROOT)
        if (existing.length === 0) {
          await writeWorld(COMPANION_LIFE_ROOT, seedThings(Date.now()))
          console.log(`${config.prefix} world.seeded things=1`)
        }
        const rows = await readRegistry().catch(() => [] as ExpertRecord[])
        /**
         * **只有陪伴型装心跳**（2026-12-16 修，鲁班）。
         *
         * 原来这里对名册每一行都 `ensureCompanion` + 立刻 `companionTick`，
         * 日志里于是出现 `companion.boot entity=司墨 kind=task`，
         * 随后每 10 分钟一条 `companion.desire-cross entity=司墨`。
         * `work` / `crew` / `task` 是"被叫一次动一次"的岗位（entities.ts），
         * 没有日子要过、不主动开口——心跳只给 `purpose === 'companion'`。
         *
         * （原注释说"所有实体都要被时间叫醒，不然信没人读"：信只在陪伴型之间走，
         * 而 expert/say 对陪伴型是 409，陪伴型只从屋里进 speakInPlace。）
         */
        for (const row of heartbeatEntities(rows)) {
          ensureCompanion(row.name)
          /** 立刻跳一次：重启后她可能"睡够了却还在睡"，不能让她等半小时才醒。 */
          void companionTick(row.name)
          console.log(`${config.prefix} companion.boot entity=${row.name} kind=${row.purpose ?? 'companion'}`)
        }
      })()
    }, 3_000)
    boot.unref?.()
    return () => clearTimeout(boot)
  })

  const offFactoryProviders = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/providers',
    handler: async (_req, res) => {
      const hub = optionalService<{ list(): ProviderManifest[] }>(ctx, 'memoryProviders')
      sendJson(res, 200, {
        ok: true,
        providers: hub?.list() ?? [],
        hubMounted: hub !== undefined,
      })
    },
  })

  /**
   * 装配蓝图：**七层，每层由谁填**。
   *
   * 老板的原话：装配线不能只有"精确记忆/模糊记忆"两个选项，那是上个世纪的木偶。
   * 这里把"造一个人"摊开给他看：哪层是他定、哪层出厂自带、哪层空着就空着。
   */
  const offFactoryBlueprint = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/blueprint',
    handler: async (_req, res) => {
      const hub = optionalService<{ list(): ProviderManifest[] }>(ctx, 'memoryProviders')
      /**
       * 哪些手**这台机器真的装了**。
       *
       * 不能假装有：全局工具表里没有 web_search/web_fetch，就说明这部署没挂上网能力，
       * 界面上要灰掉并写清"没装"——而不是让人勾完再在出货时报错。
       */
      /**
       * 判断"这台机器有没有这项能力"，要读**正确的工具表**。
       *
       * 踩过一次：无参 `definitions()` 读到的是很窄的一份（不含 web_search），
       * 于是界面上写"这台机器没装"，而 agent 实际能看见它——说错了。
       * 正解：取任一活着 agent 的可见表（它含全局 + 该 scope 的插件工具），
       * 没有 agent 时才退回无参表。两处口径都打日志，方便对照。
       */
      /**
       * 拿"没被收窄的宿主 agent"。
       *
       * 事件里记的那一份不总靠得住：机器重启后，宿主的主会话 agent 可能在我们插件
       * 加载**之前**就建好了，`agent/created` 我们根本没听到——于是清单只剩插件自己
       * 注册的十几件（`complete=false`）。所以这里补一条现场查找：从 `agents.list()`
       * 里挑一个不是我们实体的，用它的可见表。
       */


      const toolsFace = optionalService<{
        definitions(agent?: unknown): readonly { name: string }[]
      }>(ctx, 'tools')
      const bare = toolDefs(toolsFace).map(tool => tool.name) ?? []
      // 先用"没被收窄的宿主 agent"，再退"任一活 agent"，最后才是无参全局表
      const hostVisible = hostAgentForTools === undefined
        ? []
        : (toolDefs(toolsFace, hostScopeNow()).map(tool => tool.name) ?? [])
      const anyAgent = [...entityAgents.values()][0]
      const visible = hostVisible.length > 0
        ? hostVisible
        : anyAgent === undefined ? [] : (toolDefs(toolsFace, anyAgent).map(tool => tool.name) ?? [])
      const globalNames = visible.length > 0 ? visible : bare
      const probeFace = toolsFace as unknown as {
        get?(name: string, scope?: unknown): { name: string } | undefined
      }
      console.log(`${config.prefix} blueprint.tools bare=${bare.length} visible=${visible.length} web=${String(globalNames.includes('web_search'))} getBare=${String(probeFace.get?.('web_search') !== undefined)} getHost=${String(hostAgentForTools !== undefined && probeFace.get?.('web_search', hostAgentForTools) !== undefined)}`)
      const globalTools = new Set(globalNames)
      /**
       * 一个包能不能用，是**两件事**：
       * 1. 这台机器装了这些工具吗（工具表里有没有）；
       * 2. 策略放行吗（rbac 对当前角色怎么判）。
       *
       * 只报第一件会误导：装了但策略拒绝，勾了也白搭；只报第二件更糟：
       * 策略里写了但机器没装，出货必然失败。
       */
      const guard = optionalService<{ rules(): RbacRulesFace }>(ctx, 'rbacGuard')
      const rules = guard?.rules()
      const decisionFor = (tool: string): 'allow' | 'ask' | 'deny' => {
        const rows = rules?.roles?.['admin'] ?? []
        for (const row of rows) {
          // 只支持我们实际用到的匹配：精确名或 `*`
          if (row.tool === tool || row.tool === '*') return row.decision
        }
        return rules?.defaultDecision ?? 'deny'
      }
      const handPacks = HAND_PACKS.map(pack => {
        const installed = pack.tools.every(tool => globalTools.has(tool))
        const decisions = pack.tools.map(decisionFor)
        const policy: 'allowed' | 'ask' | 'denied' = pack.tools.length === 0
          ? 'allowed'
          : decisions.every(row => row === 'allow') ? 'allowed'
            : decisions.includes('deny') ? 'denied' : 'ask'
        /**
         * 跑命令还有第三件事：**这台机器跑得起来吗**。
         * 装了、放行了，但沙箱起不来——那就如实说"环境挡着"，
         * 而不是等它跑到一半报 SANDBOX_UNAVAILABLE。
         */
        const envBlocked = pack.id === 'shell' && !sandboxProbe().ok ? sandboxProbe().detail : null
        return { ...pack, available: installed, policy, envBlocked }
      })
      sendJson(res, 200, {
        ok: true,
        /**
         * 第 4 层的选项在这里合并：静态那几门 + 启动时导入的真手艺。
         * 为什么不在 LAYERS 里写死：导入目录是运行时的，写死就等于把那几门当成常量。
         */
        layers: LAYERS.map(layer => layer.id === 'skill'
          ? {
            ...layer,
            fields: layer.fields.map(field => field.key === 'skills'
              ? {
                ...field,
                options: [
                  ...(field.options ?? []),
                  ...importedSkills.map(skill => ({
                    value: skill.id,
                    label: `${skill.name}（导入）`,
                    note: skill.when,
                    needs: skill.needs,
                  })),
                ],
              }
              : field),
          }
          : layer),
        // 陪伴岗位要单独给的几项（性别/名字/年龄/性格/风格）
        /**
         * 第 4 层的选项 = 平台自写的那几门 + **导入的真手艺**。
         * 导入的单独标注来源，别让人以为是我们自己编的。
         */
        skillsNote: importedSkills.length === 0
          ? '还没有导入外部手艺——现在只有平台自写的常识'
          : `已导入 ${importedSkills.length} 门外部手艺（Apache 2.0，来自 anthropics/skills）`,
        companionExtra: COMPANION_EXTRA,
        // 能力包：前端按"能干什么"渲染，不暴露工具名
        handPacks,
        providers: hub?.list() ?? [],
      })
    },
  })

  const offFactoryAttach = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/factory/attach',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { purpose?: unknown; provider?: unknown; previous?: unknown }
      try {
        body = await readJson(req) as typeof body
      } catch {
        sendJson(res, 400, { ok: false, error: 'bad-request' })
        return
      }
      const purpose = body.purpose === 'companion' ? 'companion' : 'work'
      const hub = optionalService<{
        list(): ProviderManifest[]
        get(name: string): { snapshot(): Promise<readonly unknown[]> } | undefined
      }>(ctx, 'memoryProviders')
      const manifest = hub?.list().find(item => item.name === body.provider)
      const verdict = canAttach({ precision: precisionFor(purpose) } as MemoryRequirement, manifest)

      let migration: { total: number; portable: number; lossy: boolean; loss: readonly string[] } | undefined
      const previous = typeof body.previous === 'string' ? hub?.get(body.previous) : undefined
      if (previous !== undefined) {
        const records = await previous.snapshot().catch(() => [])
        if (records.length > 0) {
          migration = {
            total: records.length,
            portable: records.length,
            lossy: true,
            loss: ['lose-association'],
          }
        }
      }

      console.log(`${config.prefix} attach purpose=${purpose} provider=${String(body.provider)} → ${verdict.ok ? 'ok' : verdict.code}`)
      sendJson(res, verdict.ok ? 200 : 409, {
        ok: verdict.ok,
        purpose,
        provider: manifest?.name ?? null,
        ...verdict.ok ? {} : { code: verdict.code, detail: verdict.detail },
        ...migration === undefined ? {} : { migration },
      })
    },
  })

  /**
   * MemPalace: what the shopkeeper remembers about one boss.
   *
   * Opened once per plugin instance (the facility enforces one open per name). When
   * `storageDomain` is not mounted the routes answer 503 rather than pretending —
   * a memory that silently forgets is worse than one that says it is off.
   *
   * **This is not the audit trail**: the palace fades and can be erased per person,
   * while `policy/applied` / `budget/applied` never fade. They are separate domains
   * on purpose (see `mempalace.ts`).
   */
  interface PalaceTables {
    profiles: { get(key: string): ProfileRow | undefined; put(key: string, value: ProfileRow): Promise<void>; delete(key: string): Promise<boolean>; entries(): IterableIterator<[string, ProfileRow]> }
    commitments: { get(key: string): CommitmentRow | undefined; put(key: string, value: CommitmentRow): Promise<void>; delete(key: string): Promise<boolean>; entries(): IterableIterator<[string, CommitmentRow]> }
    interactions: { get(key: string): InteractionRow | undefined; put(key: string, value: InteractionRow): Promise<void>; delete(key: string): Promise<boolean>; entries(): IterableIterator<[string, InteractionRow]> }
  }

  /** The tunables, resolved from plugin config once. */
  const recallConfig: RecallConfig = {
    halfLifeDays: {
      utterance: config.recall.utteranceHalfLifeDays,
      episode: config.recall.episodeHalfLifeDays,
      preference: config.recall.preferenceHalfLifeDays,
      fact: config.recall.factHalfLifeDays,
      belief: config.recall.beliefHalfLifeDays,
      relation: config.recall.relationHalfLifeDays,
      world: config.recall.worldHalfLifeDays,
    },
    gate: config.recall.similarityGate,
    importanceBoost: config.recall.importanceBoost,
    limit: config.recall.limit,
  }
  const initiativeConfig: InitiativeConfig = {
    threshold: config.initiative.threshold,
    cooldownHours: config.initiative.cooldownHours,
    threadCap: config.initiative.threadCap,
    absenceFullDays: config.initiative.absenceFullDays,
    staleDays: config.initiative.staleDays,
    weights: DEFAULT_INITIATIVE.weights,
    dismissCooldownHours: config.initiative.dismissCooldownHours,
    dismissPenalty: config.initiative.dismissPenalty,
    dismissWindowDays: config.initiative.dismissWindowDays,
  }

  /** One palace table set, kept as a promise so the open happens once. */
  let palace: Promise<PalaceTables | undefined> | undefined
  const openPalace = (): Promise<PalaceTables | undefined> => {
    palace ??= (async () => {
      const facility = optionalService<{ open(spec: unknown): Promise<unknown> }>(ctx, 'storageDomain')
      if (facility === undefined) {
        console.error(`${config.prefix} mem-palace unavailable: storageDomain is not mounted`)
        return undefined
      }
      const domain = await facility.open(palaceDomain) as {
        table(name: string): unknown
        close(): Promise<void>
      }
      ctx.effect(() => () => { void domain.close() })
      console.log(`${config.prefix} mem-palace open: domain=${PALACE_DOMAIN_NAME}`)
      return {
        profiles: domain.table(PALACE_TABLES.profiles) as PalaceTables['profiles'],
        commitments: domain.table(PALACE_TABLES.commitments) as PalaceTables['commitments'],
        interactions: domain.table(PALACE_TABLES.interactions) as PalaceTables['interactions'],
      }
    })().catch(error => {
      console.error(`${config.prefix} mem-palace failed to open: ${String(error)}`)
      return undefined
    })
    return palace
  }

  /**
   * The counter's facts: how to greet, and the three things worth saying.
   *
   * Facts only — the sentence is built on the client (`copy.js`), same split as every
   * other screen in this plugin.
   */
  const offShopfront = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/shopfront',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const handle = url.searchParams.get('user') ?? 'guest'
      const tenant = tenantOf(url.searchParams.get('sessionId') ?? undefined) ?? 'default'
      const tables = await openPalace()

      let address: string | undefined
      let manner = 'unknown'
      let visits = 0
      /** When he last stood here, before this visit overwrites it. */
      let profileSeen: number | undefined
      const pendingThreads: { what: string; at: number }[] = []

      const provider = shopkeeperProvider()
      if (provider !== undefined) {
        // Facts come from the provider; visits and threads still come from the palace.
        const facts = await readProviderFacts(provider, tenant, handle)
        address = facts.address
        manner = facts.manner ?? 'unknown'
      }
      if (tables !== undefined) {
        const key = userKey(tenant, handle)
        const profile = tables.profiles.get(key)
        if (provider === undefined) {
          address = profile?.address
          manner = profile?.manner ?? 'unknown'
        }
        visits = profile?.visits ?? 0
        profileSeen = profile?.lastSeenAt
        for (const [, row] of tables.commitments.entries()) {
          if (row.userHandle !== handle || row.tenantId !== tenant) continue
          if (row.status !== 'pending') continue
          pendingThreads.push({
            what: row.what,
            at: row.updatedAt,
            ...row.deadline === undefined ? {} : { deadline: row.deadline },
          })
        }
        // A look at the counter is a visit; recording it here keeps the client dumb.
        if (profile !== undefined) {
          await tables.profiles.put(key, { ...profile, visits: profile.visits + 1, lastSeenAt: Date.now() })
        }
      }

      /**
       * Whether he may open his mouth, decided by a number (see `initiative.ts`).
       *
       * The counter still greets on arrival — that is not "initiative", it is answering
       * the door. This decides the *extra* line about a thread he owes, which is the
       * part a person can refuse.
       */
      const decision = shouldSpeak(
        {
          threads: pendingThreads,
          ...profileSeen === undefined ? {} : { lastSeenAt: profileSeen },
          dismissalsInWindow: 0,
        },
        { now: Date.now(), config: initiativeConfig },
      )

      sendJson(res, 200, {
        ok: true,
        tenantId: tenant,
        userHandle: handle,
        ...address === undefined ? {} : { address },
        manner,
        visits,
        pendingThreads: pendingThreads.slice(0, 3),
        staff: { experts: 0, teams: 0 },
        // Facts only: the page turns `speak`/`stale` into a sentence.
        speak: { speak: decision.speak, reason: decision.reason, stale: decision.stale },
      })
    },
  })

  /** Read the palace for one person, for the "what I remember" panel. */
  const offMemory = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/profile',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const handle = url.searchParams.get('user') ?? 'guest'
      const tenant = tenantOf(url.searchParams.get('sessionId') ?? undefined) ?? 'default'
      const tables = await openPalace()
      if (tables === undefined) {
        sendJson(res, 503, { ok: false, error: 'memory-unavailable', detail: 'storageDomain is not mounted' })
        return
      }
      const key = userKey(tenant, handle)
      const provider = shopkeeperProvider()
      const fromProvider = provider === undefined ? undefined : await readProviderFacts(provider, tenant, handle)
      const palaceProfile = tables.profiles.get(key)
      /**
       * The profile the client sees is the provider's facts, with the palace's visit
       * counts kept for the greeting. A provider without an address means the palace
       * has never been told one either — so `null` stays honest.
       */
      const profile = provider === undefined
        ? palaceProfile ?? null
        : (fromProvider?.address === undefined && fromProvider?.manner === undefined && (fromProvider?.interests.length ?? 0) === 0)
            ? null
            : {
                tenantId: tenant,
                userHandle: handle,
                ...fromProvider?.address === undefined ? {} : { address: fromProvider.address },
                manner: fromProvider?.manner ?? 'unknown',
                visits: palaceProfile?.visits ?? 0,
                firstSeenAt: palaceProfile?.firstSeenAt ?? Date.now(),
                lastSeenAt: palaceProfile?.lastSeenAt ?? Date.now(),
                interests: (fromProvider?.interests ?? []).map(item => ({ ...item, weight: 1 })),
                corrections: palaceProfile?.corrections ?? [],
              }
      sendJson(res, 200, {
        ok: true,
        provider: provider === undefined ? 'palace' : SHOPKEEPER_PROVIDER,
        profile,
        commitments: [...tables.commitments.entries()]
          .filter(([, row]) => row.userHandle === handle && row.tenantId === tenant)
          .map(([, row]) => row)
          .sort((left, right) => right.updatedAt - left.updatedAt),
      })
    },
  })

  /**
   * One turn's deposit, applied mechanically.
   *
   * No model call, no summarisation: the turn already produced this structure, and
   * this route is where the rules live (address from the user only, no payloads).
   * A refused piece is reported, never repaired.
   */
  const offDeposit = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/deposit',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { user?: unknown; sessionId?: unknown; deposit?: unknown }
      try {
        body = await readJson(req) as typeof body
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }
      const handle = typeof body.user === 'string' && body.user !== '' ? body.user : 'guest'
      const tenant = tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined) ?? 'default'
      const deposit = (typeof body.deposit === 'object' && body.deposit !== null ? body.deposit : {}) as Deposit

      const tables = await openPalace()
      if (tables === undefined) {
        sendJson(res, 503, { ok: false, error: 'memory-unavailable', detail: 'storageDomain is not mounted' })
        return
      }

      const result = sanitizeDeposit(deposit)
      const now = Date.now()
      const key = userKey(tenant, handle)

      /**
       * Facts and preferences go to the **provider** (durable, recallable); the
       * commitment list stays in the palace. Two stores on purpose: see §40.
       */
      const provider = shopkeeperProvider()
      if (provider !== undefined) {
        const remember = (kind: 'fact' | 'preference', text: string, importance: number) =>
          provider.remember({
            id: idOf(tenant, handle, kind, text),
            tenantId: tenant, userHandle: handle, kind, text, at: now, importance,
          })
        if (result.accepted.address !== undefined) await remember('fact', ADDRESS_PREFIX + result.accepted.address, 0.9)
        if (result.accepted.manner !== undefined) await remember('fact', MANNER_PREFIX + result.accepted.manner, 0.5)
        for (const topic of result.accepted.interests) await remember('preference', topic, 0.5)
      }
      const existing = tables.profiles.get(key)
      const next = foldProfile(existing, result.accepted, now, { tenantId: tenant, userHandle: handle })
      await tables.profiles.put(key, next)

      for (const what of result.accepted.commitments) {
        const id = `c-${now}-${Math.random().toString(36).slice(2, 8)}`
        await tables.commitments.put(id, {
          id, tenantId: tenant, userHandle: handle,
          type: deposit.commitments?.find(item => item.what === what)?.type ?? 'REMINDER',
          what, status: 'pending', createdAt: now, updatedAt: now, history: [],
        })
      }
      for (const pointer of result.accepted.interactions) {
        const [kind, ref] = pointer.split(':') as [InteractionRow['kind'], string]
        const id = `i-${now}-${Math.random().toString(36).slice(2, 8)}`
        await tables.interactions.put(id, {
          id, tenantId: tenant, userHandle: handle, at: now,
          kind, ref, outcome: kind === 'expert' || kind === 'team' ? 'handed-off' : 'done',
        })
      }

      console.log(`${config.prefix} deposit user=${handle} kept=${result.accepted.interests.length + result.accepted.commitments.length + result.accepted.interactions.length} rejected=${result.rejected.length}`)
      sendJson(res, 200, { ok: true, accepted: result.accepted, rejected: result.rejected })
    },
  })

  /**
   * 记忆宫殿回退：没有挂 provider 时用宫殿表排一次（旧的 rankMemories 路径）。
   *
   * 这条分支以前住在 `/copilot/memory/recall` 的内部；路由统一到 `runRecallFlow` 之后，
   * 它被抽成函数，避免同一个路径注册两次（那会让"新流程有没有生效"变成未知数）。
   */
  const palaceRecall = async (
    tables: NonNullable<Awaited<ReturnType<typeof openPalace>>>,
    tenant: string,
    handle: string,
    query: string,
  ): Promise<unknown[]> => {
    const key = userKey(tenant, handle)
    const profile = tables.profiles.get(key)
    const candidates = [
      ...(profile?.interests ?? []).map(interest => ({
        id: `interest:${interest.topic}`,
        kind: 'preference' as const,
        similarity: similarityOf(query, interest.topic),
        at: interest.lastAt,
        importance: Math.min(1, interest.weight / 10),
        text: interest.topic,
      })),
      ...[...tables.commitments.entries()]
        .filter(([, row]) => row.userHandle === handle && row.tenantId === tenant)
        .map(([id, row]) => ({
          id,
          kind: 'episode' as const,
          similarity: similarityOf(query, row.what),
          at: row.updatedAt,
          importance: row.status === 'pending' ? 0.6 : 0.3,
          text: row.what,
        })),
      ...[...tables.interactions.entries()]
        .filter(([, row]) => row.userHandle === handle && row.tenantId === tenant)
        .map(([id, row]) => ({
          id,
          kind: 'episode' as const,
          similarity: similarityOf(query, `${row.kind} ${row.ref}`),
          at: row.at,
          importance: 0.3,
          text: `${row.kind}:${row.ref}`,
        })),
    ]

    return rankMemories(candidates, { now: Date.now(), config: recallConfig })
  }

  /** Forget: the boss may erase any of it. The audit trail is untouched. */
  const offForget = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/memory/forget',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { user?: unknown; sessionId?: unknown }
      try {
        body = await readJson(req) as typeof body
      } catch {
        sendJson(res, 400, { ok: false, error: 'bad-request' })
        return
      }
      const handle = typeof body.user === 'string' && body.user !== '' ? body.user : 'guest'
      const tenant = tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined) ?? 'default'
      const tables = await openPalace()
      if (tables === undefined) {
        sendJson(res, 503, { ok: false, error: 'memory-unavailable', detail: 'storageDomain is not mounted' })
        return
      }
      const removedProfile = await tables.profiles.delete(userKey(tenant, handle))
      let removedThreads = 0
      for (const [id, row] of tables.commitments.entries()) {
        if (row.userHandle === handle && row.tenantId === tenant) {
          await tables.commitments.delete(id)
          removedThreads += 1
        }
      }
      console.log(`${config.prefix} forget user=${handle} profile=${removedProfile} threads=${removedThreads}`)
      sendJson(res, 200, { ok: true, removedProfile, removedThreads })
    },
  })

  const offWelcome = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/welcome',
    handler: async (req, res) => {
      /**
       * 登录态闸门（旧宿主契约）：connection 服务若有 authorizeIndex，
       * 它说不放行就当场丢请求——不回包、不渲染。
       * 0.3 基座在宿主侧判登录态，服务上没有这个方法时按放行处理。
       */
      const gate = optionalService<{ authorizeIndex?: (req: IncomingMessage, res: ServerResponse) => boolean }>(ctx, 'connection')
      if (typeof gate?.authorizeIndex === 'function' && gate.authorizeIndex(req, res) === false) return
      const url = new URL(req.url ?? '/', 'http://localhost')
      const header = typeof req.headers?.['accept-language'] === 'string'
        ? req.headers['accept-language']
        : undefined
      const lang = url.searchParams.get('lang') ?? header
      const sessionId = url.searchParams.get('sessionId') ?? undefined
      if (!servesLanguage(lang)) {
        // Not an error: this release simply has no English voice yet.
        sendJson(res, 200, { ok: true, enabled: false, reason: 'zh-only' })
        return
      }

      let facts
      try {
        facts = await welcome.facts(sessionId)
      } catch (error) {
        console.error(`${config.prefix} welcome failed: ${String(error)}`)
        sendJson(res, 503, { ok: false, error: 'welcome-unavailable', detail: String(error).slice(0, 200) })
        return
      }
      // Facts only: the client owns every word on this screen.
      sendJson(res, 200, { ok: true, enabled: true, facts })
    },
  })

  /**
   * Pick one of the candidates `/copilot/plan` listed.
   *
   * Read-only, like planning itself. The route re-validates the
   * chosen index against the *current* document rather than trusting the client —
   * the policy file can change between listing and choosing.
   */
  const offChoose = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/plan/choose',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }

      const guard = optionalService<{
        rules(): RbacRulesFace
        evaluate?(document: RbacRulesFace | undefined, input: {
          role: string | undefined
          toolName: string
          args: unknown
        }): { kind: 'allow' | 'ask' | 'deny' }
      }>(ctx, 'rbacGuard')
      if (guard === undefined || typeof guard.evaluate !== 'function') {
        sendJson(res, 503, { ok: false, error: 'plan-unavailable' })
        return
      }

      let body: { intent?: unknown; ruleIndex?: unknown }
      try {
        body = await readJson(req) as { intent?: unknown; ruleIndex?: unknown }
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }

      const intent = body.intent as PlanIntent | undefined
      const ruleIndex = typeof body.ruleIndex === 'number' ? body.ruleIndex : Number.NaN
      if (intent === undefined || typeof intent !== 'object' || !Number.isInteger(ruleIndex)) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: 'intent and ruleIndex are required' })
        return
      }

      const evaluate = guard.evaluate.bind(guard)
      const plan = planFromChoice(intent, {
        rules: guard.rules(),
        evaluate: (document, input) => evaluate(document, input),
      }, ruleIndex)
      console.log(`${config.prefix} plan/choose action=${intent.action} index=${ruleIndex} → ${plan.kind}`)
      sendJson(res, 200, { ok: true, plan })
    },
  })

  /**
   * Write one planned change to `rbac.yaml` — or undo one.
   *
   * Undo is the same route with the inverse patch the previous 200 returned, which
   * is why the write path has no second implementation to drift. Four gateways
   * stand in front of the file: authenticated browser, a role allowed to write
   * (`authorizeWriter`, answered by rbac-guard), a patch that still describes the
   * file on disk, and a reload that can be observed. Any of them failing means
   * nothing changed — or that the backup went back.
   */
  const offApply = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/apply',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }

      let body: {
        patch?: unknown
        /** A card that is a batch (dead-rule cleanup) sends its changes together. */
        patches?: unknown
        /** Manual gear: the text the editor loaded. */
        base?: unknown
        /** Manual gear: the text the user wants. Read as one PatchOp, or refused. */
        text?: unknown
        sessionId?: unknown
        intent?: { utterance?: unknown; source?: unknown; undo?: unknown; action?: unknown }
      }
      try {
        body = await readJson(req) as typeof body
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }

      const auth = authorizeWriter(
        optionalService<RoleLookup>(ctx, 'rbacGuard'),
        { writeRoles: config.writeRoles },
        typeof body.sessionId === 'string' ? body.sessionId : undefined,
      )
      if (!auth.ok) {
        console.error(`${config.prefix} apply refused: ${auth.code}`)
        sendJson(res, auth.status, { ok: false, error: auth.code, detail: auth.detail })
        return
      }

      const guard = optionalService<{
        rules(): RbacRulesFace
        rulesPath?(): string
        evaluate?(document: RbacRulesFace | undefined, input: {
          role: string | undefined
          toolName: string
          args: unknown
        }): DecisionFace
      }>(ctx, 'rbacGuard')
      if (guard === undefined || typeof guard.evaluate !== 'function' || typeof guard.rulesPath !== 'function') {
        sendJson(res, 503, { ok: false, error: 'apply-unavailable', detail: 'rbac-guard (with evaluate and rulesPath) is not mounted' })
        return
      }

      /**
       * Two ways in, one change out.
       *
       * The guide sends the patch its card was built from. The manual editor sends
       * the document it loaded and the document the user typed; `diffToPatch` reads
       * that as exactly one change, and refuses when it cannot. Everything below
       * this line is identical for both — which is the point: the editor does not
       * get its own write path.
       */
      /** One card, one write: a batch is applied atomically or not at all. */
      let patches: readonly PatchOp[] = []
      let editCode: DiffCode | undefined
      let editDetail: string | undefined
      let edited = false
      if (Array.isArray(body.patches)) {
        const parsed = body.patches.map(parsePatch)
        if (parsed.length === 0 || parsed.some(item => item === undefined)) {
          sendJson(res, 400, { ok: false, error: 'bad-patch', detail: 'one of the changes is not one this writer understands' })
          return
        }
        patches = parsed as PatchOp[]
      } else {
        const one = parsePatch(body.patch)
        if (one !== undefined) patches = [one]
      }

      if (patches.length === 0 && typeof body.base === 'string' && typeof body.text === 'string') {
        edited = true
        const base: string = body.base
        const typed: string = body.text
        // An editor works on the text it loaded. If the file has moved since, the diff
        // would be derived from a stale document — and an insert carries no `before`
        // for the writer's own check to catch that.
        const current = await readFile(guard.rulesPath(), 'utf8').catch(() => undefined)
        if (current !== base) {
          sendJson(res, 409, {
            ok: false,
            kind: 'conflict',
            error: 'file-changed',
            detail: 'the document changed since it was loaded',
          })
          return
        }
        const diff = diffToPatch(base, typed)
        if (diff.ok) patches = [diff.patch]
        else {
          editCode = diff.code
          editDetail = diff.detail
        }
      }
      if (patches.length === 0) {
        sendJson(res, editCode === 'no-change' ? 400 : 422, {
          ok: false,
          error: editCode ?? 'bad-patch',
          detail: editDetail ?? 'the patch is not a change this writer understands',
        })
        return
      }

      const utterance = typeof body.intent?.utterance === 'string' ? body.intent.utterance.trim().slice(0, 500) : undefined
      // A change that came from text (not from a card) is a manual edit, whatever the
      // caller calls it. The audit record has to say which gear produced the change.
      const source: 'plan' | 'manual' = body.intent?.source === 'manual' || edited ? 'manual' : 'plan'
      const undo = body.intent?.undo === true
      // The cleanup card's whole claim is "removing these changes nothing"; the writer
      // checks that claim against the engine before touching the file.
      const expectNoEffect = body.intent?.action === 'rbac.remove-dead-rules'

      const path = guard.rulesPath()
      const evaluate = guard.evaluate.bind(guard)
      const started = Date.now()
      const fault = takeFault()

      const deps: ApplyDeps = {
        path,
        read: () => readFile(path, 'utf8'),
        backup: text => writeBackup(path, text, config.backupKeep),
        write: text => writeAtomic(path, text),
        restore: async (backupPath) => {
          await writeAtomic(path, await readFile(backupPath, 'utf8'))
        },
        rules: () => guard.rules(),
        evaluate: (document, input) => evaluate(document, input),
        reloadTimeoutMs: config.reloadTimeoutMs,
        pollMs: config.reloadPollMs,
        sleep: ms => new Promise<void>(resolve => {
          const timer = setTimeout(resolve, ms)
          timer.unref?.()
        }),
        now: () => Date.now(),
        ...fault === undefined ? {} : { fault },
      }

      const outcome: ApplyOutcome = await applyPatchesToFile(patches, deps, {
        // An undo puts a rule back where it came from: the planner's insertion rules
        // do not apply to history. A hand edit chose its own line, and only has to be
        // somewhere the rule can fire.
        ...undo ? { insert: 'restore' as const } : edited ? { insert: 'anywhere' as const } : {},
        ...expectNoEffect ? { expectNoEffect: true } : {},
      })
      let audited = false
      if (outcome.kind === 'applied') {
        // Every write changes what the first screen is allowed to claim — and the
        // "看底层配置" disclosure would otherwise quote the pre-write document for
        // the rest of its 30 s cache.
        welcome.invalidate()
        policySourceCache = undefined
        // The one line an investigation starts from: who changed the rules, with
        // which words, and where. One record per change, because "which rules went
        // away" is the question an auditor asks of a batch.
        // Best effort on the bus, never on the write.
        const bus = optionalService<AuditBusFace>(ctx, 'auditBus')
        for (const patch of patches) {
          const emitted = emitPolicyWrite(
            bus,
            {
              undo,
              sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
              role: auth.role,
              roleDescription: guard.rules().roleDescriptions?.[auth.role],
              source,
              utterance,
              file: outcome.path,
              patch,
              backup: outcome.backup,
              bytes: outcome.bytes,
              reloadMs: outcome.reloadMs,
              tenantId: tenantOf(typeof body.sessionId === 'string' ? body.sessionId : undefined),
            },
            Date.now(),
          )
          audited = audited || emitted
        }
      }

      console.log(
        `${config.prefix} apply by=${auth.role} ops=${patches.map(item => item.op).join('+')}`
        + ` → ${outcome.kind}`
        + `${outcome.kind === 'applied' ? ` bytes=${outcome.bytes} reloadMs=${outcome.reloadMs} probes=${outcome.probes}` : ''}`
        + `${outcome.kind === 'rolled-back' ? ` cause=${outcome.cause} restored=${outcome.restored}` : ''}`
        + `${outcome.kind === 'conflict' ? ` code=${outcome.code}` : ''}`
        + ` source=${source}${undo ? ' undo' : ''} audited=${audited}`
        + ` path=${path} elapsedMs=${Date.now() - started}`,
      )
      sendJson(res, outcome.status, { ...outcome, ok: outcome.kind === 'applied' })
    },
  })

  /**
   * The policy document, as text, for the manual gear's editor.
   *
   * A read, not a write: the same posture as the welcome screen's "看底层配置"
   * disclosure, but uncached — an editor that silently showed a 30 s-old document
   * would make every save look like a conflict, or worse, look clean.
   *
   * Size is a refusal rather than a truncation: an editor must never let someone
   * save a document that the server shortened behind their back.
   */
  const offPolicy = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/policy',
    handler: async (_req, res) => {
      const guard = optionalService<{ rulesPath?(): string }>(ctx, 'rbacGuard')
      if (guard?.rulesPath === undefined) {
        sendJson(res, 503, { ok: false, error: 'policy-unavailable', detail: 'rbac-guard is not mounted' })
        return
      }

      let path: string
      let text: string
      try {
        path = guard.rulesPath()
        text = await readFile(path, 'utf8')
      } catch (error) {
        sendJson(res, 503, { ok: false, error: 'policy-unreadable', detail: String(error).slice(0, 200) })
        return
      }
      if (text.length > config.editorMaxChars) {
        sendJson(res, 413, { ok: false, error: 'policy-too-large', detail: `${text.length} chars > ${config.editorMaxChars}` })
        return
      }
      // Facts only: the client owns every word, including the editor's.
      sendJson(res, 200, { ok: true, path, text, bytes: Buffer.byteLength(text) })
    },
  })

  /**
   * Where the dead rules are, for the editor's gutter.
   *
   * The same analysis the check-up table uses, mapped to line numbers — a highlighter
   * that disagreed with the table would be worse than none. The text is whatever the
   * editor currently holds, so the marks follow typing rather than the last save.
   */
  const offAnalyze = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/policy/analyze',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      let body: { text?: unknown }
      try {
        body = await readJson(req) as { text?: unknown }
      } catch (error) {
        sendJson(res, 400, { ok: false, error: 'bad-request', detail: String(error).slice(0, 200) })
        return
      }
      if (typeof body.text !== 'string' || body.text.length > config.editorMaxChars) {
        sendJson(res, 400, { ok: false, error: 'text-required' })
        return
      }
      const marks = deadMarksOf(body.text)
      sendJson(res, 200, { ok: true, marks, count: marks.length })
    },
  })

  /**
   * The board, for a projector.
   *
   * A standalone document rather than another slot: it opens in its own tab, needs no
   * shell, and survives the shell being on a different page. It carries no data — the
   * facts come from the endpoint below, so the page renders and the server decides.
   */
  const offDashboard = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/dashboard',
    handler: (_req, res) => {
      const html = renderDashboardHtml()
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      })
      res.end(html)
    },
  })

  /**
   * The board's numbers.
   *
   * Aggregated here so the page cannot become a second reading of the audit trail; the
   * window is "since local midnight", applied to whatever the ring still holds — and
   * the response says how much was scanned, which is the honest way to say "this is a
   * screen buffer, not the day's ledger".
   */
  const offDashboardFacts = ctx.webServer.register({
    kind: 'exact',
    path: '/copilot/dashboard/facts',
    handler: async (_req, res) => {
      const bus = optionalService<{ recent?: (limit?: number) => readonly ActivityRow[] | undefined }>(ctx, 'auditBus')
      let rows: readonly ActivityRow[] = []
      try {
        rows = bus?.recent?.(200) ?? []
      } catch (error) {
        console.error(`${config.prefix} dashboard could not read the ring: ${String(error)}`)
      }

      let budget: { limit: number; used: number; reserved: number; available: number; observedSince?: number | null } | undefined
      try {
        const snapshot = await optionalService<{ snapshot(): Promise<typeof budget> }>(ctx, 'tenantBudget')?.snapshot()
        budget = snapshot ?? undefined
      } catch {
        // A slow or broken ledger is "unavailable", never a zero line.
        budget = undefined
      }

      sendJson(res, 200, dashboardFacts(rows, budget, Date.now()))
    },
  })

  ctx.effect(() => () => {
    offEdges()
    offThreads()
    offThreadEpoch()
    offVoiceSay()
    offProactiveGet()
    offProactiveAck()
    offCompanionLife()
    companionTools?.dispose()
    offShot()
    offHealth()
    offIntent()
    offBudget()
    offPlan()
    offChoose()
    offApply()
    offPolicy()
    offAnalyze()
    offDashboard()
    offDashboardFacts()
    offWelcome()
    offShopfront()
    offMemory()
    offDeposit()
    offForget()
    offExpertSay()
    offGoods()
    offGift()
    offExpertConfigure()
    offFactoryProviders()
    offMemoryRecall()
    offAuditExport()
    offRawList()
    offProvenance()
    offRevoke()
    offEntities()
    offEntityState()
    offEntityHands()
    offDenialProbe()
    offEntityContext()
    offEntitySay()
    offFreezeProbe()
    offAgentError()
    offPersonaState()
    offBodyState()
    offReflectNow()
    offActNow()
    offBodyGen()
    offPersonaTired()
    offToolPipeProbe()
    offCreatedProbe()
    offAttachPersona()
    offHeaderProbe()
    offAgentTurnProbe()
    offArmorProbe()
    offFactoryBlueprint()
    offFactoryAttach()
    offFactoryShip()
    offFactoryScrap()
    offEntityWorld()
    offEntitySpec()
    offFactoryTools()
    offMemoryRecallTool()
    offFactoryInventory()
    offFactoryInspect()
    offStaffHire()
    offStaffFire()
    offStaffList()
    offCrew()
    offDramaList()
    offDramaState()
    offDramaPage()
    offWorld()
    offScene()
    offPortrait()
    offJianxiu()
    offDramaRun()
    offDramaPick()
    offDramaCompose()
    offDramaDub()
    offDramaAdopt()
    offDramaLedger()
    offDramaMedia()
    offShiftCreate()
    offShiftList()
    offFactoryInspections()
    offFactoryRules()
    offFactoryReap()
    offPulse()
    offPulseBody()
    offPulseContext()
    offPulsePage()
    offRoomSayAs()
  })

  console.log(
    `${config.prefix} active: provider=${currentModel().provider} model=${currentModel().model} allowWrite=policy `
    + `writeRoles=${config.writeRoles.join(',') || 'none'} backups=${config.backupKeep} entry=${config.budgetEntryId} `
    + `shopkeeperMemory=${shopkeeperProvider() === undefined ? 'palace-fallback' : SHOPKEEPER_PROVIDER} `
    + 'routes=/copilot/health,/copilot/intent,/copilot/plan,/copilot/plan/choose,/copilot/apply,/copilot/policy,/copilot/dashboard,/copilot/budget/apply,/copilot/welcome,/copilot/shopfront,/copilot/memory/profile,/copilot/memory/deposit,/copilot/memory/forget',
  )
}
