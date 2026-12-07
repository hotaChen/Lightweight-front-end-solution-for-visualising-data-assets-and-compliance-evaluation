<template>
  <section class="chart-card">
    <h3>{{ data.title }}</h3>
    <p>{{ data.source }}</p>
    <p v-if="data.note">{{ data.note }}</p>
    <p v-if="data.topAsset">风险最高：{{ data.topAsset.score }} 分 · {{ data.topTies }} 张并列</p>
    <div v-if="data.lineage && (data.lineage.upstream.length || data.lineage.downstream.length)" class="lineage-graph" aria-label="已登记血缘关系">
      <div><b>上游</b><span v-for="(item,i) in data.lineage.upstream.slice(0,8)" :key="i">{{ item }}</span></div>
      <i aria-hidden="true">→</i><strong>{{ data.lineage.center }}</strong><i aria-hidden="true">→</i>
      <div><b>下游</b><span v-for="(item,i) in data.lineage.downstream.slice(0,8)" :key="i">{{ item }}</span></div>
    </div>
    <details v-if="data.ranking?.length" open>
      <summary>风险排序（前 {{ data.ranking.length }} 项）</summary>
      <table><thead><tr><th>资产</th><th>风险分</th></tr></thead>
        <tbody><tr v-for="(row, i) in data.ranking" :key="i"><td>{{ row.label }}</td><td>{{ row.value }}</td></tr></tbody>
      </table>
    </details>
    <p v-if="!rows.length">当前范围没有可绘制的数据。</p>
    <div v-for="row in rows" :key="row.label" class="bar-row">
      <span>{{ row.label }}</span>
      <div class="track" aria-hidden="true"><div :style="{ width: (row.value / max * 100) + '%' }" /></div>
      <strong>{{ row.value.toLocaleString() }}</strong>
    </div>
    <p v-if="data.rows.length > rows.length">显示数量最高的 {{ rows.length }} 项</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { WorkspaceChart } from '@/api/rag'
const props = defineProps<{ data: WorkspaceChart }>()
const rows = computed(() => props.data.rows.filter(r => typeof r.label === 'string' && Number.isFinite(r.value) && r.value >= 0).sort((a,b) => b.value-a.value).slice(0, 12))
const max = computed(() => Math.max(1, ...rows.value.map(r => r.value)))
</script>

<style scoped>
.chart-card { display: grid; gap: .85rem; padding: 1.2rem; background: var(--card); border: 1px solid var(--border); border-radius: .8rem; }
h3 { font-size: 1rem; font-weight: 700; }
p { font-size: .8rem; color: var(--muted-foreground); }
.bar-row { display: grid; grid-template-columns: minmax(5rem, 1fr) 2fr minmax(2rem,auto); align-items: center; gap: .7rem; font-size: .8rem; overflow-wrap: anywhere; }
.track { background: var(--muted); border-radius: .3rem; }
.track > div { height: .65rem; background: var(--primary); border-radius: .3rem; }

details { font-size:.8rem; }
summary { cursor:pointer; }
table { width:100%; margin-top:.4rem; border-collapse:collapse; }
th,td { padding:.32rem .4rem; border-bottom:1px solid var(--border); text-align:left; overflow-wrap:anywhere; }
th:last-child,td:last-child { text-align:right; white-space:nowrap; }
.lineage-graph { display:grid; grid-template-columns:1fr auto 1fr auto 1fr; align-items:center; gap:.3rem; font-size:.72rem; }
.lineage-graph div { display:grid; gap:.25rem; }
.lineage-graph :is(strong,span) { border:1px solid var(--border); border-radius:.35rem; background:var(--accent); padding:.35rem; overflow-wrap:anywhere; }
</style>
