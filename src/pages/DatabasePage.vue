<template>
  <AppShell :breadcrumbs="[{ label: '数据资产平台', href: '/' }, { label: '数据库扫描' }]">
    <div class="database-page">
      <header><h1>数据库接入与字段扫描</h1><p>从只读业务库读取结构与受控样例，将初筛结果定位到数据库、表和字段。</p></header>
      <p class="notice">当前支持 SQLite。分类采用本地规则初筛，全部结果需人工复核；复杂场景路由标记供后续 Wiki / Agent 接入。样例原文不会保存或返回。</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <section class="panel">
        <div class="section-head"><h2>1. 连接检查与选表</h2><button :disabled="connecting" @click="connect">{{ connecting ? '检查中…' : '检查连接' }}</button></div>
        <p v-if="source">{{ source.database }} · {{ source.engine }} · 只读 · {{ source.tables.length }} 张表</p>
        <p v-else>在项目 .env 中配置 SOURCE_DATABASE_PATH 后启动 API，再检查连接。</p>
        <div v-if="source" class="controls">
          <label>搜索表名<input v-model="tableQuery" placeholder="输入表名筛选" /></label>
          <label>每表采样行数<input v-model.number="sampleLimit" type="number" min="0" max="20" /></label>
          <button @click="selectFiltered">选中匹配表（{{ filteredTables.length }}）</button>
          <button @click="selected = []">清空选择</button>
        </div>
        <div v-if="source" class="table-picker">
          <label v-for="t in displayedTables" :key="t.name"><input v-model="selected" type="checkbox" :value="t.name" /><span>{{ t.name }}</span><small>{{ t.fieldCount }} 字段</small></label>
          <p v-if="filteredTables.length > 60">显示前 60 张，请搜索表名缩小范围；“选中匹配表”包含全部匹配结果。</p>
        </div>
        <div class="section-head"><span>已选 {{ selected.length }} 张表 · 采样为前 N 行，可能存在顺序偏差</span><button class="primary" :disabled="!selected.length || scanning || starting || !validLimit" @click="start">{{ starting ? '提交中…' : scanning ? '扫描中…' : '开始扫描' }}</button></div>
      </section>
      <section class="panel">
        <div class="section-head"><h2>2. 扫描记录</h2><button @click="refreshRuns">刷新记录</button></div>
        <label>查看任务<select :value="run?.id || ''" @change="chooseRun(($event.target as HTMLSelectElement).value)"><option value="">选择任务</option><option v-for="item in runs" :key="item.id" :value="item.id">{{ item.started_at }} · {{ item.status }} · {{ item.total_tables }} 表</option></select></label>
        <template v-if="run">
          <p class="mono">任务 {{ run.id }} · {{ run.status }}</p>
          <progress :value="run.success_tables + run.failed_tables" :max="run.total_tables || 1" />
          <div class="metrics"><div><strong>{{ run.success_tables }} / {{ run.total_tables }}</strong><span>成功表 / 总表</span></div><div><strong>{{ run.total_fields }}</strong><span>已初筛字段</span></div><div><strong>{{ run.review_fields }}</strong><span>待人工复核</span></div><div><strong>{{ run.failed_tables }}</strong><span>失败表</span></div><div><strong>{{ run.sampled_rows }}</strong><span>实际采样行</span></div><div><strong>{{ run.duration_ms?.toFixed(1) ?? '…' }}</strong><span>扫描耗时 ms</span></div></div>
          <ul v-if="run.errors.length" class="error"><li v-for="(e,i) in run.errors" :key="i">{{ e.table || '任务' }}：{{ e.message }}</li></ul>
          <p>记录保留任务统计；字段详情显示每张表最后一次成功扫描的结果。重扫失败时保留上次结果。时间显示为 UTC（Z）。</p>
        </template>
        <p v-else>暂无任务。扫描完成后，可在资产目录和下方结果中查看字段。</p>
      </section>
      <section class="panel">
        <div class="section-head"><h2>3. 字段定位与复核</h2><router-link to="/catalog">查看资产目录 →</router-link></div>
        <div class="controls">
          <label>表名（精确）<input v-model="resultTable" placeholder="例如 bank_marketing" /></label>
          <label>字段名（精确）<input v-model="resultField" placeholder="例如 balance" /></label>
          <label><input v-model="onlyReview" type="checkbox" />仅待复核</label>
          <label><input v-model="onlyRun" type="checkbox" />仅所选任务当前结果</label>
          <button @click="offset = 0; fetchResults()">查询</button>
          <button :disabled="!results.length" @click="downloadPage">导出本页 JSON</button>
        </div>
        <div class="result-scroll"><table><thead><tr><th>数据库 / 表 / 字段</th><th>候选与建议</th><th>依据与复核</th></tr></thead><tbody>
          <tr v-for="r in results" :key="r.field_id"><td><small>{{ r.databaseName }}</small><router-link :to="{ path: `/catalog/${r.assetId}`, query: { field: r.name } }">{{ r.tableName }} / {{ r.name }}</router-link></td><td>{{ r.candidates.join('、') || '证据不足（展示占位）' }}<small>{{ r.level }} · 待复核</small></td><td>{{ r.reason }}<small>{{ r.regulation }} · {{ r.decision_path }}</small></td></tr>
          <tr v-if="!results.length"><td colspan="3">{{ resultsLoading ? '查询中…' : '暂无匹配结果' }}</td></tr>
        </tbody></table></div>
        <div class="section-head"><span>共 {{ total }} 个当前结果 · 每页 50 项</span><div class="pager"><button :disabled="offset === 0 || resultsLoading" @click="offset -= 50; fetchResults()">上一页</button><span>{{ Math.floor(offset/50)+1 }} / {{ Math.max(1,Math.ceil(total/50)) }}</span><button :disabled="offset + 50 >= total || resultsLoading" @click="offset += 50; fetchResults()">下一页</button></div></div>
      </section>
    </div>
  </AppShell>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import AppShell from '@/components/AppShell.vue'
