// Run in the snichols1 folder with:  node --test
// Uses only Node. The admin page's own script runs on a small imitation of the page and of Firebase.
import test from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'

const file = (name) => new URL('../' + name, import.meta.url)
const read = (name) => fs.readFileSync(file(name), 'utf8')
// A browser reads every line ending as \n, also when it checks a hash
const asBrowser = (html) => html.replace(/\r\n?/g, '\n')
const later = () => new Promise((done) => setTimeout(done, 5))

async function openAdmin({ signedIn = null, links }) {
    const script = /<script type="module">([\s\S]*?)<\/script>/.exec(read('public/admin.html'))[1]
    const elements = {}, timers = new Map()
    const page = { user: signedIn, timers, shown: (id) => !['', 'none'].includes(elements[id].style.display) }
    const newElement = () => ({ style: { display: '' }, children: [], appendChild(child) { this.children.push(child) } })
    page.switchTo = async (user) => { page.user = user; page.onUser(user); await later() }
    const firebase = {
        initializeApp: () => ({}), getAuth: () => page, getFirestore: () => ({}),
        collection: () => ({}), orderBy: () => ({}), query: () => ({}),
        getDocs: async () => {
            const found = links[page.user.email]
            if (!found) throw Object.assign(new Error('no access'), { code: 'permission-denied' })
            return { empty: !found.length, forEach: (fn) => found.forEach((link) => fn({ data: () => link })) }
        },
        GoogleAuthProvider: class { }, signInWithPopup: async () => { },
        onAuthStateChanged: (auth, fn) => { page.onUser = fn; fn(page.user) },
        signOut: () => page.switchTo(null),
    }
    vm.runInNewContext(script.replace(/^\s*import .*$/gm, ''), {
        ...firebase,
        console: { error() { } },
        document: { getElementById: (id) => elements[id] ??= newElement(), createElement: newElement },
        setTimeout: (fn) => { timers.set(timers.size + 1, fn); return timers.size },
        clearTimeout: (id) => timers.delete(id),
    })
    await later()
    page.timePasses = async () => { for (const [id, fn] of [...timers]) if (timers.delete(id)) fn(); await later() }
    page.links = () => elements['dashboard-view'].children.length
    return page
}

const stranger = { email: 'stranger@example.test' }, owner = { email: 'owner@example.test' }
const links = { [owner.email]: [{ name: 'A', url: 'https://a.example.test/' }] }

test('admin: "Access Denied" is shown, then makes room for the sign-in card', async () => {
    const page = await openAdmin({ signedIn: stranger, links })
    assert.ok(page.shown('status-msg'))
    assert.ok(!page.shown('login-view'))
    await page.timePasses()
    assert.strictEqual(page.user, null)
    assert.ok(page.shown('login-view'))
    assert.ok(!page.shown('status-msg'))
})

test('admin: signing in again right after "Access Denied" is not undone', async () => {
    const page = await openAdmin({ signedIn: stranger, links })
    await page.switchTo(owner)
    await page.timePasses()
    assert.strictEqual(page.user, owner)
    assert.ok(page.shown('dashboard-view'))
    assert.strictEqual(page.links(), 1)
})

test('admin: "No links available" does not stay over the sign-in card', async () => {
    const page = await openAdmin({ signedIn: owner, links: { [owner.email]: [] } })
    assert.ok(page.shown('status-msg'))
    await page.switchTo(null)
    assert.ok(!page.shown('status-msg'))
})

test('admin: every CSS variable that is used is also defined', () => {
    const html = read('public/admin.html')
    for (const [, name] of html.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(html.includes(name + ':'), name)
})

// npm run build makes dist, which is not in the repository
const built = { skip: !fs.existsSync(file('dist')) && 'there is no dist folder yet: run npm run build first' }
const waitsForAnalytics = /import\s*(\{[^}]*\}\s*from\s*)?["']https:/

test('home page: does not wait for the analytics files, which a browser or network may block', () => {
    assert.doesNotMatch(read('index.html'), waitsForAnalytics)
})

test('dist: the home page does not wait for the analytics files either', built, () => {
    const [, script] = /src="\/(assets\/[^"]+\.js)"/.exec(read('dist/index.html'))
    assert.doesNotMatch(read('dist/' + script), waitsForAnalytics)
})

test('dist: has every file that the home page asks for, and the current admin page', built, () => {
    for (const [, name] of read('dist/index.html').matchAll(/(?:src|href)="\/([^"]+)"/g)) assert.ok(fs.existsSync(file('dist/' + name)), name)
    assert.strictEqual(asBrowser(read('dist/admin.html')), asBrowser(read('public/admin.html')))
})

// The browser refuses an inline script whose hash is not in the Content-Security-Policy in firebase.json.
// After a change to such a script, put the hash that this test prints there in place of the old one.
const policy = JSON.parse(read('firebase.json')).hosting.headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value

function checkInlineScripts(name) {
    for (const [, attributes, script] of asBrowser(read(name)).matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (/\bsrc=/.test(attributes)) continue
        const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`
        assert.ok(policy.includes(hash), `${name}: ${hash} is not in the policy`)
    }
}

test('policy: allows every inline script of the admin and 404 pages', () => {
    for (const name of ['public/admin.html', 'public/404.html']) checkInlineScripts(name)
})

test('policy: allows every inline script of the home page as it is built', built, () => checkInlineScripts('dist/index.html'))
