import { useMemo, useState } from 'react';
import { TIME_RANGES, type TimeRangeKey } from '../lib/constants';

export function useTimeRange(initial: TimeRangeKey = '24h') {
  const [rangeKey, setRangeKey] = useState<TimeRangeKey>(initial);

  const bounds = useMemo(() => {
    const def = TIME_RANGES.find((r) => r.key === rangeKey) ?? TIME_RANGES[3];
    const to = new Date();
    const from = new Date(to.getTime() - def.ms);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      label: def.label,
    };
  }, [rangeKey]);

  return { rangeKey, setRangeKey, ...bounds };
}
