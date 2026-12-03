const fs = require('fs');
const logger = require('../src/services/fileLogger');
test('Jest cannot append, create, rename or rotate runtime evidence logs', () => {
  const methods = ['appendFileSync', 'mkdirSync', 'renameSync'];
  const spies = methods.map((method) => jest.spyOn(fs, method));
  try {
    logger.install();
    logger.system('fixture');
    logger.error('fixture');
    logger.signalAudit({ fixture: true });
    logger.executionAudit({ fixture: true });
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  } finally { spies.forEach((spy) => spy.mockRestore()); }
});
