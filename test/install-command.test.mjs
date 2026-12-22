// What this component is for is a translation that a find-and-replace gets wrong, and a choice that
// has to hold across every block on the page and in other tabs. The translation cases below are the
// ones measured on the real tools where a tool was available (npm 11 and bun 1.4 on 2026-12-22) —
// `bun test` running bun's own test runner instead of the script, npm's lowercase `-d` being a log
// level and not --dev, npm keeping `--port` for itself unless it comes after `--`. pnpm and Yarn
// were not installed on the machine that wrote these, so their forms follow their documentation.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { loadComponent, render, walk, byRole } from "./_react-harness.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

// --- a window with storage and real events ---------------------------------------------------------
const store = new Map()
let storageThrows = false
const localStorage = {
  getItem(key) {
    if (storageThrows) throw new Error("SecurityError")
    return store.has(key) ? store.get(key) : null
  },
  setItem(key, value) {
    if (storageThrows) throw new Error("SecurityError")
    store.set(key, String(value))
  },
}
const target = new EventTarget()
const listenerCount = { storage: 0, "install-command:change": 0 }
globalThis.window = {
  localStorage,
  addEventListener(type, fn) {
    listenerCount[type] = (listenerCount[type] ?? 0) + 1
    target.addEventListener(type, fn)
  },
  removeEventListener(type, fn) {
    listenerCount[type] -= 1
    target.removeEventListener(type, fn)
  },
  dispatchEvent: (event) => target.dispatchEvent(event),
}
const dispatched = []
target.addEventListener("install-command:change", (event) => dispatched.push(event.detail))

function reset() {
  store.clear()
  storageThrows = false
  dispatched.length = 0
}

// The code block itself is tested on its own; here it only has to be handed the right string.
const CodeBlock = () => null
const { InstallCommand, translateCommand, PACKAGE_MANAGERS } = loadComponent(
  join(ROOT, "registry", "ui", "install-command.tsx"),
  { stubs: { "@/registry/ui/code-block": { CodeBlock } } }
)

const all = (command) => Object.fromEntries(PACKAGE_MANAGERS.map((pm) => [pm, translateCommand(command, pm)]))

// --- translation -----------------------------------------------------------------------------------

