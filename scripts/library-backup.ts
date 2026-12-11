import { createBackup, restoreBackup, verifyBackup } from '../apps/server/src/db/backup.ts'

const [command, input, output, ...extra] = process.argv.slice(2)
const active = process.env.XPAPER_DATA_DIR || './data'
try {
  if (command === 'backup' && input && (!output || output === '--pdfs') && !extra.length) {
    await createBackup(active, input, output === '--pdfs')
    console.log('백업 완료 · ' + input)
  } else if (command === 'verify' && input && !output) {
    const manifest = await verifyBackup(input)
    console.log('무결성 확인 · SQLite v' + manifest.database_version + ' · 파일 ' + manifest.files.length + '개')
  } else if (command === 'restore' && input && output && !extra.length) {
    await restoreBackup(input, output, active)
    console.log('새 서재로 복원 완료 · ' + output)
  } else throw new Error('사용법: backup <새 폴더> [--pdfs] | verify <백업 폴더> | restore <백업 폴더> <새 서재 폴더>')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
