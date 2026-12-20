const engine = require('../../src/services/ops/scoring/engine');

const W = { attendance: 20, output: 40, quality: 25, results: 15 };
const B = { green: 80, yellow: 60 };

describe('weights and bands from the plan', () => {
  test('total uses the 20/40/25/15 weights', () => {
    expect(engine.total({ attendance: 100, output: 50, quality: 80, results: 0 }, W)).toBe(60);
    expect(engine.total({ attendance: 100, output: 100, quality: 100, results: 100 }, W)).toBe(100);
  });
  test('a part with no data is left out, not counted as zero', () => {
    // attendance 100 (w20) + output 50 (w40) -> (2000+2000)/60
    expect(engine.total({ attendance: 100, output: 50, quality: null, results: null }, W)).toBe(66.7);
    expect(engine.total({ attendance: null, output: null, quality: null, results: null }, W)).toBeNull();
  });
  test('bands: 80+ green, 60-79 yellow, below 60 red', () => {
    expect(engine.band(80, B)).toBe('green');
    expect(engine.band(79.9, B)).toBe('yellow');
    expect(engine.band(60, B)).toBe('yellow');
    expect(engine.band(59.9, B)).toBe('red');
    expect(engine.band(null, B)).toBeNull();
  });
});

const day = (o = {}) => ({ onLeave: false, present: true, onTime: true, fullDay: true, eod: 'ontime', ...o });
const t = (o = {}) => ({ type: 'dev', unplanned: false, status: 'done', result: 'verified', leadApproval: 'none', ...o });

describe('parts', () => {
  test('attendance: perfect days 100, absent day 0, leave days excluded', () => {
    expect(engine.attendancePart([day(), day()])).toBe(100);
    expect(engine.attendancePart([day(), day({ present: false })])).toBe(50);
    expect(engine.attendancePart([day(), day({ onLeave: true, present: false })])).toBe(100);
    expect(engine.attendancePart([day({ onLeave: true })])).toBeNull();
    expect(engine.attendancePart([day({ eod: 'late' })])).toBeCloseTo(83.3, 1);
  });

  test('no office start time: punctuality is not judged', () => {
    expect(engine.attendancePart([day({ onTime: null })])).toBe(100);
  });

  test('technical output: flagged gives no marks, review gives partial credit', () => {
    const p = engine.computeParts('technical', { days: [day()], tasks: [t(), t({ result: 'flagged' }), t({ result: 'review' }), t({ status: 'partly', result: null })], reviewCredit: 0.5 });
    expect(p.output).toBe(37.5); // (1 + 0 + 0.5 + 0) / 4
  });

  test('technical output capped at 100 even with extra verified work', () => {
    const p = engine.computeParts('technical', { days: [day()], tasks: [t(), t({ unplanned: true })] });
    expect(p.output).toBe(100);
  });

  test('no plan on a working day gives output 0', () => {
    expect(engine.computeParts('technical', { days: [day()], tasks: [] }).output).toBe(0);
  });

  test('technical quality uses flags, reopens and Friday demo ticks', () => {
    const p = engine.computeParts('technical', { days: [day()], tasks: [t({ reopenCount: 0 }), t({ reopenCount: 1 })], weekly: { demoPass: [true] } });
    expect(p.quality).toBeCloseTo(83.3, 1); // mean(1, 0.5, 1)
  });

  test('results come from weekly ticks; none ticked = no data', () => {
    expect(engine.computeParts('technical', { days: [day()], tasks: [t()], weekly: { sprintGoalHit: [true, false] } }).results).toBe(50);
    expect(engine.computeParts('technical', { days: [day()], tasks: [t()] }).results).toBeNull();
  });

  test('content quality counts lead rework', () => {
    const p = engine.computeParts('content', { days: [day()], tasks: [t({ leadApproval: 'approved' }), t({ leadApproval: 'rejected', result: 'flagged' })] });
    expect(p.quality).toBe(50); // flagFree 0.5, reworkFree 0.5
  });

  test('marketing parts from Calls data and admissions', () => {
    const calls = [{ calls: 55, connectedCalls: 27, followUps: 10, demoBookings: 3, demoAttended: 2 }];
    const targets = { callsPerDay: 55, followUpsPerDay: null, demoBookingsPerDay: 3, connectRate: 0.5, attendRate: 0.7, admissions: 1 };
    const p = engine.computeParts('marketing', { days: [day()], calls, admissions: 1, targets });
    expect(p.output).toBe(100);
    expect(p.quality).toBeCloseTo(99.1, 1);
    expect(p.results).toBe(97.6); // mean(1, 2 / 2.1)
  });

  test('marketing with no Calls data: those parts are null, attendance still counts', () => {
    const r = engine.score('marketing', { days: [day()], calls: [], admissions: 0, targets: { admissions: 0 } }, { weights: W, bands: B });
    expect(r.parts.output).toBeNull();
    expect(r.total).toBe(100);
  });
});
