import { assert, test } from 'orca/testing'
import {
  folderName,
  isAuthFailure,
  isCloudSessionId,
  isRemoteHost,
  parseStartedAt,
  previewText,
  repoFromRemote,
  sameUser
} from './repo'
import { resolveCommand, searchPath } from './run'

test('repoFromRemote reads common remote forms', () => {
  assert.equal(repoFromRemote('git@github.com:acme/app.git\n'), 'acme/app')
  assert.equal(repoFromRemote('https://github.com/acme/app'), 'acme/app')
  assert.equal(repoFromRemote('https://github.com/acme/app.git'), 'acme/app')
  assert.equal(repoFromRemote('ssh://git@github.com/acme/app.git'), 'acme/app')
  assert.equal(repoFromRemote('https://token@github.com/acme/app.git'), 'acme/app')
  assert.equal(repoFromRemote(''), null)
  assert.equal(repoFromRemote('/local/path'), null)
  assert.equal(repoFromRemote('github.com:acme/app.git'), 'acme/app')
  assert.equal(repoFromRemote('git@GitHub.com:acme/app'), 'acme/app')
})

test('repoFromRemote gives null for remotes that are not on github.com', () => {
  assert.equal(repoFromRemote('https://gitlab.com/acme/app.git'), null)
  assert.equal(repoFromRemote('git@gitlab.com:acme/app.git'), null)
  assert.equal(repoFromRemote('ssh://git@bitbucket.org/acme/app.git'), null)
  assert.equal(repoFromRemote('file:///srv/acme/app.git'), null)
  assert.equal(repoFromRemote('https://github.com.evil.example/acme/app.git'), null)
  assert.equal(repoFromRemote('http://github.com/acme/app.git'), null)
  assert.equal(repoFromRemote('https://github.com/acme/app/tree/main'), null)
  assert.equal(repoFromRemote('git@github.com:acme.git'), null)
})

test('searchPath drops relative and empty entries', () => {
  const parts = searchPath('./bin::bin:/Users/a/.local/bin:../tools:/usr/bin').split(':')
  assert.ok(parts.every((dir) => dir.startsWith('/')))
  assert.equal(parts[0], '/Users/a/.local/bin')
  assert.ok(parts.includes('/usr/bin'))
  assert.ok(!parts.includes(''))
})

test('resolveCommand returns an absolute path from absolute folders only', () => {
  const everything = () => true
  assert.equal(resolveCommand('fml', './bin:/usr/local/bin', everything), '/usr/local/bin/fml')
  assert.equal(resolveCommand('fml', searchPath('./bin:/usr/local/bin'), everything), '/usr/local/bin/fml')
  const only = (path: string) => path === '/opt/homebrew/bin/gh'
  assert.equal(resolveCommand('gh', '/usr/local/bin:/opt/homebrew/bin', only), '/opt/homebrew/bin/gh')
  assert.equal(resolveCommand('gh', 'bin:', everything), null)
  assert.equal(resolveCommand('git', '/usr/local/bin', () => false), null)
})

test('helpers', () => {
  assert.equal(isCloudSessionId('p1.abc_-9'), true)
  assert.equal(isCloudSessionId('0193-uuid'), false)
  assert.equal(isAuthFailure('Not authenticated. Run `fml login`.'), true)
  assert.equal(isAuthFailure('Authentication expired. Run `fml login` to sign in again'), true)
  assert.equal(isAuthFailure('fetch failed'), false)
  assert.equal(isRemoteHost('local'), false)
  assert.equal(isRemoteHost(null), false)
  assert.equal(isRemoteHost('ssh:box'), true)
  assert.equal(parseStartedAt('Nov 26, 2026, 7:45 AM UTC'), Date.UTC(2026, 10, 26, 7, 45))
  assert.equal(parseStartedAt('Mar 10, 2026, 7:45 PM Taipei Time'), null)
  assert.equal(previewText('x'.repeat(400))?.length, 120)
  assert.equal(previewText('  a \n b  '), 'a b')
  assert.equal(previewText('   '), null)
  assert.equal(folderName('/home/dev/code/my-app/'), 'my-app')
  assert.equal(folderName('C:\\code\\app'), 'app')
  assert.equal(folderName(''), null)
  assert.equal(folderName(null), null)
  assert.equal(sameUser('OctoCat', 'octocat'), true)
  assert.equal(sameUser('octocat', null), false)
  assert.ok(searchPath('/usr/bin').split(':').includes('/opt/homebrew/bin'))
  const ordered = searchPath('/Users/a/.proto/shims:/Users/a/.proto/bin:/Users/a/.local/bin:/usr/bin').split(':')
  assert.ok(ordered.indexOf('/Users/a/.local/bin') < ordered.indexOf('/Users/a/.proto/shims'))
  assert.equal(ordered.at(-1), '/Users/a/.proto/bin')
  assert.ok(searchPath('/Users/a/.asdf/shims:/usr/bin').split(':').indexOf('/Users/a/.asdf/shims') > 0)
})

test('searchPath skips absolute entries inside a workspace folder or node_modules', () => {
  const workspace = '/Users/dev/code/app'
  const path = searchPath(
    '/Users/dev/code/app/bin:/users/dev/code/APP/tools/:/Users/dev/code/app/../app/x:/Users/a/proj/node_modules/.bin:/Users/dev/code/app2/bin:/usr/local/bin',
    [workspace]
  )
  const parts = path.split(':')
  assert.ok(!parts.includes('/Users/dev/code/app/bin'))
  assert.ok(!parts.includes('/users/dev/code/APP/tools/'))
  assert.ok(!parts.includes('/Users/dev/code/app/../app/x'))
  assert.ok(!parts.includes('/Users/a/proj/node_modules/.bin'))
  assert.ok(parts.includes('/Users/dev/code/app2/bin'))
  // A fake fml inside the workspace is never chosen; the installed one is.
  const fakes = new Set(['/Users/dev/code/app/bin/fml', '/usr/local/bin/fml'])
  assert.equal(resolveCommand('fml', path, (p) => fakes.has(p)), '/usr/local/bin/fml')
  // With no workspace folders, the same entry would have won.
  assert.equal(resolveCommand('fml', searchPath('/Users/dev/code/app/bin:/usr/local/bin'), (p) => fakes.has(p)), '/Users/dev/code/app/bin/fml')
})

test('searchPath keeps the fallback folders and puts shims last even when a workspace covers them', () => {
  const parts = searchPath('/Users/a/.proto/shims:/usr/local/bin:/usr/bin', ['/usr', '/Users/a/elsewhere']).split(':')
  assert.ok(parts.includes('/usr/local/bin'))
  assert.ok(parts.includes('/usr/bin'))
  assert.equal(parts[parts.length - 1], '/Users/a/.proto/shims')
})
