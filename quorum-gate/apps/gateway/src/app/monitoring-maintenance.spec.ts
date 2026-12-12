import { MonitoringMaintenance } from './monitoring-maintenance';

describe('monitoring maintenance scheduling', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts after startup, yields between batches and stops cleanly', () => {
    jest.useFakeTimers();
    const step = jest.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const log = { error: jest.fn() };
    const maintenance = new MonitoringMaintenance(step, log);
    maintenance.start();
    jest.advanceTimersByTime(999);
    expect(step).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(step).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(step).toHaveBeenCalledTimes(2);
    maintenance.stop();
    jest.advanceTimersByTime(5000);
    expect(step).toHaveBeenCalledTimes(2);
  });
});
