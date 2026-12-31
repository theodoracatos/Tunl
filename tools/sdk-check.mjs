#!/usr/bin/env node
// SDK check for /release: compares every pinned library (Gradle, Swift packages, npm) with
// its newest stable release. Read-only, changes no file. The versions are read from the build files,
// so a new dependency is picked up by itself; a line this script cannot parse is reported,
// never skipped silently.
//
// Why a script and not Renovate: there is no CI, and npm test covers no native SDK, so an
// update PR would prove nothing. Updates only matter when a store release is prepared.
//
// Usage: node tools/sdk-check.mjs
// Exit:  0 = everything could be checked (updates may still be listed), 1 = something could not.
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');
const TIMEOUT_MS = 20000;
const MAVEN = ['https://dl.google.com/dl/android/maven2', 'https://repo1.maven.org/maven2'];

// What to test after an update, printed beside it. Matched against the library's name.
const TEST_HINTS = [
    [/play-services-ads|google-mobile-ads/, 'ADS: play interstitial + rewarded on both apps'],
    [/user-messaging-platform/, 'ADS: consent form on a fresh install'],
    [/billing/, 'IAP: buy + restore'],
    [/play-services-games/, 'Play Games: sign-in, leaderboard, achievements'],
    [/firebase|google-services/, 'Analytics: events arrive after consent'],
    [/webkit/, 'the game loads in the WebView'],
    [/^gradle|^kotlin-gradle-plugin$/, 'only as far as Kotlin supports (Tunl.Android/build.gradle)'],
];

const problems = [];
const isStable = v => /^v?\d+(\.\d+)+$/.test(v);
const parts = v => v.replace(/^v/, '').split('.').map(Number);
function compare(a, b) {
    const x = parts(a), y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d;
    }
    return 0;
}
const newest = list => list.filter(isStable).sort(compare).pop();

async function get(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res.text();
}

async function latestMaven(group, artifact) {
    let lastErr;
    for (const base of MAVEN) {
        try {
            const xml = await get(`${base}/${group.replace(/\./g, '/')}/${artifact}/maven-metadata.xml`);
            return newest([...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1]));
        } catch (e) { lastErr = e; }
    }
    throw lastErr;
}

async function latestGitTag(url) {
    const { stdout } = await run('git', ['ls-remote', '--tags', '--refs', url],
        { timeout: TIMEOUT_MS, maxBuffer: 1 << 26, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return newest(stdout.split('\n').map(l => l.split('refs/tags/')[1] || ''));
}

function gradleDeps() {
    const deps = [];
    for (const file of ['Tunl.Android/build.gradle', 'Tunl.Android/app/build.gradle']) {
        const src = read(file);
        const vars = Object.fromEntries([...src.matchAll(/ext\.(\w+)\s*=\s*['"]([^'"]+)['"]/g)].map(m => [m[1], m[2]]));
        src.split('\n').forEach((line, i) => {
            if (!/^\s*(classpath|\w*[iI]mplementation|api|kapt|ksp)\b/.test(line)) return;
            const coord = (line.match(/['"]([^'"]+)['"]/) || [])[1] || '';
            const [group, artifact, raw] = coord.split(':');
            // firebase-analytics carries no version on purpose: the BoM pins it.
            if (artifact && !raw && group === 'com.google.firebase') return;
            const current = (raw || '').replace(/\$\{?(\w+)\}?/g, (m, v) => vars[v] || m);
            if (!artifact || !isStable(current)) { problems.push(`${file}:${i + 1} not understood: ${line.trim()}`); return; }
            deps.push({ where: 'Android', name: artifact, current, latest: () => latestMaven(group, artifact) });
        });
    }
    const wrapper = read('Tunl.Android/gradle/wrapper/gradle-wrapper.properties').match(/gradle-([\d.]+)-(?:bin|all)\.zip/);
    if (wrapper) {
        deps.push({ where: 'Android', name: 'gradle (wrapper)', current: wrapper[1],
            latest: async () => JSON.parse(await get('https://services.gradle.org/versions/current')).version });
    } else problems.push('gradle-wrapper.properties: no Gradle version found');
    return deps;
}

function swiftDeps() {
    const proj = read('Tunl/Tunl.xcodeproj/project.pbxproj');
    const direct = [...proj.matchAll(/repositoryURL = "([^"]+)"/g)].map(m => m[1]);
    const pins = JSON.parse(read('Tunl/Tunl.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved')).pins;
    for (const url of direct) {
        if (!pins.some(p => p.location === url)) problems.push(`Package.resolved has no pin for ${url}`);
    }
    // The consent SDK comes in through the ads package, but it is ours to test. The other pins follow their parents.
    return pins.filter(p => direct.includes(p.location) || p.identity.endsWith('user-messaging-platform')).flatMap(p => {
        if (!p.state.version) { problems.push(`Package.resolved: ${p.identity} is not pinned to a version`); return []; }
        return [{ where: 'iOS', name: p.identity.replace('swift-package-manager-', ''), current: p.state.version,
            latest: () => latestGitTag(p.location) }];
    });
}

function npmDeps() {
    const pkg = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).map(name => ({
        where: 'npm', name, current: lock.packages[`node_modules/${name}`].version,
        latest: async () => JSON.parse(await get(`https://registry.npmjs.org/${name}/latest`)).version,
    }));
}

async function npmAudit() {
    let out;
    try { out = (await run('npm', ['audit', '--json'], { cwd: ROOT, timeout: TIMEOUT_MS })).stdout; }
    catch (e) { out = e.stdout; } // npm audit exits 1 when it finds something
    try {
        const v = JSON.parse(out).metadata.vulnerabilities;
        return v.total ? `${v.total} known vulnerabilities - run: npm audit` : 'no known vulnerabilities';
    } catch { problems.push('npm audit gave no result'); return 'not checked'; }
}

const deps = [...gradleDeps(), ...swiftDeps(), ...npmDeps()];
const [audit] = await Promise.all([npmAudit(), ...deps.map(async d => {
    try {
        d.newest = await d.latest();
        if (!d.newest) throw new Error('no stable version found');
    } catch (e) { d.newest = null; problems.push(`${d.where} ${d.name}: ${String(e.message).split('\n')[0]}`); }
})]);

const outdated = deps.filter(d => d.newest && compare(d.newest, d.current) > 0);
const isMajor = d => parts(d.newest)[0] !== parts(d.current)[0];
const hint = d => (TEST_HINTS.find(([re]) => re.test(d.name)) || [])[1] || '';
function table(title, list) {
    if (!list.length) return;
    console.log(`\n${title}`);
    for (const d of list) {
        console.log(`  ${d.where.padEnd(8)}${d.name.padEnd(28)}${`${d.current} -> ${d.newest}`.padEnd(24)}${hint(d)}`.trimEnd());
    }
}
console.log(`SDK check: ${deps.length} libraries, ${outdated.length} with a newer stable version`);
table('Minor / patch:', outdated.filter(d => !isMajor(d)));
table('Major (read the release notes first):', outdated.filter(isMajor));
console.log(`\nnpm audit: ${audit}`);
if (problems.length) {
    console.log('\nCOULD NOT CHECK:');
    for (const p of problems) console.log(`  ${p}`);
    process.exitCode = 1;
}
