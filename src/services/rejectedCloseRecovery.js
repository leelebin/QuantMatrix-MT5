const { VERSION } = require('../utils/closeOwnershipContract');
const { appendManagementEvent } = require('../utils/positionExitState');

function rejectedCloseKey(position) {
  return { _id: position._id, accountKey: position.accountKey, mt5PositionId: position.mt5PositionId,
    status: 'RECONCILIATION_PENDING', closeSubmissionActionId: position.closeSubmissionActionId };
}

async function restoreRejectedClose(store, broker, position) {
  const rejection = position.closeLastRejection;
  if (position.closeSubmissionState !== 'REJECTED' || !position.closeSubmissionActionId
    || rejection?.actionId !== position.closeSubmissionActionId || !Number.isInteger(rejection.retcode)) return false;

  let proof;
  try {
    proof = await broker.preparePositionClose({ ...position, status: 'OPEN' });
  } catch (_) {
    return false;
  }
  if (proof?.version !== VERSION || proof.accountKey !== position.accountKey
    || proof.positionId !== String(position.mt5PositionId)) return false;

  return await store.update({ ...rejectedCloseKey(position), closeSubmissionState: 'REJECTED' }, {
    $set: { status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED',
      managementEvents: appendManagementEvent(position, position.pendingExitAction,
        { status: 'REJECTED', retcode: rejection.retcode, recoveredAt: new Date().toISOString() }) },
    $unset: { pendingExitAction: true, managerActionId: true, reconciliationCode: true, reconciliationStatus: true },
  }) === 1;
}

async function recordRejectedClose(store, broker, position, action, error) {
  const closeLastRejection = { actionId: action.id, retcode: error.code, receivedAt: new Date() };
  const claimed = { ...position, closeSubmissionActionId: action.id, pendingExitAction: action,
    closeSubmissionState: 'REJECTED', closeLastRejection,
    managementEvents: appendManagementEvent(position, action, { status: 'PENDING' }) };
  const saved = await store.update({ ...rejectedCloseKey(claimed), closeSubmissionState: 'SUBMITTING' }, {
    $set: { closeSubmissionState: 'REJECTED', closeLastRejection, reconciliationCode: 'CLOSE_REJECTED_AWAITING_POSITION_PROOF' },
  });
  const restored = saved === 1 && await restoreRejectedClose(store, broker, claimed);
  return { success: false, code: 'BROKER_CLOSE_REJECTED', retcode: error.code,
    message: restored ? 'Broker rejected the close; position remains open'
      : 'Broker rejected the close; position ownership must be verified',
    reconciliationPending: !restored, orderSendAttempted: true };
}

module.exports = { recordRejectedClose, restoreRejectedClose };
