import { permitBulkAddresses, permitTriggerAddresses, rwtTokenIds } from '../../src/lib/chain.service.ts';

export function makeDataset(groups = 300, watchers = 8) {
  const permits = [];
  const trigger = Object.values(permitTriggerAddresses).find(Boolean);
  const bulk = Object.entries(permitBulkAddresses).find(([, address]) => address);
  const token = Object.keys(rwtTokenIds)[0];
  const add = (transactionId, address, boxId, date, id) => permits.push({
    id, transactionId, address, boxId, date,
    assets: [{ tokenId: token, amount: 1 }, { tokenId: 'other', amount: 2 }],
    wid: '', chainType: bulk[0],
  });
  for (let i = 0; i < groups; i++) {
    const date = new Date(2022 + i % 4, i % 12, 1 + i % 27, 12);
    const tx = `tx-${i}`;
    const box = `trigger-box-${i}`;
    for (let j = 0; j < watchers; j++) {
      add(tx, `watcher-${j}`, `watcher-box-${i}-${j}`, date, `${i}-w-${j}`);
    }
    // Both encoded and raw trigger/bulk addresses occur in stored data.
    add(tx, i % 2 ? trigger : `trigger_address_${bulk[0]}`, box, date, `${i}-trigger`);
    if (i % 5 !== 0) {
      add(`resolution-${i}`, `trigger_address_${bulk[0]}`, box, date, `${i}-resolution`);
      if (i % 7 !== 0) {
        add(`resolution-${i}`, i % 2 ? bulk[1] : `bulk_address_${bulk[0]}`,
          `bulk-box-${i}`, new Date(2022 + i % 4, (i + 1) % 12, 1, 12), `${i}-bulk`);
      }
    }
    if (i % 3 === 0) add(tx, 'watcher-0', `duplicate-${i}`, date, `${i}-duplicate`);
  }
  return {
    permits,
    boxes: [{
      address: bulk[1],
      openBoxesJson: JSON.stringify({
        items: Array.from({ length: groups }, (_, i) =>
          i % 2 === 0 ? { boxId: `bulk-box-${i}` } : null,
        ).filter(Boolean),
      }),
    }],
  };
}

export function storageFor(dataset) {
  return {
    getData: async store => structuredClone(store === 'openBoxesStore' ? dataset.boxes : dataset.permits),
    getDataById: async () => null,
    addData: async () => { throw new Error('Tests must not write storage'); },
    deleteData: async () => { throw new Error('Tests must not write storage'); },
  };
}
