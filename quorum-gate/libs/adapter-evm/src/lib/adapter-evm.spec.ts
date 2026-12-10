import { adapterEvm } from './adapter-evm';

describe('adapterEvm', () => {
  it('should work', () => {
    expect(adapterEvm()).toEqual('adapter-evm');
  });
});
