import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseArg(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const freePort = typeof address === 'object' && address ? address.port : 18787
      server.close(() => resolvePort(freePort))
    })
  })
}

function resolvePackageDir(pkgName, fromDir) {
  let cursor = resolve(fromDir)
  while (true) {
    const candidate = join(cursor, 'node_modules', ...pkgName.split('/'))
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(cursor)
    if (parent === cursor) break
    if (!cursor.startsWith(repoRoot)) break
    cursor = parent
  }
  return null
}

function collectRuntimePackages(serverPkgJson) {
  const visited = new Set()
  const collected = []
  const queue = []

  const rootDeps = Object.keys(serverPkgJson.dependencies ?? {})
  for (const dep of rootDeps) {
    if (dep.startsWith('@xpaper/')) continue
    queue.push({ name: dep, from: join(repoRoot, 'apps', 'server'), optional: false })
  }

  while (queue.length > 0) {
    const { name, from, optional } = queue.shift()
    const resolvedDir = resolvePackageDir(name, from)
    if (!resolvedDir) {
      if (optional) continue
      throw new Error(`Required runtime dependency not found: ${name} (from ${from})`)
    }
    const relToRootModules = relative(join(repoRoot, 'node_modules'), resolvedDir)
    if (relToRootModules.startsWith('..')) {
      throw new Error(`Unexpected dependency path outside root node_modules: ${resolvedDir}`)
    }
    if (visited.has(relToRootModules)) continue
    visited.add(relToRootModules)
    collected.push({ name, sourceDir: resolvedDir, relPath: relToRootModules })

    const pkg = JSON.parse(readFileSync(join(resolvedDir, 'package.json'), 'utf8'))
    const deps = Object.keys(pkg.dependencies ?? {})
    const optDeps = Object.keys(pkg.optionalDependencies ?? {})
    for (const child of deps) {
      if (child.startsWith('@xpaper/')) continue
      queue.push({ name: child, from: resolvedDir, optional: false })
    }
    for (const child of optDeps) {
      if (child.startsWith('@xpaper/')) continue
      queue.push({ name: child, from: resolvedDir, optional: true })
    }
  }
  return collected
}

