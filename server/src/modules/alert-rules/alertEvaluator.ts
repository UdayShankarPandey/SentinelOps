import type {
  ComparisonOperator,
  DetectionMethod,
  MetricName,
} from '../../shared/constants.js';

export interface EvalSample {
  metricName: MetricName;
  value: number;
  timestamp: Date;
  source?: 'live' | 'ingested' | 'simulated';
}

export interface MultiSignalConditionInput {
  metric: MetricName;
  operator: ComparisonOperator;
  threshold: number;
  minSampleCount: number;
}

export interface EvaluableRule {
  detectionMethod: DetectionMethod;
  metric: MetricName;
  operator: ComparisonOperator;
  threshold: number;
  windowSeconds: number;
  minSampleCount: number;
  windowSampleCount: number;
  samplesToTrigger: number;
  staleAfterSeconds: number;
  baselineConfig?: {
    zScoreThreshold: number;
    dispersionType: 'stddev' | 'mad';
    direction: 'above' | 'below' | 'both';
    baselineSamples: number;
  };
  multiSignalConditions?: MultiSignalConditionInput[];
  multiSignalLogic?: 'all' | 'any';
}

export interface EvaluationOutcome {
  status: 'breached' | 'ok' | 'insufficient_data' | 'stale_data';
  observedValue: number | null;
  threshold: number;
  sampleCount: number;
  breachCount: number;
  summary: string;
  details: Record<string, unknown>;
}

export function compareMetric(value: number, op: ComparisonOperator, threshold: number): boolean {
  switch (op) {
    case 'gt':
      return value > threshold;
    case 'gte':
      return value >= threshold;
    case 'lt':
      return value < threshold;
    case 'lte':
      return value <= threshold;
    case 'eq':
      return Math.abs(value - threshold) < 1e-9;
    case 'neq':
      return Math.abs(value - threshold) >= 1e-9;
  }
}

