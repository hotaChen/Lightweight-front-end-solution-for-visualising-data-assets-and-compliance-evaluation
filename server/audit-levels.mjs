import { DatabaseSync } from 'node:sqlite'

const path = process.argv[2]
if (!path) throw new Error('Usage: node server/audit-levels.mjs path/to/platform.sqlite')
const db = new DatabaseSync(path, { readOnly: true })
try {
  const rank = column => `CASE ${column} WHEN '核心' THEN 1 WHEN '敏感' THEN 2 WHEN '内部' THEN 3 WHEN '公开' THEN 4 END`
  console.log(JSON.stringify({
    tables: db.prepare('SELECT level, COUNT(*) AS count FROM assets GROUP BY level').all(),
    fields: db.prepare('SELECT level, COUNT(*) AS count FROM fields GROUP BY level').all(),
    scannedTables: db.prepare('SELECT level, COUNT(*) AS count FROM assets JOIN source_assets ON source_assets.asset_id=assets.id GROUP BY level').all(),
    rankMismatches: db.prepare(`SELECT COUNT(*) AS count FROM (
      SELECT a.id, ${rank('a.level')} AS table_rank, MIN(${rank('f.level')}) AS max_field_rank
      FROM assets a JOIN source_assets s ON s.asset_id=a.id JOIN fields f ON f.asset_id=a.id
      GROUP BY a.id
    ) WHERE table_rank IS NOT max_field_rank`).get().count,
    lastRuns: db.prepare('SELECT status, success_tables, failed_tables, total_fields, review_fields, sampled_rows, duration_ms FROM scan_runs ORDER BY started_at DESC LIMIT 3').all(),
  }, null, 2))
} finally {
  db.close()
}
