import { describe, expect, it } from 'vitest';
import {
  evaluateRule,
  type EvaluableRule,
  type EvalSample,
} from '../../modules/alert-rules/alertEvaluator.js';

const baseRule: EvaluableRule = {
  detectionMethod: 'static_threshold',
  metric: 'http_latency_ms',
  operator: 'gt',
  threshold: 1000,
  windowSeconds: 300,
  minSampleCount: 3,
  windowSampleCount: 5,
  samplesToTrigger: 3,
  staleAfterSeconds: 600,
};

function makeSamples(values: number[], metricName: EvalSample['metricName'] = 'http_latency_ms', ageOffsetSec = 10): EvalSample[] {
  const now = Date.now();
  return values.map((value, idx) => ({
    metricName,
    value,
    timestamp: new Date(now - (ageOffsetSec + idx * 15) * 1000),
  }));
}

describe('Alert rule evaluators', () => {
  it('evaluates static threshold M-of-N breaches and boundary conditions accurately', () => {
    // 3 breaches > 1000 (1000 itself must NOT breach strict gt!)
    const breached = evaluateRule(baseRule, makeSamples([1200, 1050, 1001, 1000, 800]));
    expect(breached.status).toBe('breached');
    expect(breached.breachCount).toBe(3);

    // Only 2 breaches -> ok
    const ok = evaluateRule(baseRule, makeSamples([1200, 1050, 1000, 999, 800]));
    expect(ok.status).toBe('ok');
    expect(ok.breachCount).toBe(2);

    // gte treats 1000 as breaching
    const gteOutcome = evaluateRule(
      { ...baseRule, operator: 'gte' },
      makeSamples([1200, 1050, 1000, 900, 800]),
    );
    expect(gteOutcome.status).toBe('breached');
  });

  it('returns insufficient_data for missing/too-few samples and stale_data for outdated telemetry', () => {
    expect(evaluateRule(baseRule, []).status).toBe('insufficient_data');
    expect(evaluateRule(baseRule, makeSamples([1500, 1600])).status).toBe('insufficient_data');

    const stale = evaluateRule(baseRule, makeSamples([1500, 1500, 1500], 'http_latency_ms', 900));
    expect(stale.status).toBe('stale_data');
  });

  it('evaluates rolling baseline anomalies with MAD and handles zero-dispersion flat baselines', () => {
    const baselineRule: EvaluableRule = {
      ...baseRule,
      detectionMethod: 'rolling_baseline',
      minSampleCount: 5,
      baselineConfig: {
        zScoreThreshold: 3,
        dispersionType: 'mad',
        direction: 'above',
        baselineSamples: 10,
      },
    };

    const spike = evaluateRule(
      baselineRule,
      makeSamples([450, 100, 102, 98, 101, 99, 100, 103, 97, 101, 100]),
    );
    expect(spike.status).toBe('breached');
    expect(Number(spike.details.zScore)).toBeGreaterThan(3);

    const flatNormal = evaluateRule(
      baselineRule,
      makeSamples([100, 100, 100, 100, 100, 100, 100, 100]),
    );
    expect(flatNormal.status).toBe('ok');
    expect(flatNormal.details.zeroDispersionFloorApplied).toBe(true);
  });

  it('evaluates multi-signal ALL and ANY combinations with explicit explanation', () => {
    const multiRule: EvaluableRule = {
      ...baseRule,
      detectionMethod: 'multi_signal',
      multiSignalLogic: 'all',
      multiSignalConditions: [
        { metric: 'http_latency_ms', operator: 'gt', threshold: 800, minSampleCount: 1 },
        { metric: 'error_rate', operator: 'gt', threshold: 0.1, minSampleCount: 1 },
      ],
    };

    const both = [
      ...makeSamples([950], 'http_latency_ms'),
      ...makeSamples([0.22], 'error_rate'),
    ];
    expect(evaluateRule(multiRule, both).status).toBe('breached');

    const onlyLatency = [
      ...makeSamples([950], 'http_latency_ms'),
      ...makeSamples([0.02], 'error_rate'),
    ];
    expect(evaluateRule(multiRule, onlyLatency).status).toBe('ok');
    expect(evaluateRule({ ...multiRule, multiSignalLogic: 'any' }, onlyLatency).status).toBe(
      'breached',
    );
  });
});
