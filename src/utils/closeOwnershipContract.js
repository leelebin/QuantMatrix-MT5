'use strict';

const { buildTradeAccountFields } = require('./tradeAccountIdentity');
const VERSION = 'mt5_close_ownership_v1';
const MODIFY_VERSION = 'mt5_modify_ownership_v1';
const validTicket = (v) => (typeof v === 'string' && /^[1-9]\d*$/.test(v))
  || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
function reject(code) {
  throw Object.assign(new Error(code), { code, orderSendAttempted: false, outcomeCertainty: 'DEFINITE_NOT_SUBMITTED' });
}
function accountReceipt(info, forModification) {
  const fields = buildTradeAccountFields(info);
  const mode = { DEMO: 0, CONTEST: 1, REAL: 2 }[fields.accountMode];
  const marginMode = info?.marginMode ?? info?.margin_mode;
  const marginVerified = forModification
    ? [0, 1, 2].includes(marginMode) && info?.isHedging === (marginMode === 2)
    : info?.isHedging === true && marginMode === 2;
  if (!validTicket(fields.accountLogin) || !fields.accountServer || mode === undefined || !marginVerified) {
    reject('CLOSE_OWNERSHIP_ACCOUNT_UNVERIFIED');
  }
  const account = { login: fields.accountLogin, server: fields.accountServer, tradeMode: mode };
  if (forModification) account.marginMode = marginMode;
  return { fields, account: Object.freeze(account) };
}
function buildCloseOwnershipProof(position, before, inventory, after, { forModification = false } = {}) {
  const id = position?.mt5PositionId;
  const volume = position?.lotSize;
  const symbol = position?.brokerSymbol || position?.resolvedBrokerSymbol || position?.symbol;
  if (position?.status !== 'OPEN' || !position.accountKey || !validTicket(id)
      || !symbol || !['BUY', 'SELL'].includes(position.type) || !positive(volume)) {
    reject('CLOSE_OWNERSHIP_LOCAL_IDENTITY_INVALID');
  }
  const a = accountReceipt(before, forModification);
  const b = accountReceipt(after, forModification);
  if (a.fields.accountKey !== position.accountKey || b.fields.accountKey !== position.accountKey
    || (forModification && a.account.marginMode !== b.account.marginMode)) {
    reject('CLOSE_OWNERSHIP_ACCOUNT_MISMATCH');
  }
  if (!Array.isArray(inventory) || inventory.length !== 1) reject('CLOSE_OWNERSHIP_POSITION_UNAVAILABLE');
  const actual = inventory[0];
  if (!validTicket(actual?.id) || String(actual.id) !== String(id) || actual.symbol !== symbol
      || actual.type !== position.type || !positive(actual.volume)
      || Math.abs(actual.volume - volume) > Math.max(1e-8, volume * 1e-8)) {
    reject('CLOSE_OWNERSHIP_POSITION_MISMATCH');
  }
  const magic = position.brokerMagic ?? null;
  const comment = position.executionIntentToken || position.mt5Comment || null;
  if (magic !== null && (!Number.isSafeInteger(magic) || actual.magic !== magic)) reject('CLOSE_OWNERSHIP_MAGIC_MISMATCH');
  if (comment !== null && actual.comment !== comment) reject('CLOSE_OWNERSHIP_COMMENT_MISMATCH');
  return Object.freeze({ version: forModification ? MODIFY_VERSION : VERSION, accountKey: position.accountKey, account: a.account,
    positionId: String(id), symbol, type: position.type, volume, magic, comment });
}
function positionFromProof(proof, positionId) {
  if (proof?.version !== VERSION || !validTicket(positionId) || String(positionId) !== proof.positionId
      || !proof.account || buildTradeAccountFields(proof.account).accountKey !== proof.accountKey) {
    reject('CLOSE_OWNERSHIP_PROOF_INVALID');
  }
  return { status: 'OPEN', accountKey: proof.accountKey, mt5PositionId: proof.positionId,
    brokerSymbol: proof.symbol, type: proof.type, lotSize: proof.volume,
    brokerMagic: proof.magic, mt5Comment: proof.comment };
}
module.exports = { VERSION, validTicket, reject, buildCloseOwnershipProof, positionFromProof };
