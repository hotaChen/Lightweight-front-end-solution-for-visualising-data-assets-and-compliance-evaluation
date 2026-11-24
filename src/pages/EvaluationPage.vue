<template>
  <AppShell :breadcrumbs="[{ label: '分类评测工作台' }]">
    <div class="evaluation-page">
      <section class="panel intro">
        <span class="eyebrow">上下文对照实验 · {{ EVALUATION_VERSION }}</span>
        <h1>分类评测工作台</h1>
        <p>将同一合成样本分别以“仅字段名”和“完整业务上下文”提交到真实 RAG 接口，比较类别、等级、个人信息属性与复核标记。</p>
        <p class="notice">全部为人工合成边界样本，不含真实个人数据。预期个人信息属性仅为测试假设，未经独立审核；不预设正式等级，也不代表真实数据集准确率。页面不会生成模拟分类结果。</p>
      </section>

      <section class="panel controls">
        <h2>1. 配置与执行</h2>
        <div class="config-grid">
          <label>模型版本（人工记录）<input v-model="modelVersion" :disabled="running" placeholder="未记录" maxlength="120"></label>
          <label>知识库版本（人工记录）<input v-model="knowledgeVersion" :disabled="running" placeholder="未记录" maxlength="120"></label>
          <label>单次超时（秒）<input v-model.number="timeoutSeconds" :disabled="running" type="number" min="5" max="180"></label>
        </div>
        <div class="toolbar">
          <Button :disabled="running || !selectedIds.length" @click="start">开始对照评测（{{ selectedIds.length * 2 }} 次请求）</Button>
          <Button variant="outline" :disabled="!running" @click="stop">停止后续请求</Button>
          <Button variant="outline" :disabled="running || !records.length" @click="download('json')">导出 JSON</Button>
          <Button variant="outline" :disabled="running || !records.length" @click="download('md')">导出汇报摘要</Button>
        </div>
        <p role="status" aria-live="polite">{{ status }}<span v-if="snapshot"> · 已记录 {{ records.length }} / {{ snapshot.caseIds.length * 2 }} 次请求</span></p>
        <progress v-if="snapshot" :value="records.length" :max="snapshot.caseIds.length * 2" aria-label="评测进度" />
        <p class="muted">每次开始会清空上次结果，请先导出。串行执行以减少后端压力；超时或取消仅终止浏览器等待，不保证后端停止计算。结果仅保留在当前页面。</p>
      </section>

      <section class="panel">
        <h2>2. 对照统计</h2>
        <div class="summary-grid">
          <article v-for="mode in modes" :key="mode.value" class="metric">
            <h3>{{ mode.label }}</h3>
            <p>成功 {{ summaries[mode.value].success }} · 失败 {{ summaries[mode.value].failed }} · 取消 {{ summaries[mode.value].cancelled }}</p>
            <p>个人信息属性假设一致率：<strong>{{ percent(summaries[mode.value].personalAgreement) }}</strong>（{{ summaries[mode.value].matches }}/{{ summaries[mode.value].labelled }}）</p>
            <p>有依据 {{ summaries[mode.value].withEvidence }} · 待复核 {{ summaries[mode.value].review }} · 成功请求平均 {{ summaries[mode.value].averageMs ?? '—' }} ms</p>
          </article>
        </div>
        <p class="muted">仅统计本轮已成功且有预期属性的样本；后端未返回个人信息属性计为不一致。失败、取消及无预期属性样本不进入一致率分母。成对成功结果中有 {{ changedCount }} 个样本的主要判断发生变化，变化不等于改进。耗时含网络和服务等待。</p>
      </section>

      <section class="panel">
        <div class="section-heading"><h2>3. 样本与逐条结果</h2><label><input v-model="differencesOnly" type="checkbox"> 仅查看判断变化</label></div>
        <div class="toolbar"><Button variant="outline" :disabled="running" @click="selectedIds = evaluationCases.map(sample => sample.id)">全选</Button><Button variant="outline" :disabled="running" @click="selectedIds = []">清空选择</Button></div>
        <article v-for="sample in visibleCases" :key="sample.id" class="sample">
          <label class="sample-title"><input v-model="selectedIds" :value="sample.id" type="checkbox" :disabled="running"> {{ sample.title }} <span class="tag">{{ sample.scenario }}</span><span v-if="resultChanged(records, sample.id)" class="tag">判断变化</span></label>
          <p class="muted">{{ sample.id }} · 字段 {{ sample.profile.field_name }} · 预期个人信息属性：{{ personal(sample.expectedPersonal) }}</p>
          <p>{{ sample.focus }}</p>
          <details><summary>查看合成输入</summary><pre>{{ JSON.stringify(sample.profile, null, 2) }}</pre></details>
          <div class="summary-grid">
            <div v-for="mode in modes" :key="mode.value" class="result">
              <h3>{{ mode.label }}</h3>
              <template v-if="findRecord(sample.id, mode.value)?.result">
                <p>{{ findRecord(sample.id, mode.value)?.result?.category }} · {{ findRecord(sample.id, mode.value)?.result?.level }} · 个人信息：{{ personal(findRecord(sample.id, mode.value)?.result?.is_personal) }}</p>
                <p>置信度 {{ percent(findRecord(sample.id, mode.value)?.result?.confidence ?? null) }} · {{ findRecord(sample.id, mode.value)?.result?.need_review ? '待人工复核' : '未标记复核' }} · 依据 {{ findRecord(sample.id, mode.value)?.result?.evidence.length }} 条</p>
                <details><summary>判定理由与路径</summary><p>{{ findRecord(sample.id, mode.value)?.result?.reason }}</p><p>{{ findRecord(sample.id, mode.value)?.result?.decision_path }}</p></details>
              </template>
              <p v-else>{{ findRecord(sample.id, mode.value)?.error || '尚未执行' }}</p>
            </div>
          </div>
        </article>
        <p v-if="!visibleCases.length" class="muted">暂无满足筛选条件的样本。</p>
      </section>
    </div>
  </AppShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import AppShell from '@/components/AppShell.vue'