test("an install becomes add, and npm's own text is never touched", () => {
  assert.deepEqual(all("npm install zod react-hook-form"), {
    npm: "npm install zod react-hook-form",
    pnpm: "pnpm add zod react-hook-form",
    yarn: "yarn add zod react-hook-form",
    bun: "bun add zod react-hook-form",
  })
  // npm's aliases, typos included, are all the same install.
  for (const alias of ["i", "add", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall"]) {
    assert.equal(translateCommand(`npm ${alias} zod`, "pnpm"), "pnpm add zod", alias)
  }
  // Package specs travel verbatim, whatever their shape.
  assert.equal(
    translateCommand("npm i @scope/pkg@^1.2 github:user/repo ./local file:../x", "yarn"),
    "yarn add @scope/pkg@^1.2 github:user/repo ./local file:../x"
  )
})

test("save flags are translated per manager, and npm's lowercase -d is not --dev", () => {
  assert.deepEqual(all("npm i -D typescript @types/node"), {
    npm: "npm i -D typescript @types/node",
    pnpm: "pnpm add -D typescript @types/node",
    yarn: "yarn add -D typescript @types/node",
    bun: "bun add -d typescript @types/node",
  })
  assert.equal(translateCommand("npm install --save-dev vitest", "bun"), "bun add -d vitest")
  // A run of letters is expanded the way npm expands it (measured: `npm i -DE` saves to devDependencies).
  assert.equal(translateCommand("npm i -DE prettier", "pnpm"), "pnpm add -D -E prettier")
  assert.equal(translateCommand("npm i --save-exact prettier", "bun"), "bun add -E prettier")
  assert.equal(translateCommand("npm i -O fsevents", "yarn"), "yarn add -O fsevents")
  assert.equal(translateCommand("npm i --save-optional fsevents", "bun"), "bun add --optional fsevents")
  assert.equal(translateCommand("npm i --save-peer react", "pnpm"), "pnpm add --save-peer react")
  assert.equal(translateCommand("npm i --save-peer react", "yarn"), "yarn add -P react")
  assert.equal(translateCommand("npm i --save-peer react", "bun"), "bun add --peer react")
  // The default group needs no flag anywhere.
  assert.equal(translateCommand("npm i -S -P --save --save-prod zod", "pnpm"), "pnpm add zod")
  assert.equal(translateCommand("npm i -g -S vercel", "bun"), "bun add -g vercel")
  assert.equal(translateCommand("npm i -g --save-prod vercel", "pnpm"), "pnpm add -g vercel")

  // Measured on npm 11: `npm install -d pkg` saves to dependencies, because `-d` is `--loglevel info`.
  // Bun reads `-d` as --dev, so passing it through, or reading it as dev, would make the tabs disagree.
  for (const pm of ["pnpm", "yarn", "bun"]) {
    assert.equal(translateCommand("npm i -d typescript", pm), null, pm)
    assert.equal(translateCommand("npm i -Dd typescript", pm), null, pm)
  }
})

test("flags with no faithful equivalent refuse the translation instead of dropping it", () => {
  for (const command of [
    "npm install --legacy-peer-deps zod",
    "npm install --force zod",
    "npm i -B zod",
    "npm i --registry https://example.test zod",
    "npm i -D -O zod",
    "npm i -D --save-peer zod",
    "npm i -O --save-peer zod",
    // npm itself refuses a second group: `--save-dev cannot be provided when using --save-prod`.
    "npm i -D -P zod",
    "npm i --save-optional --save-prod zod",
    "npm i -g -D zod",
    "npm install -D",
    "npm install --",
  ]) {
    assert.equal(translateCommand(command, "pnpm"), null, command)
  }
})

test("a global install has no Yarn 2+ form, and the others say -g", () => {
  assert.equal(translateCommand("npm install -g vercel", "pnpm"), "pnpm add -g vercel")
  assert.equal(translateCommand("npm i --global vercel", "bun"), "bun add -g vercel")
  assert.equal(translateCommand("npm install -g vercel", "yarn"), null)
  assert.equal(translateCommand("npm uninstall -g vercel", "pnpm"), "pnpm remove -g vercel")
  assert.equal(translateCommand("npm uninstall -g vercel", "yarn"), null)
})

test("installing from the lockfile and removing translate to each manager's own words", () => {
  assert.deepEqual(all("npm install"), {
    npm: "npm install",
    pnpm: "pnpm install",
    yarn: "yarn install",
    bun: "bun install",
  })
  assert.deepEqual(all("npm ci"), {
    npm: "npm ci",
    pnpm: "pnpm install --frozen-lockfile",
    yarn: "yarn install --immutable",
    bun: "bun install --frozen-lockfile",
  })
  for (const alias of ["clean-install", "ic", "install-clean", "isntall-clean"]) {
    assert.equal(translateCommand(`npm ${alias}`, "bun"), "bun install --frozen-lockfile", alias)
  }
  assert.equal(translateCommand("npm ci --omit=dev", "pnpm"), null)
  for (const alias of ["uninstall", "remove", "rm", "r", "un", "unlink"]) {
    assert.equal(translateCommand(`npm ${alias} lodash`, "yarn"), "yarn remove lodash", alias)
  }
  // Which group it was saved in does not matter for a removal.
  assert.equal(translateCommand("npm rm -D lodash", "bun"), "bun remove lodash")
  assert.equal(translateCommand("npm uninstall", "pnpm"), null)
  assert.equal(translateCommand("npm uninstall -d lodash", "pnpm"), null)
})

test("npx and npm exec fetch and run with dlx, and bun with bunx", () => {
  assert.deepEqual(all("npx shadcn@latest add button"), {
    npm: "npx shadcn@latest add button",
    pnpm: "pnpm dlx shadcn@latest add button",
    yarn: "yarn dlx shadcn@latest add button",
    bun: "bunx shadcn@latest add button",
  })
  // npx's own "don't ask" flag has no counterpart to carry; the package's own flags do.
  assert.equal(translateCommand("npx -y create-thing --yes", "pnpm"), "pnpm dlx create-thing --yes")
  assert.equal(translateCommand("npx --yes degit user/repo app", "bun"), "bunx degit user/repo app")
  assert.equal(translateCommand("npm exec -- prisma migrate dev", "pnpm"), "pnpm dlx prisma migrate dev")
  assert.equal(translateCommand("npm x tsc --init", "yarn"), "yarn dlx tsc --init")
  assert.equal(translateCommand("npx --package=typescript tsc", "pnpm"), null)
  assert.equal(translateCommand("npm exec --package=typescript -- tsc", "pnpm"), null)
  assert.equal(translateCommand("npx", "bun"), null)
})

test("scripts: bun always gets `run`, because `bun test` and `bun build` are bun's own commands", () => {
  assert.deepEqual(all("npm run dev"), {
    npm: "npm run dev",
    pnpm: "pnpm dev",
    yarn: "yarn dev",
    bun: "bun run dev",
  })
  // Measured on bun 1.4: with a "test" and a "build" script in package.json, `bun test` starts the
  // test runner and `bun build` the bundler. `npm test` is the script.
  assert.equal(translateCommand("npm test", "bun"), "bun run test")
  assert.equal(translateCommand("npm t", "bun"), "bun run test")
  assert.equal(translateCommand("npm run build", "bun"), "bun run build")
  assert.equal(translateCommand("npm start", "pnpm"), "pnpm start")
  assert.equal(translateCommand("npm tst", "yarn"), "yarn test")
  // A name that is one of the manager's own commands has to go through `run`.
  assert.equal(translateCommand("npm run deploy", "pnpm"), "pnpm run deploy")
  assert.equal(translateCommand("npm run info", "yarn"), "yarn run info")
  for (const alias of ["run-script", "rum", "urn"]) {
    assert.equal(translateCommand(`npm ${alias} lint`, "pnpm"), "pnpm lint", alias)
  }
  for (const script of ["dev", "build", "start", "test", "lint", "format", "preview", "typecheck"]) {
    assert.equal(translateCommand(`npm run ${script}`, "yarn"), `yarn ${script}`, script)
  }
  assert.equal(translateCommand("npm run", "pnpm"), null)
  assert.equal(translateCommand("npm run --silent dev", "pnpm"), null)
})

test("script arguments: after npm's `--` they belong to the script, before it npm keeps flags", () => {
  assert.equal(translateCommand("npm run dev -- --port 3000", "pnpm"), "pnpm dev --port 3000")
  assert.equal(translateCommand("npm run dev -- --port 3000", "bun"), "bun run dev --port 3000")
  assert.equal(translateCommand("npm test -- --watch", "yarn"), "yarn test --watch")
  assert.equal(translateCommand("npm run storybook -- -p 6006", "yarn"), "yarn run storybook -p 6006")
  // Measured on npm 11: `npm run args --foo x` hands the script only `x`; npm took --foo. Writing it
  // without the flag for the other managers would make the tabs run different things.
  assert.equal(translateCommand("npm run dev --port 3000", "pnpm"), null)
  // A positional argument before `--` does reach the script.
  assert.equal(translateCommand("npm run migrate up", "bun"), "bun run migrate up")
})

test("create and init forward the starter's arguments without npm's separator", () => {
  assert.deepEqual(all("npm create vite@latest my-app -- --template react-ts"), {
    npm: "npm create vite@latest my-app -- --template react-ts",
    pnpm: "pnpm create vite@latest my-app --template react-ts",
    yarn: "yarn create vite@latest my-app --template react-ts",
    bun: "bun create vite@latest my-app --template react-ts",
  })
  assert.equal(translateCommand("npm init next-app@latest", "pnpm"), "pnpm create next-app@latest")
  assert.equal(translateCommand("npm innit astro", "yarn"), "yarn create astro")
  // Without a starter it is `npm init` making a package.json, which this does not translate.
  assert.equal(translateCommand("npm init -y", "pnpm"), null)
  assert.equal(translateCommand("npm init", "bun"), null)
  assert.equal(translateCommand("npm create vite@latest app --template vue", "pnpm"), null)
})

test("only the npm parts of a line change; chains, assignments and quotes survive", () => {
  assert.equal(
    translateCommand("cd my-app && npm install && npm run dev", "pnpm"),
    "cd my-app && pnpm install && pnpm dev"
  )
  assert.equal(translateCommand("npm install; npm run dev", "bun"), "bun install; bun run dev")
  assert.equal(translateCommand("cd app&&npm i", "pnpm"), "cd app && pnpm install")
  assert.equal(translateCommand("npm run build && ls", "pnpm"), "pnpm build && ls")
  assert.equal(translateCommand("npm run build;", "pnpm"), "pnpm build;")
  // A backslash keeps the next character in the word: an escaped space or semicolon is not a break.
  assert.equal(translateCommand("npm run greet -- hello\\ world a\\;b", "bun"), "bun run greet hello\\ world a\\;b")
  assert.equal(translateCommand("npm install zod \\", "pnpm"), "pnpm add zod \\")
  assert.equal(translateCommand("npm ci || npm install", "yarn"), "yarn install --immutable || yarn install")
  assert.equal(
    translateCommand("NODE_ENV=production DEBUG=1 npm run build", "pnpm"),
    "NODE_ENV=production DEBUG=1 pnpm build"
  )
  assert.equal(
    translateCommand(`npm run lint -- --ext ".ts, .tsx" --rule 'a ;b'`, "pnpm"),
    `pnpm lint --ext ".ts, .tsx" --rule 'a ;b'`
  )
  assert.equal(translateCommand(`npm run say -- "a \\" ;b"`, "bun"), `bun run say "a \\" ;b"`)
  // A line with no npm in it is returned exactly as written, spacing and all.
  assert.equal(translateCommand("git clone  https://x.test/repo.git", "pnpm"), "git clone  https://x.test/repo.git")
  // An open quote cannot be split safely: refuse when it could hide npm, keep it when it cannot.
  assert.equal(translateCommand(`npm run say -- "unterminated`, "pnpm"), null)
  assert.equal(translateCommand(`echo "unterminated`, "pnpm"), `echo "unterminated`)
})

test("several lines translate line by line, keeping comments, blanks and indentation", () => {
  const command = ["# install", "npm i -D vitest", "", "  npm run test -- --run", "cd .."].join("\n")
  assert.equal(
    translateCommand(command, "bun"),
    ["# install", "bun add -d vitest", "", "  bun run test --run", "cd .."].join("\n")
  )
  // A comment is prose: npm inside it is left alone, even after an operator or an apostrophe.
  for (const comment of ["# then: cd app && npm i -g vercel", "# don't use npm ci here", "  # npm run dev"]) {
    assert.equal(translateCommand(comment, "yarn"), comment)
  }
  // One untranslatable line refuses the whole block: half a translation is a wrong instruction.
  assert.equal(translateCommand("npm install\nnpm i -g vercel", "yarn"), null)
})

test("a name npm does not know is refused, including names that live on Object.prototype", () => {
  for (const name of ["publish", "update", "outdated", "constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(translateCommand(`npm ${name} x`, "pnpm"), null, name)
  }
  assert.equal(translateCommand("npm --global install x", "pnpm"), null)
  assert.equal(translateCommand("npm i --constructor zod", "pnpm"), null)
})

// --- the component ---------------------------------------------------------------------------------

const tabsOf = (tree) => byRole(walk(tree), "tab")
const tabNames = (tree) => tabsOf(tree).map((tab) => tab.props.children)
const selectedTab = (tree) => tabsOf(tree).find((tab) => tab.props["aria-selected"] === true)
const codeOf = (tree) => walk(tree).find((node) => node.type === CodeBlock).props.code

// Callback refs are not attached by the harness; hand each tab a node that records focus calls.
function attachTabs(tree) {
  const focused = []
  for (const tab of tabsOf(tree)) tab.props.ref({ focus: () => focused.push(tab.props.children) })
  return focused
}

const press = (tree, key, direction = "ltr") => {
  let prevented = false
  globalThis.getComputedStyle = () => ({ direction })
  byRole(walk(tree), "tablist")[0].props.onKeyDown({
    key,
    currentTarget: {},
    preventDefault: () => {
      prevented = true
    },
  })
  return prevented
}

test("with nothing saved it offers all four and shows the first, wired as one tab set", () => {
  reset()
  const view = render(InstallCommand, { command: "npm install zod" })
  const nodes = walk(view.tree)
  assert.deepEqual(tabNames(view.tree), ["npm", "pnpm", "yarn", "bun"])
  const list = byRole(nodes, "tablist")[0]
  assert.equal(list.props["aria-label"], "Package manager")
  const panel = byRole(nodes, "tabpanel")[0]
  for (const tab of tabsOf(view.tree)) {
    assert.equal(tab.props.type, "button")
    assert.equal(tab.props["aria-controls"], panel.props.id)
    assert.equal(tab.props.tabIndex, tab.props.children === "npm" ? 0 : -1, "one tab stop: the selected tab")
  }
  assert.equal(panel.props["aria-labelledby"], selectedTab(view.tree).props.id)
  assert.equal(selectedTab(view.tree).props.children, "npm")
  assert.equal(codeOf(view.tree), "npm install zod")
  view.unmount()
})

test("a saved choice is applied, and a value it did not write is ignored", () => {
  reset()
  store.set("package-manager", "pnpm")
  let view = render(InstallCommand, { command: "npm i -D typescript" })
  assert.equal(selectedTab(view.tree).props.children, "pnpm")
  assert.equal(codeOf(view.tree), "pnpm add -D typescript")
  view.unmount()

  for (const junk of ["PNPM", "system", "constructor", "deno"]) {
    store.set("package-manager", junk)
    view = render(InstallCommand, { command: "npm i zod", defaultManager: "bun" })
    assert.equal(selectedTab(view.tree).props.children, "bun", junk)
    view.unmount()
  }
})

test("picking a tab saves it, tells the other blocks, and reports a change only when it is one", () => {
  reset()
  const changes = []
  const view = render(InstallCommand, { command: "npm run dev", onManagerChange: (pm) => changes.push(pm) })
  tabsOf(view.tree).find((tab) => tab.props.children === "bun").props.onClick()
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "bun")
  assert.equal(codeOf(view.tree), "bun run dev")
  assert.equal(store.get("package-manager"), "bun")
  assert.deepEqual(dispatched, [{ key: "package-manager", manager: "bun" }])
  assert.deepEqual(changes, ["bun"])

  selectedTab(view.tree).props.onClick()
  view.rerender()
  assert.deepEqual(changes, ["bun"], "pressing the selected tab again is not a change")
  view.unmount()
})

test("blocks follow each other on the page, and other tabs through the storage event", () => {
  reset()
  const view = render(InstallCommand, { command: "npm i zod" })
  window.dispatchEvent(new CustomEvent("install-command:change", { detail: { key: "package-manager", manager: "yarn" } }))
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "yarn")

  // A group with another key is somebody else's choice.
  window.dispatchEvent(new CustomEvent("install-command:change", { detail: { key: "other", manager: "bun" } }))
  window.dispatchEvent(new CustomEvent("install-command:change", { detail: { key: "package-manager", manager: "deno" } }))
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "yarn")

  store.set("package-manager", "pnpm")
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "package-manager" }))
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "pnpm")

  store.set("theme", "dark")
  store.set("package-manager", "bun")
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "theme" }))
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "pnpm", "a change to another key is not re-read")

  // localStorage.clear() in another tab arrives with a null key.
  store.clear()
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }))
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "npm")
  view.unmount()
})

