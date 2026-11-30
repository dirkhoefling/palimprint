/**
 * Generates src/renderer/src/licenses.ts from the installed packages'
 * LICENSE files and package.json metadata. Re-run after changing
 * dependencies: node scripts/gen-licenses.js
 */
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')

// Packages shown on the About page. `runtime: true` = shipped inside the app.
const PACKAGES = [
  { name: 'electron', runtime: true },
  { name: 'react', runtime: true },
  { name: 'react-dom', runtime: true },
  { name: 'konva', runtime: true },
  { name: 'react-konva', runtime: true },
  // Transitive packages that Vite bundles into the renderer:
  { name: 'react-reconciler', runtime: true },
  { name: 'scheduler', runtime: true },
  { name: 'its-fine', runtime: true },
  { name: 'loose-envify', runtime: true },
  { name: 'js-tokens', runtime: true },
  { name: 'vite', runtime: false },
  { name: 'electron-vite', runtime: false },
  { name: 'typescript', runtime: false },
  { name: 'electron-builder', runtime: false }
]

const entries = PACKAGES.map(({ name, runtime }) => {
  const dir = path.join(root, 'node_modules', name)
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const licFile = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
  const text = licFile
    ? fs.readFileSync(path.join(dir, licFile), 'utf8').replace(/\r\n/g, '\n').trim()
    : '(license text not found in package)'
  return {
    name,
    version: pj.version,
    license: pj.license || 'unknown',
    runtime,
    text
  }
})

const appPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const appLicenseText = fs
  .readFileSync(path.join(root, 'LICENSE'), 'utf8')
  .replace(/\r\n/g, '\n')
  .trim()

const out =
  '// GENERATED FILE — do not edit by hand.\n' +
  '// Regenerate with: node scripts/gen-licenses.js\n\n' +
  `export const APP_VERSION = ${JSON.stringify(appPkg.version)}\n` +
  `export const APP_AUTHOR = ${JSON.stringify(appPkg.author)}\n` +
  `export const APP_LICENSE = ${JSON.stringify(appPkg.license)}\n` +
  `export const APP_LICENSE_TEXT = ${JSON.stringify(appLicenseText)}\n\n` +
  'export interface OssLicense {\n' +
  '  name: string\n' +
  '  version: string\n' +
  '  license: string\n' +
  '  /** true = shipped inside the app; false = build tooling */\n' +
  '  runtime: boolean\n' +
  '  text: string\n' +
  '}\n\n' +
  `export const OSS_LICENSES: OssLicense[] = ${JSON.stringify(entries, null, 2)}\n`

fs.writeFileSync(path.join(root, 'src', 'renderer', 'src', 'licenses.ts'), out)

// Repo-level notices file with the full license texts, linked from the README.
const notices =
  '# Third-party notices\n\n' +
  '<!-- GENERATED FILE — regenerate with: node scripts/gen-licenses.js -->\n\n' +
  'Palimprint is built on the following open source software. The full license\n' +
  'and copyright texts below are copied verbatim from the installed packages.\n' +
  'They are also viewable inside the app under *About*.\n\n' +
  '| Package | Version | License | |\n|---|---|---|---|\n' +
  entries
    .map(
      (e) =>
        `| ${e.name} | ${e.version} | ${e.license} | ${e.runtime ? 'shipped' : 'build tool'} |`
    )
    .join('\n') +
  '\n\nThe packaged application additionally ships Electron\'s own notice files\n' +
  '(`LICENSE.electron.txt` and `LICENSES.chromium.html`) covering Chromium, Node.js\n' +
  'and their third-party components.\n\n' +
  entries
    .map((e) => `## ${e.name} ${e.version} (${e.license})\n\n\`\`\`\n${e.text}\n\`\`\``)
    .join('\n\n')

fs.writeFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), notices + '\n')
console.log(
  'licenses.ts + THIRD-PARTY-NOTICES.md written:',
  entries.map((e) => `${e.name}@${e.version} (${e.license})`).join(', ')
)
