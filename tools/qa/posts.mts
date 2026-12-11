import Database from 'better-sqlite3'
const db = new Database(process.argv[2], { readonly: true, fileMustExist: true })
for (const id of process.argv.slice(3).map(Number)) console.log(db.prepare("select id, author_type, agent_id, kind, status, length(text) len, text, meta from posts where id=?").get(id))
