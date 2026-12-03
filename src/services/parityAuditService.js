const crypto = require('crypto');
const { parityAuditsDb } = require('../config/db');
const dataQualityService = require('./backtestDataQualityService');

const LIVE_EXECUTION_CLAIM_DIRECTION = 'live_execution_claim';
const LIVE_EXECUTION_CLAIM_VERSION = 'live_execution_claim_v1';
const LIVE_EXECUTION_CLAIM_STATES = Object.freeze({
  CLAIMED: 'claimed',
  SUBMITTED: 'submitted',
  RELEASED: 'released',
  UNCERTAIN: 'uncertain',
});
let liveExecutionClaimIndexPromise = null;

function actionable(signal = {}) {
  return ['BUY', 'SELL', 'CLOSE'].includes(String(signal.signal || '').toUpperCase());
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function resolveTargetBucketRule(signal = {}) {
  return signal.targetBucketRule
    || signal.ruleBucket
    || signal.metadata?.targetBucketRule
    || signal.metadata?.ruleBucket
    || null;
}

function buildIdentity(signal = {}) {
  const core = {
    scope: signal.scope || null,
    source: signal.source || signal.strategyType || null,
    symbol: signal.symbol || null,
    strategy: signal.strategy || signal.symbolCustomName || null,
    signal: String(signal.signal || 'NONE').toUpperCase(),
    candleTime: signal.entryCandleTime || signal.candleTime || signal.timestamp || null,
    parameters: signal.parameters || signal.strategyParams || null,
  };
  return crypto.createHash('sha256').update(dataQualityService.stableStringify(core)).digest('hex');
}

function buildLiveExecutionClaimIdentity(signal = {}) {
  const sourceCandleTime = signal.sourceCandleTime
    || signal.latestClosedCandleTime
    || signal.entryCandleTime
    || signal.candleTime
    || signal.timestamp
    || null;
  const core = {
    version: LIVE_EXECUTION_CLAIM_VERSION,
    scope: 'live',
    source: signal.source || 'symbolCustom',
    symbol: signal.symbol || null,
    strategy: signal.symbolCustomId
      || signal.symbolCustomName
      || signal.strategy
      || null,
    logicName: signal.logicName || signal.symbolCustomName || null,
    sourceCandleTime,
  };
  return crypto.createHash('sha256').update(dataQualityService.stableStringify(core)).digest('hex');
}

function buildExecutionIntentToken(claimIdentity, attemptId) {
  const attemptHash = crypto.createHash('sha256').update(String(attemptId || '')).digest('hex');
  return `qmx${String(claimIdentity || '').slice(0, 12)}${attemptHash.slice(0, 12)}`;
}

function ensureLiveExecutionClaimIndex() {
  if (!liveExecutionClaimIndexPromise) {
    if (typeof parityAuditsDb.ensureIndex !== 'function') {
      const error = new Error('Persistent live execution claim store does not support a unique index');
      error.code = 'LIVE_EXECUTION_CLAIM_STORE_UNAVAILABLE';
      liveExecutionClaimIndexPromise = Promise.reject(error);
    } else {
      liveExecutionClaimIndexPromise = parityAuditsDb.ensureIndex({
        fieldName: 'claimIdentity',
        unique: true,
        sparse: true,
      });
    }
  }
  return liveExecutionClaimIndexPromise;
}

function buildClaimAttemptEvent(signal = {}, attemptId, type, now, extra = {}) {
  return {
    type,
    attemptId,
    scanId: signal.scanId || signal.metadata?.scanId || null,
    signal: String(signal.signal || 'NONE').toUpperCase(),
    sourceCandleTime: signal.sourceCandleTime
      || signal.latestClosedCandleTime
      || signal.entryCandleTime
      || null,
    executionCodeIdentity: signal.executionCodeIdentity
      || signal.metadata?.executionCodeIdentity
      || null,
    at: now,
    ...extra,
  };
}

function classifyExistingLiveExecutionClaim(record, attemptedId, observationError = null) {
  const submitted = record?.claimState === LIVE_EXECUTION_CLAIM_STATES.SUBMITTED;
  return {
    acquired: false,
    duplicate: submitted,
    uncertain: !submitted,
    reasonCode: submitted
      ? 'SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL'
      : 'SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN',
    claimIdentity: record?.claimIdentity || null,
    claimState: record?.claimState || LIVE_EXECUTION_CLAIM_STATES.UNCERTAIN,
    claimRecordId: record?._id || null,
    attemptId: attemptedId,
    activeAttemptId: record?.activeAttemptId || null,
    executionIntentToken: record?.executionIntentToken || null,
    attemptCount: Number(record?.attemptCount || 0),
    observationError,
    record,
  };
}

async function observeBlockedLiveExecutionClaim(record, signal, attemptId) {
  const now = new Date().toISOString();
  try {
    await parityAuditsDb.update({ _id: record._id }, {
      $inc: { duplicateObservations: 1 },
      $push: {
        claimEvents: buildClaimAttemptEvent(signal, attemptId, 'duplicate_blocked', now, {
          observedClaimState: record.claimState || null,
          activeAttemptId: record.activeAttemptId || null,
        }),
      },
      $set: { lastDuplicateAt: now, updatedAt: now },
    }, {});
    return null;
  } catch (error) {
    return error.message;
  }
}

async function acquireLiveExecutionClaim(signal = {}, options = {}) {
  await ensureLiveExecutionClaimIndex();
  const now = new Date().toISOString();
  const claimIdentity = options.claimIdentity || buildLiveExecutionClaimIdentity(signal);
  const attemptId = options.attemptId
    || `${signal.scanId || 'live'}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const executionIntentToken = options.executionIntentToken
    || buildExecutionIntentToken(claimIdentity, attemptId);
  const initialRecord = {
    claimIdentity,
    auditDirection: LIVE_EXECUTION_CLAIM_DIRECTION,
    source: signal.source || 'symbolCustom',
    scope: 'live',
    symbol: signal.symbol || null,
    strategy: signal.symbolCustomName || signal.strategy || null,
    logicName: signal.logicName || null,
    signal: String(signal.signal || 'NONE').toUpperCase(),
    sourceCandleTime: signal.sourceCandleTime
      || signal.latestClosedCandleTime
      || signal.entryCandleTime
      || null,
    dedupeKey: options.dedupeKey || null,
    claimState: LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
    activeAttemptId: attemptId,
    executionIntentToken,
    runtimeSignalSnapshot: signal,
    attemptCount: 1,
    duplicateObservations: 0,
    claimEvents: [buildClaimAttemptEvent(signal, attemptId, 'claimed', now)],
    createdAt: now,
    updatedAt: now,
  };
  try {
    const inserted = await parityAuditsDb.insert(initialRecord);
    return {
      acquired: true,
      duplicate: false,
      uncertain: false,
      claimIdentity,
      claimState: LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
      claimRecordId: inserted._id,
      attemptId,
      executionIntentToken,
      attemptCount: 1,
      record: inserted,
    };
  } catch (insertError) {
    let existing = await parityAuditsDb.findOne({ claimIdentity });
    if (!existing) throw insertError;
    if (existing.claimState === LIVE_EXECUTION_CLAIM_STATES.RELEASED) {
      await parityAuditsDb.update({
        _id: existing._id,
        claimState: LIVE_EXECUTION_CLAIM_STATES.RELEASED,
      }, {
        $set: {
          claimState: LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
          activeAttemptId: attemptId,
          executionIntentToken,
          lastClaimedAt: now,
          updatedAt: now,
        },
        $inc: { attemptCount: 1 },
        $push: { claimEvents: buildClaimAttemptEvent(signal, attemptId, 'claimed_retry', now) },
      }, {});
      existing = await parityAuditsDb.findOne({ claimIdentity });
      if (existing?.claimState === LIVE_EXECUTION_CLAIM_STATES.CLAIMED
        && existing?.activeAttemptId === attemptId) {
        return {
          acquired: true,
          duplicate: false,
          uncertain: false,
          claimIdentity,
          claimState: existing.claimState,
          claimRecordId: existing._id,
          attemptId,
          executionIntentToken,
          attemptCount: Number(existing.attemptCount || 0),
          record: existing,
        };
      }
    }
    const observationError = await observeBlockedLiveExecutionClaim(existing, signal, attemptId);
    return classifyExistingLiveExecutionClaim(existing, attemptId, observationError);
  }
}

async function finalizeLiveExecutionClaim(claim = {}, outcome = {}) {
  const claimIdentity = claim.claimIdentity;
  const attemptId = claim.attemptId;
  const nextState = outcome.claimState;
  const executionIntentToken = outcome.executionIntentToken
    || claim.executionIntentToken
    || null;
  if (!claimIdentity || !attemptId
    || !Object.values(LIVE_EXECUTION_CLAIM_STATES).includes(nextState)
    || nextState === LIVE_EXECUTION_CLAIM_STATES.CLAIMED) {
    const error = new Error('A valid live execution claim transition is required');
    error.code = 'LIVE_EXECUTION_CLAIM_TRANSITION_INVALID';
    throw error;
  }
  const now = new Date().toISOString();
  await parityAuditsDb.update({
    claimIdentity,
    activeAttemptId: attemptId,
    claimState: LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
  }, {
    $set: {
      claimState: nextState,
      disposition: outcome.disposition || null,
      action: outcome.action || null,
      reasonCode: outcome.reasonCode || null,
      executionIntentToken,
      outcomeCertainty: outcome.outcomeCertainty || null,
      finalizedAt: now,
      updatedAt: now,
    },
    $push: {
      claimEvents: {
        type: nextState,
        attemptId,
        at: now,
        disposition: outcome.disposition || null,
        action: outcome.action || null,
        reasonCode: outcome.reasonCode || null,
        executionIntentToken,
        outcomeCertainty: outcome.outcomeCertainty || null,
      },
    },
  }, {});
  const record = await parityAuditsDb.findOne({ claimIdentity });
  if (!record || record.activeAttemptId !== attemptId || record.claimState !== nextState) {
    const error = new Error('Live execution claim transition was not durably recorded');
    error.code = 'LIVE_EXECUTION_CLAIM_TRANSITION_CONFLICT';
    throw error;
  }
  return record;
}

async function recoverLiveExecutionClaimSubmission(recovery = {}) {
  const claimIdentity = recovery.claimIdentity;
  const claimRecordId = recovery.claimRecordId || null;
  const attemptId = recovery.attemptId;
  const executionIntentToken = recovery.executionIntentToken;
  if (!claimIdentity || !attemptId || !executionIntentToken) {
    const error = new Error('Exact claim identity, attempt, and intent token are required for broker recovery');
    error.code = 'LIVE_EXECUTION_CLAIM_RECOVERY_IDENTITY_REQUIRED';
    throw error;
  }

  let record = await parityAuditsDb.findOne({ claimIdentity });
  const identityMatches = record
    && (!claimRecordId || record._id === claimRecordId)
    && record.activeAttemptId === attemptId
    && record.executionIntentToken === executionIntentToken;
  if (!identityMatches) {
    const error = new Error('Broker recovery does not match the durable live execution claim');
    error.code = 'LIVE_EXECUTION_CLAIM_RECOVERY_IDENTITY_MISMATCH';
    throw error;
  }

  if (record.claimState !== LIVE_EXECUTION_CLAIM_STATES.SUBMITTED) {
    if (![LIVE_EXECUTION_CLAIM_STATES.CLAIMED, LIVE_EXECUTION_CLAIM_STATES.UNCERTAIN].includes(record.claimState)) {
      const error = new Error(`Live execution claim cannot recover from state ${record.claimState || 'unknown'}`);
      error.code = 'LIVE_EXECUTION_CLAIM_RECOVERY_STATE_INVALID';
      throw error;
    }
    const now = new Date().toISOString();
    const updated = await parityAuditsDb.update({
      _id: record._id,
      claimIdentity,
      activeAttemptId: attemptId,
      executionIntentToken,
      claimState: { $in: [LIVE_EXECUTION_CLAIM_STATES.CLAIMED, LIVE_EXECUTION_CLAIM_STATES.UNCERTAIN] },
    }, {
      $set: {
        claimState: LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
        disposition: 'submitted',
        action: 'broker_recovered_submission',
        reasonCode: null,
        outcomeCertainty: 'BROKER_ACCEPTED',
        recoveredAt: now,
        finalizedAt: now,
        updatedAt: now,
      },
      $push: {
        claimEvents: {
          type: 'broker_recovered_submission',
          attemptId,
          executionIntentToken,
          brokerReceipt: recovery.brokerReceipt || null,
          at: now,
        },
      },
    }, {});
    if (Number(updated) !== 1) {
      const error = new Error('Live execution claim recovery lost its compare-and-set race');
      error.code = 'LIVE_EXECUTION_CLAIM_RECOVERY_CONFLICT';
      throw error;
    }
    record = await parityAuditsDb.findOne({ claimIdentity });
  }

  const runtimeReceiptRow = await parityAuditsDb.findOne({
    auditDirection: 'runtime_execution_receipt',
    'runtimeSignal.executionClaimIdentity': claimIdentity,
  });
  const recoveredRuntimeSignal = runtimeReceiptRow?.runtimeSignal
    || recovery.runtimeSignal
    || record.runtimeSignalSnapshot
    || null;
  let runtimeReceipt = null;
  if (actionable(recoveredRuntimeSignal || {})) {
    runtimeReceipt = await recordRuntimeExecutionReceipt(recoveredRuntimeSignal, {
      success: true,
      action: 'live_submitted',
      executionClaimIdentity: claimIdentity,
      executionClaimRecordId: record._id,
      executionClaimAttemptId: attemptId,
      executionClaimState: LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
      executionIntentToken,
      outcomeCertainty: 'BROKER_ACCEPTED',
      execution: {
        success: true,
        recoveredFromBroker: true,
        brokerReceipt: recovery.brokerReceipt || null,
      },
    });
  }
  return { claim: record, runtimeReceipt };
}

function compareSignals(runtime = {}, replay = {}) {
  const fields = {
    signal: [String(runtime.signal || 'NONE').toUpperCase(), String(replay.signal || 'NONE').toUpperCase()],
    reason: [runtime.reason || runtime.entryReason || null, replay.reason || replay.entryReason || null],
    sl: [numberOrNull(runtime.sl ?? runtime.stopLoss), numberOrNull(replay.sl ?? replay.stopLoss)],
    tp: [numberOrNull(runtime.tp ?? runtime.takeProfit), numberOrNull(replay.tp ?? replay.takeProfit)],
    candleTime: [runtime.entryCandleTime || runtime.candleTime || null, replay.entryCandleTime || replay.candleTime || null],
    targetBucketRule: [resolveTargetBucketRule(runtime), resolveTargetBucketRule(replay)],
    executionCodeIdentity: [runtime.executionCodeIdentity || null, replay.executionCodeIdentity || null],
    parametersIdentity: [
      dataQualityService.sha256(runtime.parameters || runtime.strategyParams || {}),
      dataQualityService.sha256(replay.parameters || replay.strategyParams || {}),
    ],
  };
  const mismatches = Object.entries(fields)
    .filter(([, [left, right]]) => dataQualityService.stableStringify(left) !== dataQualityService.stableStringify(right))
    .map(([field, [runtimeValue, replayValue]]) => ({ field, runtimeValue, replayValue }));
  return { matched: mismatches.length === 0, mismatches, fields };
}

async function createPending(runtimeSignal, metadata = {}) {
  const identity = buildIdentity(runtimeSignal);
  const existing = await parityAuditsDb.findOne({ identity, auditDirection: 'runtime_to_replay' });
  if (existing) return { record: existing, duplicate: true };
  const now = new Date().toISOString();
  return {
    duplicate: false,
    record: await parityAuditsDb.insert({
      identity,
      auditDirection: 'runtime_to_replay',
      source: metadata.source || runtimeSignal.source || 'core',
      scope: runtimeSignal.scope || metadata.scope || null,
      symbol: runtimeSignal.symbol || null,
      strategy: runtimeSignal.strategy || runtimeSignal.symbolCustomName || null,
      runtimeSignal,
      status: 'pending',
      discoveredAt: metadata.discoveredAt || now,
      createdAt: now,
      updatedAt: now,
    }),
  };
}

async function executeReplay(record, replay) {
  const startedAt = Date.now();
  try {
    const replaySignal = typeof replay === 'function' ? await replay() : null;
    if (!replaySignal) throw new Error('Parity replay callback returned no signal');
    const comparison = compareSignals(record.runtimeSignal, replaySignal);
    const patch = {
      replaySignal,
      comparison,
      status: comparison.matched ? 'matched' : 'mismatched',
      discoveryLatencyMs: Math.max(0, new Date(record.createdAt).getTime() - new Date(record.discoveredAt).getTime()),
      replayMs: Date.now() - startedAt,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await parityAuditsDb.update({ _id: record._id }, { $set: patch }, {});
    return { ...record, ...patch };
  } catch (error) {
    const patch = { status: 'error', error: error.message, replayMs: Date.now() - startedAt, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await parityAuditsDb.update({ _id: record._id }, { $set: patch }, {});
    return { ...record, ...patch };
  }
}

function enqueueRuntimeSignal(runtimeSignal, { replay, ...metadata } = {}) {
  if (!actionable(runtimeSignal)) return Promise.resolve(null);
  return createPending(runtimeSignal, metadata).then(({ record, duplicate }) => {
    if (duplicate && record.status !== 'pending') return record;
    return new Promise((resolve) => setImmediate(resolve)).then(() => executeReplay(record, replay));
  });
}

async function runReverseAudit({ replayedSignals = [], runtimeSignals = [], source = 'daily_reverse' } = {}) {
  const runtimeByIdentity = new Map(
    runtimeSignals.filter(actionable).map((signal) => [buildIdentity(signal), signal])
  );
  const replayByIdentity = new Map(
    replayedSignals.filter(actionable).map((signal) => [buildIdentity(signal), signal])
  );
  const created = [];
  for (const signal of replayedSignals.filter(actionable)) {
    const identity = buildIdentity(signal);
    const runtimeSignal = runtimeByIdentity.get(identity) || null;
    const replayExpectsSubmission = signal.executionDisposition === 'accepted';
    let status = null;
    let reasonCode = null;
    let severity = 'warning';
    let comparison = null;
    if (!runtimeSignal) {
      status = 'missing_runtime_signal';
      reasonCode = 'RUNTIME_SIGNAL_MISSING';
    } else if (runtimeSignal.executionCodeIdentity
      && signal.executionCodeIdentity
      && runtimeSignal.executionCodeIdentity !== signal.executionCodeIdentity) {
      status = 'execution_code_identity_mismatch';
      reasonCode = 'EXECUTION_CODE_IDENTITY_MISMATCH';
      severity = 'critical';
    } else if (replayExpectsSubmission && runtimeSignal.executionDisposition === 'submitted'
      && !(comparison = compareSignals(runtimeSignal, signal)).matched) {
      status = 'final_signal_mismatch';
      reasonCode = 'FINAL_SIGNAL_CONTRACT_MISMATCH';
      severity = 'critical';
    } else if (replayExpectsSubmission && runtimeSignal.executionDisposition !== 'submitted') {
      const receiptMissing = !runtimeSignal.executionDisposition
        || runtimeSignal.executionDisposition === 'unknown';
      status = receiptMissing ? 'execution_receipt_missing' : 'execution_not_submitted';
      reasonCode = receiptMissing
        ? runtimeSignal.executionReasonCode || 'RUNTIME_EXECUTION_RECEIPT_MISSING'
        : runtimeSignal.executionReasonCode || 'RUNTIME_EXECUTION_NOT_SUBMITTED';
    }
    if (!status) continue;
    const existing = await parityAuditsDb.findOne({ identity, auditDirection: 'replay_to_runtime' });
    if (existing) continue;
    const now = new Date().toISOString();
    created.push(await parityAuditsDb.insert({
      identity,
      auditDirection: 'replay_to_runtime',
      source,
      symbol: signal.symbol || null,
      strategy: signal.strategy || signal.symbolCustomName || null,
      replaySignal: signal,
      runtimeSignal,
      status,
      reasonCode,
      severity,
      ...(comparison ? { comparison } : {}),
      createdAt: now,
      completedAt: now,
      updatedAt: now,
    }));
  }
  for (const runtimeSignal of runtimeSignals.filter(actionable)) {
    const identity = buildIdentity(runtimeSignal);
    const replaySignal = replayByIdentity.get(identity) || null;
    let status = null;
    let reasonCode = null;
    let severity = 'warning';
    if (!replaySignal) {
      status = 'runtime_signal_not_replayed';
      reasonCode = 'RUNTIME_SIGNAL_NOT_REPLAYED';
      severity = runtimeSignal.executionDisposition === 'submitted' ? 'critical' : 'warning';
    } else if (runtimeSignal.executionDisposition === 'submitted'
      && replaySignal.executionDisposition !== 'accepted') {
      status = 'unexpected_runtime_submission';
      reasonCode = replaySignal.executionReasonCode || 'UNEXPECTED_RUNTIME_SUBMISSION';
      severity = 'critical';
    }
    if (!status) continue;
    const existing = await parityAuditsDb.findOne({ identity, auditDirection: 'replay_to_runtime' });
    if (existing) continue;
    const now = new Date().toISOString();
    created.push(await parityAuditsDb.insert({
      identity,
      auditDirection: 'replay_to_runtime',
      source,
      symbol: runtimeSignal.symbol || null,
      strategy: runtimeSignal.strategy || runtimeSignal.symbolCustomName || null,
      replaySignal,
      runtimeSignal,
      status,
      reasonCode,
      severity,
      createdAt: now,
      completedAt: now,
      updatedAt: now,
    }));
  }
  return created;
}

function resolveExecutionDisposition(result = {}) {
  const outcomeCertainty = String(
    result.executionOutcomeCertainty
      || result.outcomeCertainty
      || result.execution?.outcomeCertainty
      || result.execution?.executionOutcomeCertainty
      || ''
  ).toUpperCase();
  const claimState = String(result.executionClaimState || '').toLowerCase();
  if (result.action === 'live_submitted' || result.action === 'duplicate_skipped') {
    return 'submitted';
  }
  if (['BROKER_ACCEPTED', 'SUBMITTED', 'CONFIRMED'].includes(outcomeCertainty)) {
    return 'submitted';
  }
  if (['live_execution_uncertain', 'execution_claim_uncertain'].includes(result.action)
      || ['AMBIGUOUS', 'UNKNOWN', 'NOT_YET_SUBMITTED'].includes(outcomeCertainty)
      || ['claimed', 'uncertain'].includes(claimState)) {
    return 'unknown';
  }
  return 'not_submitted';
}

async function recordRuntimeExecutionReceipt(runtimeSignal, result = {}) {
  if (!actionable(runtimeSignal)) return null;
  const identity = buildIdentity(runtimeSignal);
  const now = new Date().toISOString();
  const existing = await parityAuditsDb.findOne({
    identity,
    auditDirection: 'runtime_execution_receipt',
  });
  const nextDisposition = resolveExecutionDisposition(result);
  const existingDisposition = existing?.runtimeSignal?.executionDisposition;
  const preserveExistingDisposition = existingDisposition === 'submitted'
    || (existingDisposition === 'not_submitted' && nextDisposition === 'unknown');
  const executionDisposition = preserveExistingDisposition
    ? existingDisposition
    : nextDisposition;
  const executionAction = preserveExistingDisposition
    ? existing.runtimeSignal.executionAction
    : result.action || null;
  const executionReasonCode = executionDisposition === 'submitted'
    ? null
    : result.reasonCode || result.execution?.reasonCode || result.execution?.code || null;
  const enrichedSignal = {
    ...(existing?.runtimeSignal || {}),
    ...runtimeSignal,
    executionDisposition,
    executionAction,
    executionReasonCode,
    executionClaimIdentity: result.executionClaimIdentity || null,
    executionClaimRecordId: result.executionClaimRecordId || null,
    executionClaimAttemptId: result.executionClaimAttemptId || null,
    executionClaimState: result.executionClaimState || null,
    executionClaimAttemptCount: numberOrNull(result.executionClaimAttemptCount),
    executionIntentToken: result.executionIntentToken
      || result.execution?.executionIntentToken
      || null,
    executionOutcomeCertainty: result.executionOutcomeCertainty
      || result.outcomeCertainty
      || result.execution?.outcomeCertainty
      || result.execution?.executionOutcomeCertainty
      || null,
    executionReceiptAt: now,
  };
  const receipt = {
    scanId: runtimeSignal.scanId || runtimeSignal.metadata?.scanId || null,
    scanStartedAt: runtimeSignal.scanStartedAt || runtimeSignal.metadata?.scanStartedAt || null,
    sourceCandleTime: runtimeSignal.sourceCandleTime || runtimeSignal.entryCandleTime || null,
    latestClosedCandleTime: runtimeSignal.latestClosedCandleTime
      || runtimeSignal.metadata?.latestClosedCandleTime
      || null,
    providerAsOf: runtimeSignal.providerAsOf || runtimeSignal.metadata?.providerAsOf || null,
    providerFetchedAtUtc: runtimeSignal.providerFetchedAtUtc
      || runtimeSignal.metadata?.providerFetchedAtUtc
      || null,
    parameterSnapshot: runtimeSignal.parameterSnapshot
      || runtimeSignal.metadata?.parameterSnapshot
      || runtimeSignal.parameters
      || null,
    researchIdentity: runtimeSignal.researchIdentity || runtimeSignal.metadata?.researchIdentity || null,
    executionCodeIdentity: runtimeSignal.executionCodeIdentity
      || runtimeSignal.metadata?.executionCodeIdentity
      || null,
    instrumentContractSnapshot: runtimeSignal.instrumentContractSnapshot
      || runtimeSignal.metadata?.instrumentContractSnapshot
      || null,
    riskConfigSnapshot: runtimeSignal.riskConfigSnapshot
      || runtimeSignal.metadata?.riskConfigSnapshot
      || null,
    executionDisposition,
    action: executionAction,
    reasonCode: executionReasonCode,
    observedAction: result.action || null,
    observedReasonCode: result.reasonCode || result.execution?.reasonCode || result.execution?.code || null,
    success: result.success === true,
    executionClaimIdentity: enrichedSignal.executionClaimIdentity,
    executionClaimRecordId: enrichedSignal.executionClaimRecordId,
    executionClaimAttemptId: enrichedSignal.executionClaimAttemptId,
    executionClaimState: enrichedSignal.executionClaimState,
    executionClaimAttemptCount: enrichedSignal.executionClaimAttemptCount,
    executionIntentToken: enrichedSignal.executionIntentToken,
    executionOutcomeCertainty: enrichedSignal.executionOutcomeCertainty,
    recordedAt: now,
  };
  if (existing) {
    const patch = {
      runtimeSignal: enrichedSignal,
      runtimeExecutionReceipt: receipt,
      updatedAt: now,
    };
    await parityAuditsDb.update({ _id: existing._id }, {
      $set: patch,
      $push: { runtimeExecutionAttempts: receipt },
    }, {});
    return { ...existing, ...patch };
  }
  return parityAuditsDb.insert({
    identity,
    auditDirection: 'runtime_execution_receipt',
    source: runtimeSignal.source || 'symbolCustom',
    scope: runtimeSignal.scope || 'live',
    symbol: runtimeSignal.symbol || null,
    strategy: runtimeSignal.strategy || runtimeSignal.symbolCustomName || null,
    runtimeSignal: enrichedSignal,
    runtimeExecutionReceipt: receipt,
    runtimeExecutionAttempts: [receipt],
    status: 'recorded',
    createdAt: now,
    updatedAt: now,
  });
}

function normalizeAuditRange({ start, end } = {}) {
  const startEpoch = new Date(start).getTime();
  const endEpoch = new Date(end).getTime();
  if (!Number.isFinite(startEpoch) || !Number.isFinite(endEpoch) || endEpoch <= startEpoch) {
    const error = new Error('Parity audit range must have valid start/end timestamps');
    error.code = 'PARITY_AUDIT_RANGE_INVALID';
    throw error;
  }
  return { startEpoch, endEpoch };
}

function resolveRuntimeSignalEpoch(row = {}) {
  const signal = row.runtimeSignal || {};
  const value = signal.entryCandleTime
    || signal.candleTime
    || signal.setupCandleTime
    || signal.timestamp
    || row.discoveredAt
    || row.createdAt;
  const epoch = new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

async function listPersistedRuntimeSignals(range, { limit = 50000 } = {}) {
  const { startEpoch, endEpoch } = normalizeAuditRange(range);
  // Read both the pre-executor decision and the post-executor receipt. Querying
  // only runtime_to_replay here silently discarded the authoritative receipt.
  let cursor = parityAuditsDb.find({
    auditDirection: { $in: ['runtime_to_replay', 'runtime_execution_receipt'] },
  });
  if (cursor && typeof cursor.sort === 'function') cursor = cursor.sort({ createdAt: -1 });
  if (cursor && typeof cursor.limit === 'function') {
    cursor = cursor.limit(Math.max(1, Math.min(100000, Number(limit) || 50000)));
  }
  const rows = await cursor;
  const merged = new Map();
  (Array.isArray(rows) ? rows : [])
    .filter((row) => ['runtime_to_replay', 'runtime_execution_receipt'].includes(row.auditDirection) && row.runtimeSignal)
    .forEach((row) => {
      const identity = row.identity || buildIdentity(row.runtimeSignal);
      const current = merged.get(identity) || {};
      if (row.auditDirection === 'runtime_execution_receipt') {
        merged.set(identity, { ...current, ...row.runtimeSignal });
      } else {
        merged.set(identity, { ...row.runtimeSignal, ...current });
      }
    });
  return [...merged.values()]
    .map((runtimeSignal) => {
      const normalizedSignal = runtimeSignal.executionDisposition && runtimeSignal.executionCodeIdentity
        ? runtimeSignal
        : {
          ...runtimeSignal,
          executionDisposition: 'unknown',
          executionAction: null,
          executionReasonCode: runtimeSignal.executionDisposition
            ? 'RUNTIME_EXECUTION_IDENTITY_MISSING'
            : 'RUNTIME_EXECUTION_RECEIPT_MISSING',
        };
      return {
        runtimeSignal: normalizedSignal,
        epoch: resolveRuntimeSignalEpoch({ runtimeSignal: normalizedSignal }),
      };
    })
    .filter(({ epoch }) => epoch !== null && epoch >= startEpoch && epoch < endEpoch)
    .sort((left, right) => left.epoch - right.epoch)
    .map(({ runtimeSignal }) => runtimeSignal);
}

async function listAudits({ limit = 100, status = null } = {}) {
  const query = status ? { status } : {};
  return parityAuditsDb.find(query).sort({ createdAt: -1 }).limit(Math.max(1, Math.min(500, Number(limit) || 100)));
}

async function getAudit(id) {
  return parityAuditsDb.findOne({ _id: id });
}

module.exports = {
  LIVE_EXECUTION_CLAIM_DIRECTION,
  LIVE_EXECUTION_CLAIM_STATES,
  LIVE_EXECUTION_CLAIM_VERSION,
  acquireLiveExecutionClaim,
  actionable,
  buildIdentity,
  buildExecutionIntentToken,
  buildLiveExecutionClaimIdentity,
  compareSignals,
  enqueueRuntimeSignal,
  executeReplay,
  finalizeLiveExecutionClaim,
  recoverLiveExecutionClaimSubmission,
  getAudit,
  listAudits,
  listPersistedRuntimeSignals,
  normalizeAuditRange,
  recordRuntimeExecutionReceipt,
  resolveExecutionDisposition,
  resolveRuntimeSignalEpoch,
  runReverseAudit,
};
