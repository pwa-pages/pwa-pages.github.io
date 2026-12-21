import { permitTriggerAddresses, permitBulkAddresses, rwtTokenIds } from '../../src/lib/chain.service.ts';

// Original permit selection algorithm, retained as a behavioral oracle.
export async function originalGetAdressPermits(storage, activeOnly, matchAnyAddress, frommonth, fromyear, tomonth, toyear, addresses = null) {
  const permits = await storage.getData('permits');
  permits.forEach((permit) => {
    permit.assets = permit.assets
      .filter((asset) => asset.tokenId != null && asset.tokenId in rwtTokenIds)
      .map((asset) => asset);
  });
  permits.sort((a, b) => b.date.getTime() - a.date.getTime());

  const openBoxesMap = {};
  const boxes = storage.getData('openBoxesStore');
  for (const [chainType, address] of Object.entries(permitBulkAddresses)) {
    if (address) {
      const json = (await boxes).filter(ob => ob.address === address);
      openBoxesMap['bulk_address_' + chainType] = json.length !== 0 ? JSON.stringify(json) : null;
    }
  }

  let addressPermits = [];
  if (addresses != null && addresses.length > 0) {
    addressPermits = permits.filter(info => addresses.some(addr => addr === info.address));
  }
  if (activeOnly === false || matchAnyAddress === true) addressPermits = permits;
  const result = [];
  const permitsByTxId = {};
  for (const permit of permits) {
    if (!permitsByTxId[permit.transactionId]) permitsByTxId[permit.transactionId] = [];
    permitsByTxId[permit.transactionId].push(permit);
  }
  const boxIdMap = {};
  for (const permit of permits) {
    if (!boxIdMap[permit.boxId]) boxIdMap[permit.boxId] = [];
    boxIdMap[permit.boxId].push(permit);
  }
  const permitBulkAddressSet = new Set(Object.values(permitBulkAddresses));
  for (const permit of addressPermits) {
    if (permit.address.startsWith('trigger_address')) continue;
    const outputs = (permitsByTxId[permit.transactionId] ?? []).filter(o =>
      Object.values(permitTriggerAddresses).some(address =>
        address === o.address || o.address.startsWith('trigger_address')));
    let foundResolved = false;
    for (const output of outputs) {
      const cnt = boxIdMap[output.boxId] ?? [];
      if (cnt.length >= 2) {
        foundResolved = true;
        if (activeOnly) {
          for (const p of cnt) {
            const txs = permitsByTxId[p.transactionId]?.filter(t =>
              permitBulkAddressSet.has(t.address) || t.address.startsWith('bulk_address_')) ?? [];
            txs.map(async t => {
              const openBoxes = openBoxesMap[t.address];
              if (openBoxes && openBoxes.indexOf(t.boxId) !== -1) {
                if (!result.some(r => r.boxId === t.boxId)) result.push(permit);
              }
            });
          }
        } else {
          for (const p of cnt) {
            const txs = permitsByTxId[p.transactionId]?.filter(t =>
              permitBulkAddressSet.has(t.address) || t.address.startsWith('bulk_address_')) ?? [];
            txs.map(t => {
              const d0 = new Date(t.date);
              if (frommonth != null && fromyear != null && tomonth != null && toyear != null) {
                if ((d0.getFullYear() > fromyear || (d0.getMonth() + 1 >= frommonth && d0.getFullYear() == fromyear)) &&
                    (d0.getFullYear() < toyear || (d0.getMonth() + 1 <= tomonth && d0.getFullYear() == toyear))) {
                  result.push(permit);
                }
              } else {
                result.push(permit);
              }
            });
          }
        }
      }
    }
    if (foundResolved === false) result.push(permit);
  }
  const seen = new Set();
  return result.filter(r => {
    const key = `${r.transactionId}:${r.address}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
