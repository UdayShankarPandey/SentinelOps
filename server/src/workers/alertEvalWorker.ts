import { evaluateRulesForService } from '../modules/alerts/alert.service.js';
import type { AlertEvaluationJobData } from '../queues/index.js';

export async function processAlertEvalJob(data: AlertEvaluationJobData): Promise<void> {
  await evaluateRulesForService({
    organizationId: data.organizationId,
    serviceId: data.serviceId,
    metricName: data.metricName,
    source: data.source,
    windowKey: data.windowKey,
  });
}