export function operatorSymbol(op: ComparisonOperator): string {
  switch (op) {
    case 'gt':
      return '>';
    case 'gte':
      return '>=';
    case 'lt':
      return '<';
    case 'lte':
      return '<=';
    case 'eq':
      return '==';
    case 'neq':
      return '!=';
  }
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function stddev(values: number[], avg: number): number {
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function mad(values: number[], med: number): number {
  const deviations = values.map((v) => Math.abs(v - med));
  return median(deviations) * 1.4826; // consistent scale factor for normal distribution
}

export function evaluateStaticThreshold(
  rule: EvaluableRule,
  samples: EvalSample[],
  now: Date = new Date(),
): EvaluationOutcome {
  const matching = samples
    .filter((s) => s.metricName === rule.metric)
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  if (matching.length === 0) {
    return {
      status: 'insufficient_data',
      observedValue: null,
      threshold: rule.threshold,
      sampleCount: 0,
      breachCount: 0,
      summary: `No samples available for metric "${rule.metric}".`,
      details: { method: 'static_threshold' },
    };
  }

  const latest = matching[0];
  const ageSec = (now.getTime() - latest.timestamp.getTime()) / 1000;
  if (ageSec > rule.staleAfterSeconds) {
    return {
      status: 'stale_data',
      observedValue: latest.value,
      threshold: rule.threshold,
      sampleCount: matching.length,
      breachCount: 0,
      summary: `Latest sample for "${rule.metric}" is stale (${Math.round(ageSec)}s old > ${rule.staleAfterSeconds}s limit).`,
      details: { method: 'static_threshold', ageSeconds: Math.round(ageSec) },
    };
  }

  const windowCutoff = now.getTime() - rule.windowSeconds * 1000;
  const inWindow = matching.filter((s) => s.timestamp.getTime() >= windowCutoff);
  const candidates = (inWindow.length > 0 ? inWindow : matching).slice(0, rule.windowSampleCount);

  if (candidates.length < rule.minSampleCount) {
    return {
      status: 'insufficient_data',
      observedValue: latest.value,
      threshold: rule.threshold,
      sampleCount: candidates.length,
      breachCount: 0,
      summary: `Only ${candidates.length} samples in window; at least ${rule.minSampleCount} required.`,
      details: { method: 'static_threshold', requiredSamples: rule.minSampleCount },
    };
  }

  const breaches = candidates.filter((s) => compareMetric(s.value, rule.operator, rule.threshold));
  const breached = breaches.length >= rule.samplesToTrigger;
  const sym = operatorSymbol(rule.operator);

  return {
    status: breached ? 'breached' : 'ok',
    observedValue: Number(latest.value.toFixed(4)),
    threshold: rule.threshold,
    sampleCount: candidates.length,
    breachCount: breaches.length,
    summary: breached
      ? `${rule.metric} ${sym} ${rule.threshold} breached on ${breaches.length}/${candidates.length} recent samples (latest: ${Number(latest.value.toFixed(2))}).`
      : `${rule.metric} within threshold (${breaches.length}/${candidates.length} breached; need ${rule.samplesToTrigger}).`,
    details: {
      method: 'static_threshold',
      operator: rule.operator,
      samplesToTrigger: rule.samplesToTrigger,
      windowSampleCount: candidates.length,
      values: candidates.map((c) => Number(c.value.toFixed(3))),
    },
  };
}

export function evaluateRollingBaseline(
  rule: EvaluableRule,
  samples: EvalSample[],
  now: Date = new Date(),
): EvaluationOutcome {
  const cfg = rule.baselineConfig ?? {
    zScoreThreshold: 3,
    dispersionType: 'mad' as const,
    direction: 'above' as const,
    baselineSamples: 12,
  };

  const matching = samples
    .filter((s) => s.metricName === rule.metric)
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  if (matching.length === 0) {
    return {
      status: 'insufficient_data',
      observedValue: null,
      threshold: cfg.zScoreThreshold,
      sampleCount: 0,
      breachCount: 0,
      summary: `No samples available for rolling baseline on "${rule.metric}".`,
      details: { method: 'rolling_baseline' },
    };
  }

  const latest = matching[0];
  const ageSec = (now.getTime() - latest.timestamp.getTime()) / 1000;
  if (ageSec > rule.staleAfterSeconds) {
    return {
      status: 'stale_data',
      observedValue: latest.value,
      threshold: cfg.zScoreThreshold,
      sampleCount: matching.length,
      breachCount: 0,
      summary: `Latest sample for "${rule.metric}" is stale (${Math.round(ageSec)}s old).`,
      details: { method: 'rolling_baseline', ageSeconds: Math.round(ageSec) },
    };
  }

  const baseline = matching.slice(1, 1 + cfg.baselineSamples).map((s) => s.value);
  const minRequired = Math.max(rule.minSampleCount, 5);
  if (baseline.length < minRequired) {
    return {
      status: 'insufficient_data',
      observedValue: latest.value,
      threshold: cfg.zScoreThreshold,
      sampleCount: baseline.length,
      breachCount: 0,
      summary: `Rolling baseline needs ${minRequired} historical samples; found ${baseline.length}.`,
      details: { method: 'rolling_baseline', baselineCount: baseline.length, minRequired },
    };
  }

  const center = cfg.dispersionType === 'mad' ? median(baseline) : mean(baseline);
  const rawDispersion =
    cfg.dispersionType === 'mad' ? mad(baseline, center) : stddev(baseline, center);
  // Protect against zero dispersion (flat baseline): use small floor relative to center magnitude
  const dispersion = rawDispersion > 1e-6 ? rawDispersion : Math.max(Math.abs(center) * 0.05, 1e-3);
  const zScore = (latest.value - center) / dispersion;

  let breached = false;
  if (cfg.direction === 'above') breached = zScore > cfg.zScoreThreshold;
  else if (cfg.direction === 'below') breached = zScore < -cfg.zScoreThreshold;
  else breached = Math.abs(zScore) > cfg.zScoreThreshold;

  return {
    status: breached ? 'breached' : 'ok',
    observedValue: Number(latest.value.toFixed(4)),
    threshold: cfg.zScoreThreshold,
    sampleCount: baseline.length + 1,
    breachCount: breached ? 1 : 0,
    summary: breached
      ? `${rule.metric} deviated ${zScore.toFixed(2)}σ from rolling ${cfg.dispersionType.toUpperCase()} baseline (value ${latest.value.toFixed(2)} vs center ${center.toFixed(2)} ± ${dispersion.toFixed(2)}).`
      : `${rule.metric} within rolling baseline (${zScore.toFixed(2)}σ vs ±${cfg.zScoreThreshold}σ threshold).`,
    details: {
      method: 'rolling_baseline',
      dispersionType: cfg.dispersionType,
      direction: cfg.direction,
      center: Number(center.toFixed(4)),
      dispersion: Number(dispersion.toFixed(4)),
      zeroDispersionFloorApplied: rawDispersion <= 1e-6,
      zScore: Number(zScore.toFixed(3)),
      zScoreThreshold: cfg.zScoreThreshold,
      baselineCount: baseline.length,
    },
  };
}

export function evaluateMultiSignal(
  rule: EvaluableRule,
  samples: EvalSample[],
  now: Date = new Date(),
): EvaluationOutcome {
  const conditions = rule.multiSignalConditions ?? [];
  const logic = rule.multiSignalLogic ?? 'all';

  if (conditions.length === 0) {
    return {
      status: 'insufficient_data',
      observedValue: null,
      threshold: 0,
      sampleCount: 0,
      breachCount: 0,
      summary: 'Multi-signal rule has no configured conditions.',
      details: { method: 'multi_signal' },
    };
  }

  const windowCutoff = now.getTime() - rule.windowSeconds * 1000;
  const subResults = conditions.map((cond) => {
    const condSamples = samples
      .filter((s) => s.metricName === cond.metric && s.timestamp.getTime() >= windowCutoff)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    if (condSamples.length < cond.minSampleCount) {
      return {
        metric: cond.metric,
        status: 'insufficient_data' as const,
        matched: false,
        latest: condSamples[0]?.value ?? null,
        operator: cond.operator,
        threshold: cond.threshold,
        sampleCount: condSamples.length,
      };
    }

    const latest = condSamples[0].value;
    const matched = compareMetric(latest, cond.operator, cond.threshold);
    return {
      metric: cond.metric,
      status: matched ? ('breached' as const) : ('ok' as const),
      matched,
      latest: Number(latest.toFixed(4)),
      operator: cond.operator,
      threshold: cond.threshold,
      sampleCount: condSamples.length,
    };
  });

  const allMissing = subResults.every((r) => r.status === 'insufficient_data');
  if (allMissing) {
    return {
      status: 'insufficient_data',
      observedValue: null,
      threshold: conditions.length,
      sampleCount: 0,
      breachCount: 0,
      summary: 'Insufficient samples across all multi-signal conditions.',
      details: { method: 'multi_signal', logic, conditions: subResults },
    };
  }

  const matchedCount = subResults.filter((r) => r.matched).length;
  const breached =
    logic === 'all' ? matchedCount === conditions.length : matchedCount >= 1;
  const matchedLabels = subResults
    .filter((r) => r.matched)
    .map((r) => `${r.metric} ${operatorSymbol(r.operator)} ${r.threshold} (got ${r.latest})`);

  return {
    status: breached ? 'breached' : 'ok',
    observedValue: matchedCount,
    threshold: logic === 'all' ? conditions.length : 1,
    sampleCount: subResults.reduce((acc, r) => acc + r.sampleCount, 0),
    breachCount: matchedCount,
    summary: breached
      ? `Multi-signal (${logic.toUpperCase()}) matched ${matchedCount}/${conditions.length} symptoms: ${matchedLabels.join('; ')}.`
      : `Multi-signal (${logic.toUpperCase()}) matched ${matchedCount}/${conditions.length} conditions; threshold not met.`,
    details: { method: 'multi_signal', logic, conditions: subResults },
  };
}

export function evaluateRule(
  rule: EvaluableRule,
  samples: EvalSample[],
  now: Date = new Date(),
): EvaluationOutcome {
  switch (rule.detectionMethod) {
    case 'rolling_baseline':
      return evaluateRollingBaseline(rule, samples, now);
    case 'multi_signal':
      return evaluateMultiSignal(rule, samples, now);
    case 'static_threshold':
    default:
      return evaluateStaticThreshold(rule, samples, now);
  }
}
