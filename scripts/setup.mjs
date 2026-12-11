import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { printDoctorReport, runDoctor } from './doctor.mjs'

const args = new Set(process.argv.slice(2))
const skipBuild = args.has('--no-build') || args.has('--check')
const forceBuild = args.has('--build')

console.log('X_paper 초기 설치·설정 점검을 시작합니다.')
const report = await runDoctor({ dev: args.has('--dev') })
printDoctorReport(report)

if (!report.ok) {
  process.exitCode = 1
} else {
  const needsBuild = forceBuild || !existsSync(resolve('apps/server/dist/main.js')) || !existsSync(resolve('apps/web/dist/index.html'))
  if (needsBuild && !skipBuild) {
    console.log('배포 빌드 산출물을 생성합니다: npm run build')
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const res = spawnSync(npmCmd, ['run', 'build'], { stdio: 'inherit', shell: process.platform === 'win32' })
    if (res.status !== 0) {
      console.error('빌드에 실패했습니다. 오류를 확인한 뒤 다시 실행하세요.')
      process.exitCode = res.status ?? 1
      process.exit()
    }
  }
  console.log('초기 설정 준비가 완료되었습니다.')
  console.log(`- 데이터 폴더: ${report.dataDir}`)
  console.log(`- AI 키 보관:  ${report.credentialsPath} (로컬 평문 저장, 외부 공유 금지)`)
  console.log('')
  console.log('다음 명령으로 X_paper를 시작하세요:')
  console.log(`  1) 일반 실행: npm start       -> http://127.0.0.1:${report.apiPort}`)
  console.log(`  2) 개발 실행: npm run dev     -> http://127.0.0.1:${report.webPort}`)
  console.log('')
  console.log('브라우저에서 홈 상단의 "샘플 가이드 PDF로 체험"을 누르거나 내 PDF를 끌어다 놓으면 바로 시작됩니다.')
  console.log('AI 연결은 왼쪽 메뉴 [연결]에서 설정할 수 있으며, 미연결 상태에서는 연습용(모의) 에이전트로 동작합니다.')
}
