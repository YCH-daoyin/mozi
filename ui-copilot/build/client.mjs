/**
 * Client bundle builder — esbuild + lightningcss.
 *
 * Why this shape (decided in M2; do not revisit without evidence):
 *
 * - **esbuild** keeps `require('react')` verbatim when the specifier is external,
 *   which is exactly what the shell's module table wants. Any bundler that shims
 *   or inlines externals would hand us a second React.
 * - **lightningcss** produces the CSS Modules hash map natively in a documented
 *   shape (`{ local: { name, composes } }`), so no postcss chain is needed.
 * - **tsdown is not an option**: the harness preset (`packages/client/tsdown.client.ts`)
 *   sits in a directory with no `package.json`, so it cannot be imported. Using
 *   tsdown would mean re-implementing the same configuration under another name.
 *
 * The output contract is DSH's, not ours (see `packages/client/*​/lib/client.js`):
 *
 * ```js
 * window.__ModuleLoader__.load({
 *   id: "<package name>",
 *   factory: (require) => { ...body...; return module.exports },
 * })
 * ```
 *
 * Everything inside the factory runs at *materialization*, not at script load,
 * which is what makes the CSS injection below safe: a registered-but-unused
 * bundle injects no style.
 *
 * @module dsh-plugin-ui-copilot/build/client
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'
import { transform } from 'lightningcss'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const ENTRY = join(ROOT, 'src/client/index.jsx')
const OUTPUT = join(ROOT, 'lib/client.js')

/**
 * Baseline modules the shell seeds into the frozen module table.
 *
 * Copied from `packages/client/web/src/platform.ts` (PLATFORM_MODULES). Every one
 * must stay **external**: a second copy of React, of the slot registry, or of the
 * store is a second runtime that cannot see the first one's state. When the shell
 * adds a baseline module, this constant is the single place to update.
 */
const EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

/**
 * CSS Modules naming pattern.
 *
 * `[local]` comes first and the hash last because lightningcss's hash alphabet can
 * begin with `-`, which made the M2 names read as `ui-copilot--qsgka-root`. Putting
 * the local name first keeps the class readable and the stray dash harmless.
 */
const CSS_PATTERN = 'uic-[local]-[hash]'

/**
 * Compile a global stylesheet (`*.global.css`) into a side-effect module: inject it
 * once, export nothing.
 *
 * Global styles are the exception, not the rule: only `tokens.global.css` uses this, because
 * design tokens must reach every component through `:root`. Everything else is a
 * CSS Module, so a class can never leak into the host.
 * @param marker - `data-` attribute marking the injected `<style>`.
 * @returns an esbuild plugin.
 */
function globalCss(marker) {
  return {
    name: 'ui-copilot-global-css',
    setup(pluginBuild) {
      pluginBuild.onLoad({ filter: /\.global\.css$/ }, async args => {
        const path = args.path
        const source = await readFile(path)
        const result = transform({ filename: path, code: source, minify: true })
        const name = path.replaceAll('\\', '/').split('/').slice(-1)[0]
        const contents = `
const marker = ${JSON.stringify(marker)};
const id = ${JSON.stringify(name)};
if (typeof document !== 'undefined' && document.head.querySelector('[' + marker + '="' + id + '"]') === null) {
  const style = document.createElement('style');
  style.setAttribute(marker, id);
  style.textContent = ${JSON.stringify(result.code.toString())};
  document.head.appendChild(style);
}
export {};
`
        return { contents, loader: 'js', resolveDir: dirname(path) }
      })
    },
  }
}

/**
 * Compile `*.module.css` into a JS module: inject the sheet once, export the map.
 *
 * Injection runs at module evaluation time — inside the bundle factory, i.e. at
 * materialization — and is guarded by a `data-` marker so a re-materialisation
 * cannot append a second copy of the same sheet.
 * @param pattern - CSS Modules naming pattern.
 * @returns an esbuild plugin.
 */
function cssModules(pattern) {
  return {
    name: 'ui-copilot-css-modules',
    setup(pluginBuild) {
      pluginBuild.onLoad({ filter: /\.module\.css$/ }, async args => {
        const source = await readFile(args.path)
        const result = transform({
          filename: args.path,
          code: source,
          cssModules: { pattern },
          minify: true,
        })
        // lightningcss: `{ local: { name, composes } }` → `{ local: 'hashed' }`.
        const classes = {}
        for (const [local, entry] of Object.entries(result.exports ?? {})) classes[local] = entry.name

        const name = args.path.replaceAll('\\', '/').split('/').slice(-1)[0]
        const contents = `
const css = ${JSON.stringify(result.code.toString())};
const marker = 'data-ui-copilot-css';
const id = ${JSON.stringify(name)};
if (typeof document !== 'undefined' && document.head.querySelector('[' + marker + '="' + id + '"]') === null) {
  const style = document.createElement('style');
  style.setAttribute(marker, id);
  style.textContent = css;
  document.head.appendChild(style);
}
export default ${JSON.stringify(classes)};
`
        return { contents, loader: 'js', resolveDir: dirname(args.path) }
      })
    },
  }
}

/** Read the package name; the registration id must equal it. */
async function packageName() {
  const raw = await readFile(join(ROOT, 'package.json'), 'utf8')
  return JSON.parse(raw).name
}

const id = await packageName()

const built = await build({
  entryPoints: [ENTRY],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  external: EXTERNALS,
  plugins: [cssModules(CSS_PATTERN), globalCss('data-ui-copilot-tokens')],
  legalComments: 'none',
  logLevel: 'warning',
})

const body = built.outputFiles[0].text
const wrapped = `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(id)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
${body}
\t\treturn module.exports;
\t}
});
`

await mkdir(dirname(OUTPUT), { recursive: true })
await writeFile(OUTPUT, wrapped, 'utf8')
console.log(`[ui-copilot] client bundle → lib/client.js (${Buffer.byteLength(wrapped)} bytes, ${EXTERNALS.length} externals, css ${CSS_PATTERN})`)