import { loadPlatformData } from '@/data'
interface Source { database: string; engine: string; tables: { name: string; fieldCount: number }[] }
interface Run { id: string; status: string; started_at: string; total_tables: number; success_tables: number; failed_tables: number; total_fields: number; review_fields: number; sampled_rows: number; duration_ms?: number; errors: { table?: string; message: string }[] }
interface Result { field_id: number; assetId: string; databaseName: string; tableName: string; name: string; candidates: string[]; level: string; reason: string; regulation: string; decision_path: string }
const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
const source = ref<Source>(), run = ref<Run>(), runs = ref<Run[]>([])
const selected = ref<string[]>([]), tableQuery = ref(''), sampleLimit = ref(10)
const error = ref(''), connecting = ref(false), starting = ref(false), resultsLoading = ref(false)
const results = ref<Result[]>([]), total = ref(0), offset = ref(0), resultTable = ref(''), resultField = ref(''), onlyReview = ref(false), onlyRun = ref(false)
const scanning = computed(() => run.value?.status === 'RUNNING' || runs.value.some(r => r.status === 'RUNNING'))
const validLimit = computed(() => Number.isInteger(sampleLimit.value) && sampleLimit.value >= 0 && sampleLimit.value <= 20)
const filteredTables = computed(() => source.value?.tables.filter(t => t.name.toLowerCase().includes(tableQuery.value.toLowerCase())) || [])
const displayedTables = computed(() => filteredTables.value.slice(0, 60))
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
const abort = new AbortController()
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: abort.signal })
  const data = await response.json()
  if (!response.ok) throw new Error(data.message || `请求失败 ${response.status}`)
  return data as T
}
function report(e: unknown) { if (!disposed) error.value = e instanceof Error ? e.message : '操作失败' }
async function connect() {
  connecting.value = true; error.value = ''
  try { source.value = await request<Source>('/source'); selected.value = selected.value.filter(n => source.value!.tables.some(t => t.name === n)) }
  catch (e) { source.value = undefined; selected.value = []; report(e) }
  finally { connecting.value = false }
}
function selectFiltered() { selected.value = [...new Set([...selected.value, ...filteredTables.value.map(t => t.name)])] }
async function refreshRuns() { try { runs.value = await request<Run[]>('/scans') } catch (e) { report(e) } }
async function fetchResults() {
  resultsLoading.value = true
  try {
    const params = new URLSearchParams({ limit: '50', offset: String(offset.value) })
    if (resultTable.value) params.set('table', resultTable.value)
    if (resultField.value) params.set('field', resultField.value)
    if (onlyReview.value) params.set('review', 'true')
    if (onlyRun.value && run.value) params.set('runId', run.value.id)
    const data = await request<{ items: Result[]; total: number }>(`/assessments?${params}`)
    results.value = data.items; total.value = data.total
  } catch (e) { report(e) }
  finally { resultsLoading.value = false }
}
async function poll(id: string) {
  clearTimeout(timer)
  try {
    const latest = await request<Run>(`/scans/${encodeURIComponent(id)}`)
    if (disposed || run.value?.id !== id) return
    run.value = latest
    if (latest.status === 'RUNNING') timer = setTimeout(() => { void poll(id) }, 500)
    else { await refreshRuns(); await fetchResults(); void loadPlatformData(true) }
  } catch (e) { report(e); if (!disposed) timer = setTimeout(() => { void poll(id) }, 2000) }
}
async function chooseRun(id: string) {
  clearTimeout(timer)
  run.value = runs.value.find(r => r.id === id)
  if (run.value) await poll(id)
}
async function start() {
  starting.value = true; error.value = ''
  try {
    run.value = await request<Run>('/scans', { tableNames: selected.value, sampleLimit: sampleLimit.value })
    await refreshRuns(); await poll(run.value.id)
  } catch (e) { report(e) }
  finally { starting.value = false }
}
function downloadPage() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(results.value, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a'); a.href = url; a.download = `field-assessments-page-${Math.floor(offset.value/50)+1}.json`; a.click(); URL.revokeObjectURL(url)
}
onMounted(async () => { await connect(); await refreshRuns(); await fetchResults(); if (runs.value[0]) await chooseRun(runs.value[0].id) })
onUnmounted(() => { disposed = true; clearTimeout(timer); abort.abort() })
</script>