test("a custom storageKey is its own group", () => {
  reset()
  store.set("package-manager", "bun")
  store.set("docs-pm", "yarn")
  const view = render(InstallCommand, { command: "npm i zod", storageKey: "docs-pm" })
  assert.equal(selectedTab(view.tree).props.children, "yarn")
  tabsOf(view.tree).find((tab) => tab.props.children === "pnpm").props.onClick()
  assert.equal(store.get("docs-pm"), "pnpm")
  assert.equal(store.get("package-manager"), "bun")
  assert.deepEqual(dispatched, [{ key: "docs-pm", manager: "pnpm" }])
  view.unmount()
})

test("blocked storage neither crashes the page nor stops the blocks on it agreeing", () => {
  reset()
  storageThrows = true
  const view = render(InstallCommand, { command: "npm i zod" })
  assert.equal(selectedTab(view.tree).props.children, "npm")
  tabsOf(view.tree).find((tab) => tab.props.children === "pnpm").props.onClick()
  view.rerender()
  assert.equal(selectedTab(view.tree).props.children, "pnpm")
  assert.deepEqual(dispatched, [{ key: "package-manager", manager: "pnpm" }])
  view.unmount()
})

test("a manager the command cannot be translated for is left out, and a saved one is not overwritten", () => {
  reset()
  store.set("package-manager", "yarn")
  const view = render(InstallCommand, { command: "npm install -g vercel", defaultManager: "pnpm" })
  assert.deepEqual(tabNames(view.tree), ["npm", "pnpm", "bun"])
  assert.equal(selectedTab(view.tree).props.children, "pnpm")
  assert.equal(codeOf(view.tree), "pnpm add -g vercel")
  assert.equal(store.get("package-manager"), "yarn", "showing a fallback is not choosing it")
  assert.deepEqual(dispatched, [])
  view.unmount()

  // The next block that can show yarn still does.
  const next = render(InstallCommand, { command: "npm install zod" })
  assert.equal(selectedTab(next.tree).props.children, "yarn")
  next.unmount()
})

