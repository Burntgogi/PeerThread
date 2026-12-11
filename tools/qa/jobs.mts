import Database from 'better-sqlite3'
const db = new Database(process.argv[2], { readonly: true, fileMustExist: true })
console.log(db.prepare("select id, title, status, page_count from papers").all())
console.log(db.prepare("select id, handle, substr(spec,1,400) spec from agents").all())
const jobs = db.prepare("select * from agent_jobs order by id desc limit 8").all() as any[]
for (const j of jobs) { for (const k of Object.keys(j)) if (typeof j[k] === 'string' && j[k].length > 600) j[k] = j[k].slice(0, 600) + '…(' + j[k].length + ')'; console.log(j) }