<style scoped>
.database-page { max-width: 90rem; margin: auto; display: flex; flex-direction: column; gap: 1.25rem; }
h1 { font-size: 1.5rem; font-weight: 650; } h2 { font-size: 1rem; font-weight: 600; }
p,small { color: var(--muted-foreground); font-size: .82rem; line-height: 1.65; overflow-wrap: anywhere; }
.panel { padding: 1.25rem; border: 1px solid var(--border); border-radius: .75rem; background: var(--card); display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
.notice { background: #eff6ff; padding: 1rem; color: #1e40af; border-radius: .6rem; }
.error { color: #b91c1c; background: #fef2f2; padding: .8rem; border-radius: .5rem; }
.section-head,.controls,.pager { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; } .section-head { justify-content: space-between; font-size: .8rem; }
button { border: 1px solid var(--border); border-radius: .4rem; padding: .5rem .8rem; font-size: .8rem; } button:disabled { opacity: .45; cursor: default; } .primary { background: var(--primary); color: var(--primary-foreground); }
label { display: flex; gap: .5rem; align-items: center; font-size: .8rem; } input:not([type=checkbox]),select { border: 1px solid var(--border); border-radius: .4rem; padding: .5rem; background: var(--background); max-width: 100%; min-width: 0; } input[type=number] { width: 5rem; }
.table-picker { display: grid; grid-template-columns: repeat(auto-fill,minmax(240px,1fr)); gap: .5rem; max-height: 260px; overflow: auto; } .table-picker label { padding: .5rem; border: 1px solid var(--border); border-radius: .35rem; } .table-picker span { overflow-wrap: anywhere; flex: 1; }
.metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(130px,1fr)); gap: .75rem; } .metrics div { border: 1px solid var(--border); padding: .8rem; border-radius: .5rem; display: flex; flex-direction: column; gap: .4rem; } .metrics strong { font-size: 1.35rem; } .metrics span { font-size: .75rem; color: var(--muted-foreground); }
progress { width: 100%; accent-color: var(--primary); } .mono { font-family: var(--font-mono); }
.result-scroll { overflow-x: auto; } table { border-collapse: collapse; width: 100%; font-size: .8rem; } th,td { padding: .75rem; text-align: left; vertical-align: top; border-bottom: 1px solid var(--border); min-width: 170px; } td:nth-child(3) { min-width: 280px; } td small,td a { display: block; } a { color: var(--primary); }
@media(max-width:600px) { .panel { padding: .8rem; } .controls { align-items: stretch; flex-direction: column; } label { flex-wrap: wrap; } }
</style>
