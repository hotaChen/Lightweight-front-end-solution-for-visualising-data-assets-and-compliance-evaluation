import type { ClassificationResult, FieldProfile } from '@/api/rag'
import type { EvaluationCase } from '@/data/evaluation'

export type EvaluationMode = 'name-only' | 'context'
export interface EvaluationRecord {
  caseId: string
  mode: EvaluationMode
  status: 'success' | 'failed' | 'cancelled'
  durationMs: number
  result?: ClassificationResult
  error?: string
}

export function evaluationProfile(sample: EvaluationCase, mode: EvaluationMode): FieldProfile {
  return mode === 'name-only' ? { field_name: sample.profile.field_name } : { ...sample.profile }
}

export function validateClassification(value: unknown, fieldName: string): ClassificationResult {
  if (!value || typeof value !== 'object') throw new Error('分类接口缺少结果对象')
  const result = value as ClassificationResult
  if (result.field_name !== fieldName || typeof result.category !== 'string' || !result.category.trim()
    || !['L1', 'L2', 'L3', 'L4', 'UNKNOWN'].includes(result.level)
    || !Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1
    || typeof result.need_review !== 'boolean' || typeof result.reason !== 'string'
    || typeof result.decision_path !== 'string' || !Array.isArray(result.evidence)
    || (result.is_personal != null && typeof result.is_personal !== 'boolean')) {
    throw new Error('分类结果结构异常、字段不匹配或置信度超出 0～1')
  }
  return result
}

export function evaluationSummary(records: EvaluationRecord[], samples: EvaluationCase[], mode: EvaluationMode) {
  const selected = records.filter(record => record.mode === mode)
  const successful = selected.filter(record => record.status === 'success' && record.result)
  const labelled = successful.filter(record => samples.find(sample => sample.id === record.caseId)?.expectedPersonal != null)
  const matches = labelled.filter(record => record.result?.is_personal === samples.find(sample => sample.id === record.caseId)?.expectedPersonal).length
  return {
    attempted: selected.length,
    success: successful.length,
    failed: selected.filter(record => record.status === 'failed').length,
    cancelled: selected.filter(record => record.status === 'cancelled').length,
    labelled: labelled.length,
    matches,
    personalAgreement: labelled.length ? matches / labelled.length : null,
    review: successful.filter(record => record.result?.need_review).length,
    withEvidence: successful.filter(record => record.result?.evidence.length).length,
    averageMs: successful.length ? Math.round(successful.reduce((total, record) => total + record.durationMs, 0) / successful.length) : null,
  }
}

export function resultChanged(records: EvaluationRecord[], caseId: string) {
  const baseline = records.find(record => record.caseId === caseId && record.mode === 'name-only' && record.status === 'success')?.result
  const contextual = records.find(record => record.caseId === caseId && record.mode === 'context' && record.status === 'success')?.result
  if (!baseline || !contextual) return false
  return baseline.category !== contextual.category || baseline.level !== contextual.level
    || baseline.is_personal !== contextual.is_personal || baseline.need_review !== contextual.need_review
}

export function reportRecords(records: EvaluationRecord[]) {
  return records.map(record => ({
    ...record,
    result: record.result ? {
      field_name: record.result.field_name, category: record.result.category, level: record.result.level,
      is_personal: record.result.is_personal ?? null, confidence: record.result.confidence,
      need_review: record.result.need_review, decision_path: record.result.decision_path,
      evidenceCount: record.result.evidence.length,
    } : undefined,
  }))
}
