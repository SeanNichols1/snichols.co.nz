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
    const elements = {}
    const page = { currentUser: signedIn, shown: (id) => !['', 'none'].includes(elements[id].style.display) }
    const newElement = () => ({ style: { display: '' }, textContent: '', children: [], appendChild(child) { this.children.push(child) } })
    page.switchTo = async (user) => { page.currentUser = user; page.onUser(user); await later() }
    const firebase = {
        initializeApp: () => ({}), getAuth: () => page, getFirestore: () => ({}),
        collection: () => ({}), orderBy: () => ({}), query: () => ({}),
        getDocs: async () => {
            const found = await links[page.currentUser.uid]
            if (!found) throw firebaseError('permission-denied')
            return { empty: !found.length, forEach: (fn) => found.forEach((link) => fn({ data: () => link })) }
        },
        GoogleAuthProvider: class { }, signInWithPopup: () => page.googleWindow(),
        onAuthStateChanged: (auth, fn) => { page.onUser = fn; fn(page.currentUser) },
        signOut: () => page.switchTo(null),
    }
    vm.runInNewContext(script.replace(/^\s*import .*$/gm, ''), {
        ...firebase,
        console: { error() { } },
        document: { getElementById: (id) => elements[id] ??= newElement(), createElement: newElement },
    })
    await later()
    page.links = () => elements['dashboard-view'].children.length
    page.message = () => elements['login-msg'].textContent
    // Presses "Sign in with Google". googleWindow does what the person, or the browser, does next.
    page.signIn = async (googleWindow) => { page.googleWindow = googleWindow; elements['btn-login'].onclick(); await later() }
    return page
}

const firebaseError = (code) => Object.assign(new Error(code), { code })
const stranger = { uid: 'stranger', email: 'stranger@example.test' }, owner = { uid: 'owner', email: 'owner@example.test' }
const links = { owner: [{ name: 'A', url: 'https://a.example.test/' }] }
const notAllowed = /doesn't have access/

test('admin: an account without access is signed out, and the sign-in card keeps saying why', async () => {
    const page = await openAdmin({ links })
    assert.strictEqual(page.message(), '')
    await page.signIn(() => page.switchTo(stranger))
    assert.strictEqual(page.currentUser, null)
    assert.ok(page.shown('login-view'))
    assert.ok(!page.shown('status-msg'))
    assert.match(page.message(), notAllowed)
    assert.doesNotMatch(page.message(), /@/)
})

test('admin: the next try clears the message, and an allowed account gets in', async () => {
    const page = await openAdmin({ signedIn: stranger, links })
    assert.match(page.message(), notAllowed)
    await page.signIn(async () => {
        assert.strictEqual(page.message(), '')
        await page.switchTo(owner)
    })
    assert.strictEqual(page.currentUser, owner)
    assert.ok(page.shown('dashboard-view'))
    assert.ok(!page.shown('login-view'))
    assert.strictEqual(page.links(), 1)
})

test('admin: a sign-in that fails says so, and not that the account has no access', async () => {
    const page = await openAdmin({ links })
    for (const [code, expected] of [
        ['auth/popup-blocked', /blocked/],
        ['auth/popup-closed-by-user', /closed/],
        ['auth/network-request-failed', /didn't work \(auth\/network-request-failed\)/],
        [undefined, /didn't work/],
    ]) {
        await page.signIn(async () => { throw firebaseError(code) })
        assert.ok(page.shown('login-view'))
        assert.match(page.message(), expected)
        assert.doesNotMatch(page.message(), notAllowed)
    }
})

test('admin: an account that Firebase itself refuses gets the same message as one without access', async () => {
    const page = await openAdmin({ links })
    for (const code of ['auth/admin-restricted-operation', 'auth/user-disabled']) {
        await page.signIn(async () => { throw firebaseError(code) })
        assert.match(page.message(), notAllowed)
    }
})

test('admin: pressing the button twice shows no failure for the first press', async () => {
    const page = await openAdmin({ links })
    await page.signIn(async () => { throw firebaseError('auth/cancelled-popup-request') })
    assert.strictEqual(page.message(), '')
})

test('admin: links that fail to load are not blamed on the account', async () => {
    const page = await openAdmin({ links: { get owner() { throw firebaseError('unavailable') } } })
    await page.signIn(() => page.switchTo(owner))
    assert.ok(page.shown('login-view'))
    assert.match(page.message(), /links didn't load/)
})

test('admin: a refusal that arrives late does not sign out whoever signed in since', async () => {
    let refuse
    const page = await openAdmin({ links: { ...links, stranger: new Promise((done) => { refuse = done }) } })
    await page.signIn(() => page.switchTo(stranger))
    await page.switchTo(owner)
    refuse()
    await later()
    assert.strictEqual(page.currentUser, owner)
    assert.ok(page.shown('dashboard-view'))
    assert.strictEqual(page.message(), '')
})

test('admin: "No links available" does not stay over the sign-in card', async () => {
    const page = await openAdmin({ signedIn: owner, links: { owner: [] } })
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