function copyPackageFiltered(sourceDir, destDir, pkgName) {
  mkdirSync(dirname(destDir), { recursive: true })
  const realSrc = lstatSync(sourceDir).isSymbolicLink() ? realpathSync(sourceDir) : sourceDir
  cpSync(realSrc, destDir, {
    recursive: true,
    dereference: true,
    filter: src => {
      const rel = relative(realSrc, src).replace(/\\/g, '/')
      if (!rel) return true
      // Nested node_modules are copied selectively via graph walk rather than blindly pulling dev trees.
      if (rel === 'node_modules' || rel.startsWith('node_modules/')) return false
      if (rel === '.git' || rel.startsWith('.git/')) return false
      if (pkgName === 'better-sqlite3') {
        if (rel === 'deps' || rel.startsWith('deps/')) return false
        if (rel === 'src' || rel.startsWith('src/')) return false
        if (rel === 'binding.gyp') return false
        if (rel.startsWith('prebuilds/') && rel !== 'prebuilds/win32-x64.node') return false
      }
      return true
    },
  })
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error(`Windows x64 portable packaging requires win32/x64 host (current: ${process.platform}/${process.arch})`)
  }

  const rawVersion = parseArg('--version', process.env.PEERTHREAD_VERSION || 'v0.1.0-beta')
  const safeVersion = rawVersion.replace(/[^0-9A-Za-z._-]/g, '') || 'v0.1.0-beta'
  const semverVersion = safeVersion.replace(/^v/i, '')
  const outDir = resolve(repoRoot, parseArg('--out-dir', 'release'))
  const keepStage = process.argv.includes('--keep-stage')

  const requiredFiles = [
    'apps/server/dist/main.js',
    'apps/server/dist/worker.js',
    'apps/web/dist/index.html',
    'PeerThread.cmd',
    'scripts/doctor.mjs',
    'LICENSE',
    'README.md',
    'README.ko.md',
  ]
  for (const rel of requiredFiles) {
    if (!existsSync(join(repoRoot, rel))) {
      throw new Error(`Missing required artifact before packaging: ${rel} (run "npm run build" first)`)
    }
  }

  const bundleName = `PeerThread-${safeVersion}-win-x64`
  const stageDir = join(outDir, bundleName)
  const zipPath = join(outDir, `${bundleName}.zip`)

  mkdirSync(outDir, { recursive: true })
  rmSync(stageDir, { recursive: true, force: true })
  rmSync(zipPath, { force: true })
  mkdirSync(stageDir, { recursive: true })

  // 1. Top-level launcher, docs, license, and doctor script
  for (const file of ['PeerThread.cmd', 'LICENSE', 'README.md', 'README.ko.md']) {
    cpSync(join(repoRoot, file), join(stageDir, file))
  }
  mkdirSync(join(stageDir, 'scripts'), { recursive: true })
  cpSync(join(repoRoot, 'scripts/doctor.mjs'), join(stageDir, 'scripts/doctor.mjs'))

  // 2. Bundled Node 22 x64 runtime
  mkdirSync(join(stageDir, 'runtime'), { recursive: true })
  cpSync(process.execPath, join(stageDir, 'runtime/node.exe'))

  // 3. Built server & web dist outputs
  mkdirSync(join(stageDir, 'apps/server'), { recursive: true })
  mkdirSync(join(stageDir, 'apps/web'), { recursive: true })
  cpSync(join(repoRoot, 'apps/server/dist'), join(stageDir, 'apps/server/dist'), { recursive: true })
  cpSync(join(repoRoot, 'apps/web/dist'), join(stageDir, 'apps/web/dist'), { recursive: true })

  // 4. Minimal package manifests so ESM ("type": "module") and app_version work cleanly
  writeFileSync(
    join(stageDir, 'package.json'),
    JSON.stringify(
      {
        name: 'peerthread-portable',
        version: semverVersion,
        license: 'LicenseRef-Serio-NonCommercial-1.1',
        private: true,
        type: 'module',
        engines: { node: '>=22.19' },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  )
  writeFileSync(
    join(stageDir, 'apps/server/package.json'),
    JSON.stringify(
      {
        name: '@xpaper/server',
        version: semverVersion,
        license: 'LicenseRef-Serio-NonCommercial-1.1',
        private: true,
        type: 'module',
      },
      null,
      2,
    ) + '\n',
    'utf8',
  )

  // 5. Production-only server runtime node_modules (including prebuilt better-sqlite3 win32-x64.node)
  const serverPkg = JSON.parse(readFileSync(join(repoRoot, 'apps/server/package.json'), 'utf8'))
  const packages = collectRuntimePackages(serverPkg)
  for (const pkg of packages) {
    copyPackageFiltered(pkg.sourceDir, join(stageDir, 'node_modules', pkg.relPath), pkg.name)
  }

  // Verify better-sqlite3 native addon exists in staged bundle
  const sqlitePrebuild = join(stageDir, 'node_modules/better-sqlite3/prebuilds/win32-x64.node')
  const sqliteBuild = join(stageDir, 'node_modules/better-sqlite3/build/Release/better_sqlite3.node')
  if (!existsSync(sqlitePrebuild) && !existsSync(sqliteBuild)) {
    throw new Error('better-sqlite3 native win32-x64 addon missing from staged portable bundle')
  }

  // 6. Verify staged portable bundle with bundled runtime/node.exe via doctor.mjs
  const probeDataDir = join(tmpdir(), `peerthread-pkg-doctor-${process.pid}-${Date.now()}`)
  const probePort = await getFreePort()
  try {
    const out = execFileSync(
      join(stageDir, 'runtime/node.exe'),
      [join(stageDir, 'scripts/doctor.mjs'), '--json'],
      {
        cwd: stageDir,
        encoding: 'utf8',
        env: {
          SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
          TEMP: tmpdir(),
          TMP: tmpdir(),
          XPAPER_DATA_DIR: probeDataDir,
          XPAPER_PORT: String(probePort),
        },
      },
    )
    const report = JSON.parse(out)
    if (!report.ok) {
      throw new Error(`Portable doctor check failed:\n${out}`)
    }
  } finally {
    rmSync(probeDataDir, { recursive: true, force: true })
  }

  // 7. Create portable ZIP archive using Windows bsdtar
  const systemTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  execFileSync(systemTar, ['-a', '-c', '-f', zipPath, '-C', outDir, bundleName], {
    stdio: 'inherit',
  })

  // 8. Write SHA256SUMS.txt
  const hash = createHash('sha256').update(readFileSync(zipPath)).digest('hex')
  const sumsPath = join(outDir, 'SHA256SUMS.txt')
  writeFileSync(sumsPath, `${hash}  ${bundleName}.zip\n`, 'utf8')

  const zipBytes = statSync(zipPath).size
  if (!keepStage) {
    rmSync(stageDir, { recursive: true, force: true })
  }

  console.log(`\nPortable package created:`)
  console.log(`  ZIP     : ${zipPath}`)
  console.log(`  Size    : ${(zipBytes / (1024 * 1024)).toFixed(2)} MB`)
  console.log(`  Node    : ${process.version} (${process.platform}-${process.arch})`)
  console.log(`  Packages: ${packages.length} runtime packages`)
  console.log(`  SHA256  : ${hash}`)
  console.log(`  Checksums: ${sumsPath}`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