test("exact text per manager wins, and can bring back a refused manager", () => {
  reset()
  const view = render(InstallCommand, {
    command: "npm install -g vercel",
    commands: { yarn: "yarn global add vercel", pnpm: "pnpm i -g vercel" },
  })
  assert.deepEqual(tabNames(view.tree), ["npm", "pnpm", "yarn", "bun"])
  tabsOf(view.tree).find((tab) => tab.props.children === "yarn").props.onClick()
  view.rerender()
  assert.equal(codeOf(view.tree), "yarn global add vercel")
  tabsOf(view.tree).find((tab) => tab.props.children === "pnpm").props.onClick()
  view.rerender()
  assert.equal(codeOf(view.tree), "pnpm i -g vercel")
  view.unmount()

  // A blank override is no override.
  const blank = render(InstallCommand, { command: "npm i zod", commands: { pnpm: "", bun: "  " } })
  tabsOf(blank.tree).find((tab) => tab.props.children === "bun").props.onClick()
  blank.rerender()
  assert.equal(codeOf(blank.tree), "bun add zod")
  blank.unmount()

  // With no npm command at all, only what was given is offered.
  const only = render(InstallCommand, { commands: { bun: "bun add zod", pnpm: "pnpm add zod" } })
  assert.deepEqual(tabNames(only.tree), ["pnpm", "bun"])
  only.unmount()
})

