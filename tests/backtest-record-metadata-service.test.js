const metadataService = require('../src/services/backtestRecordMetadataService');

describe('backtestRecordMetadataService', () => {
  test('marks snapshot-backed V2 records as fully reproducible', () => {
    const result = metadataService.decorate({
      simulationContract: { version: 'v2_next_bar_open' },
      dataSnapshot: { snapshotId: 'snapshot-1' },
    });
    expect(result).toMatchObject({ legacy: false, reproducibility: 'full', researchRecordVersion: 'v2' });
    expect(result.snapshotIds).toEqual(['snapshot-1']);
  });

  test('marks old records as legacy without inventing snapshots', () => {
    const result = metadataService.decorate({ summary: { totalTrades: 3 } });
    expect(result).toMatchObject({ legacy: true, reproducibility: 'partial', snapshotIds: [] });
  });

  test('collects shared batch snapshot references once', () => {
    const result = metadataService.decorate({
      simulationContractVersion: 'v2_next_bar_open',
      results: [
        { dataSnapshot: { snapshotIds: ['a', 'b'] } },
        { dataSnapshot: { snapshotId: 'a' } },
      ],
    });
    expect(result.snapshotIds.sort()).toEqual(['a', 'b']);
    expect(result.reproducibility).toBe('full');
  });
});