import Button from '@/components/ui/Button.vue'
import { classifyField } from '@/api/rag'
import { EVALUATION_VERSION, evaluationCases } from '@/data/evaluation'
import { evaluationProfile, evaluationSummary, reportRecords, resultChanged, validateClassification, type EvaluationMode, type EvaluationRecord } from '@/utils/evaluation'

const modes: { value: EvaluationMode; label: string }[] = [{ value: 'name-only', label: '仅字段名' }, { value: 'context', label: '完整业务上下文' }]
const selectedIds = ref(evaluationCases.map(sample => sample.id))
const modelVersion = ref('')
const knowledgeVersion = ref('')
const timeoutSeconds = ref(60)
const running = ref(false)
const status = ref('尚未执行；可先查看合成样本。开始后会调用真实分类服务。')
const records = ref<EvaluationRecord[]>([])
const differencesOnly = ref(false)
const snapshot = ref<{ startedAt: string; finishedAt?: string; caseIds: string[]; model: string; knowledge: string; timeoutSeconds: number; state: 'running' | 'completed' | 'stopped' }>()
let controller: AbortController | undefined
let stopRequested = false
const summaries = computed(() => ({
  'name-only': evaluationSummary(records.value, evaluationCases, 'name-only'),
  context: evaluationSummary(records.value, evaluationCases, 'context'),
}))
const changedCount = computed(() => evaluationCases.filter(sample => resultChanged(records.value, sample.id)).length)
const visibleCases = computed(() => evaluationCases.filter(sample => !differencesOnly.value || resultChanged(records.value, sample.id)))
const findRecord = (caseId: string, mode: EvaluationMode) => records.value.find(record => record.caseId === caseId && record.mode === mode)
const percent = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`
const personal = (value: boolean | null | undefined) => value == null ? '未确定' : value ? '是' : '否'

function stop() {
  stopRequested = true
  controller?.abort()
}

onBeforeUnmount(stop)

async function start() {
  if (running.value || !selectedIds.value.length) return
  if (!Number.isFinite(timeoutSeconds.value) || timeoutSeconds.value < 5 || timeoutSeconds.value > 180) {
    status.value = '单次超时必须为 5～180 秒。'
    return
  }
  const samples = evaluationCases.filter(sample => selectedIds.value.includes(sample.id))
  snapshot.value = { startedAt: new Date().toISOString(), caseIds: samples.map(sample => sample.id), model: modelVersion.value.trim() || '未记录', knowledge: knowledgeVersion.value.trim() || '未记录', timeoutSeconds: timeoutSeconds.value, state: 'running' }
  records.value = []
  differencesOnly.value = false
  stopRequested = false
  running.value = true
  try {
    for (const sample of samples) {
      for (const mode of modes) {
        if (stopRequested) break
        status.value = `正在评测：${sample.title} / ${mode.label}`
        const requestController = new AbortController()
        controller = requestController
        let timedOut = false
        const timer = setTimeout(() => { timedOut = true; requestController.abort() }, snapshot.value.timeoutSeconds * 1000)
        const started = performance.now()
        try {
          const response = await classifyField(evaluationProfile(sample, mode.value), requestController.signal)
          if (requestController.signal.aborted) throw new Error('请求已终止')
          if (response.code !== 200) throw new Error(response.message || `业务错误 ${response.code}`)
          const result = validateClassification(response.data, sample.profile.field_name)
          records.value.push({ caseId: sample.id, mode: mode.value, status: 'success', durationMs: Math.round(performance.now() - started), result })
        } catch (error) {
          records.value.push({ caseId: sample.id, mode: mode.value, status: stopRequested ? 'cancelled' : 'failed', durationMs: Math.round(performance.now() - started), error: stopRequested ? '用户取消' : timedOut ? '请求超时' : error instanceof Error ? error.message : '未知错误' })
        } finally {
          clearTimeout(timer)
          controller = undefined
        }
      }
      if (stopRequested) break
    }
    snapshot.value.state = stopRequested ? 'stopped' : 'completed'
    snapshot.value.finishedAt = new Date().toISOString()
    status.value = stopRequested ? '评测已停止，可导出已完成的部分记录。' : '本轮请求已结束，请检查成功与失败数量；可导出报告。'
  } finally {
    running.value = false
  }
}

function download(format: 'json' | 'md') {
  if (!snapshot.value || running.value || !records.value.length) return
  const report = {
    version: EVALUATION_VERSION, dataType: 'synthetic', run: snapshot.value,
    limitations: '人工合成样本；预期为未独立审核的测试假设；非真实数据准确率。版本由操作者记录；固定先基线后上下文，单次调用，未控制缓存及模型随机性。取消和超时不保证后端停止计算。',
    samples: evaluationCases.filter(sample => snapshot.value?.caseIds.includes(sample.id)).map(sample => ({ id: sample.id, title: sample.title, expectedPersonal: sample.expectedPersonal, focus: sample.focus })),
    summaries: summaries.value, changedCases: changedCount.value, records: reportRecords(records.value),
  }
  const lines = ['# 分类上下文对照评测报告', '', `- 样本版本：${report.version}（全部为人工合成）`, `- 开始：${report.run.startedAt}`, `- 结束：${report.run.finishedAt}`, `- 状态：${report.run.state}`, `- 计划请求：${report.run.caseIds.length * 2}；已记录：${records.value.length}`, `- 模型（人工记录）：${report.run.model}`, `- 知识库（人工记录）：${report.run.knowledge}`, '', '## 指标', '', ...modes.map(mode => {
    const summary = summaries.value[mode.value]
    return `- ${mode.label}：成功 ${summary.success}，失败 ${summary.failed}，取消 ${summary.cancelled}；个人信息属性假设一致率 ${percent(summary.personalAgreement)}（${summary.matches}/${summary.labelled}）；有依据 ${summary.withEvidence}；待复核 ${summary.review}；平均耗时 ${summary.averageMs ?? '—'} ms。`
  }), '', `- 判断变化样本：${changedCount.value}；变化不等于改进。`, '', '## 逐条记录', '', '| 样本 | 输入模式 | 状态 | 类别 | 等级 | 个人信息 | 复核 | 依据数 | 耗时 ms |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...records.value.map(record => `| ${record.caseId} | ${record.mode} | ${record.status} | ${markdownCell(record.result?.category)} | ${record.result?.level ?? '—'} | ${personal(record.result?.is_personal)} | ${record.result ? record.result.need_review ? '是' : '否' : '—'} | ${record.result?.evidence.length ?? '—'} | ${record.durationMs} |`), '', '## 统计口径与局限', '', report.limitations, '', '一致率分母为成功且具有预期个人信息属性的样本；属性缺失计为不一致。失败、取消及无预期属性不进入分母。平均耗时仅统计成功请求，包含网络与等待。依据数量不代表依据正确性。导出不含样例、理由正文和知识片段；原始输入可按仓库样本版本复现。错误详情请参见 JSON 记录。']
  const blob = new Blob([format === 'json' ? JSON.stringify(report, null, 2) : lines.join('\n')], { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `classification-evaluation-${snapshot.value.startedAt.replaceAll(':', '-')}.${format}`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function markdownCell(value?: string) {
  return (value || '—').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
}
</script>

<style scoped>
.evaluation-page { max-width: 80rem; margin: 0 auto; display: grid; gap: 1.25rem; }
.panel { padding: 1.5rem; border: 1px solid var(--border); border-radius: .75rem; background: var(--card); display: grid; gap: 1rem; }
h1 { font-size: 1.65rem; font-weight: 650; }
h2 { font-size: 1.1rem; font-weight: 600; }
h3 { font-weight: 600; }
p, label, summary { font-size: .875rem; line-height: 1.7; }
.eyebrow { color: var(--primary); font-size: .8rem; font-weight: 600; }
.notice { padding: .75rem; background: var(--muted); border-radius: .5rem; }
.muted { color: var(--muted-foreground); }
.config-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
.config-grid label { display: grid; gap: .3rem; }
input:not([type=checkbox]) { width: 100%; padding: .5rem .75rem; border: 1px solid var(--border); border-radius: .4rem; background: var(--background); color: var(--foreground); }
input[type=checkbox] { accent-color: var(--primary); }
.toolbar, .section-heading { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
.section-heading { justify-content: space-between; }
.summary-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.metric, .result { padding: 1rem; border-radius: .5rem; background: var(--muted); overflow-wrap: anywhere; }
.sample { border-top: 1px solid var(--border); padding-top: 1rem; display: grid; gap: .5rem; }
.sample-title { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; font-weight: 600; }
.tag { font-size: .7rem; padding: .1rem .4rem; background: var(--muted); border-radius: .25rem; }
summary { cursor: pointer; color: var(--primary); }
pre { padding: .75rem; background: var(--muted); overflow: auto; font-size: .75rem; white-space: pre-wrap; overflow-wrap: anywhere; }
progress { width: 100%; accent-color: var(--primary); }
button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 720px) { .summary-grid, .config-grid { grid-template-columns: 1fr; } .panel { padding: 1rem; } }
</style>