test("managers sets which tabs and in what order; with nothing to show it renders nothing", () => {
  reset()
  const view = render(InstallCommand, { command: "npm i zod", managers: ["bun", "npm", "bun"] })
  assert.deepEqual(tabNames(view.tree), ["bun", "npm"])
  assert.equal(selectedTab(view.tree).props.children, "bun")
  view.unmount()
  assert.equal(render(InstallCommand, {}).tree, null)
  assert.equal(render(InstallCommand, { command: "npm i -g x", managers: ["yarn"] }).tree, null)
})

test("arrow keys move and select, wrap at the ends, follow the reading direction, and move focus", () => {
  reset()
  const view = render(InstallCommand, { command: "npm i zod" })
  const focused = attachTabs(view.tree)
  const at = () => selectedTab(view.tree).props.children

  assert.equal(press(view.tree, "ArrowRight"), true)
  view.rerender()
  assert.equal(at(), "pnpm")
  press(view.tree, "End")
  view.rerender()
  assert.equal(at(), "bun")
  press(view.tree, "ArrowRight")
  view.rerender()
  assert.equal(at(), "npm", "wraps past the last tab")
  press(view.tree, "ArrowLeft")
  view.rerender()
  assert.equal(at(), "bun", "wraps before the first tab")
  press(view.tree, "Home")
  view.rerender()
  assert.equal(at(), "npm")
  // Right-to-left: the next tab is to the left.
  press(view.tree, "ArrowLeft", "rtl")
  view.rerender()
  assert.equal(at(), "pnpm")
  press(view.tree, "ArrowRight", "rtl")
  view.rerender()
  assert.equal(at(), "npm")
  assert.deepEqual(focused, ["pnpm", "bun", "npm", "bun", "npm", "pnpm", "npm"])

  assert.equal(press(view.tree, "Enter"), false, "keys it does not handle are left to the page")
  assert.equal(press(view.tree, "ArrowDown"), false)
  view.unmount()
})

