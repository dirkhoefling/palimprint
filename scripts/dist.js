/**
 * Builds and packages the app with version <major>.<minor>.<commit count>,
 * e.g. 0.1.42 after the 42nd commit. The patch number is injected into the
 * packaged app via electron-builder's extraMetadata, so package.json keeps a
 * stable 0-patch version and the working tree stays clean.
 * Usage: node scripts/dist.js win|mac|linux
 */
const { execSync } = require('child_process')
const path = require('path')

const platform = process.argv[2]
if (!['win', 'mac', 'linux'].includes(platform)) {
  console.error('usage: node scripts/dist.js win|mac|linux')
  process.exit(1)
}

const root = path.join(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))

const commitCount = execSync('git rev-list --count HEAD', { cwd: root, encoding: 'utf8' }).trim()
const commit = execSync('git rev-parse --short HEAD', { cwd: root, encoding: 'utf8' }).trim()
const [major, minor] = pkg.version.split('.')
const version = `${major}.${minor}.${commitCount}`

console.log(`Packaging ${pkg.name} ${version} (${commit}) for ${platform}`)
execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' })
execSync(
  // --publish never: releases are created by .github/workflows/release.yml,
  // electron-builder must not try to publish on its own when it detects CI.
  `npx electron-builder --${platform} --publish never -c.extraMetadata.version=${version} -c.extraMetadata.commit=${commit}`,
  { cwd: root, stdio: 'inherit' }
)