test("nothing is read from storage before mount, so the server HTML and the hydrated tree agree", () => {
  reset()
  store.set("package-manager", "bun")
  // The first render is the one the server also makes; the subscription is made in the effect after
  // it. A read that happens before anything has subscribed is a read during that first render.
  const readsBeforeMount = []
  const getItem = localStorage.getItem
  localStorage.getItem = (key) => {
    readsBeforeMount.push(listenerCount["install-command:change"] === subscribedBefore)
    return getItem(key)
  }
  const subscribedBefore = listenerCount["install-command:change"]
  const view = render(InstallCommand, { command: "npm i zod" })
  localStorage.getItem = getItem
  assert.equal(selectedTab(view.tree).props.children, "bun", "it is applied once mounted")
  assert.ok(readsBeforeMount.length > 0)
  assert.deepEqual(readsBeforeMount.filter(Boolean), [], "no read before the component mounted")
  view.unmount()
})

test("clicking does not steal focus; unmounting removes every listener it added", () => {
  reset()
  const before = { ...listenerCount }
  const view = render(InstallCommand, { command: "npm i zod" })
  const focused = attachTabs(view.tree)
  tabsOf(view.tree)[2].props.onClick()
  assert.deepEqual(focused, [])
  view.unmount()
  assert.deepEqual(listenerCount, before)
})
