'use strict';
// Table data of BL-PUSHURL / BL-PUSHURL-OK (guard-lease-checks.cjs): push URLs of origin that parseRemoteUrl (_shared/lib/pr-branch-delete.cjs) must refuse or accept.
// The repository of the cases is acme/widgets on github.com. The userinfo of an ssh or scp-like URL is checked, not dropped: git reads brackets, percent-encoding
// and a second '@' in its own way, so every form below that smuggles another host into the authority must stay repo_invalid (guard mutant M10).

/** Refused URLs by name. `goodUrl` builds the entries that need the accepted URL (two push URLs, one of them wrong). */
function badUrls(goodUrl) {
  return {
    OWNER: 'https://github.com/other/widgets.git', REPO: 'https://github.com/acme/other.git', SCP: 'git@github.com:evil/widgets.git',
    HOST: 'https://evil.example/acme/widgets.git', EMPTY: '', GARBAGE: 'not a url', ONESEG: '/widgets.git',
    THREESEG: 'https://github.com/acme/widgets/extra.git', FORKHOST: 'ssh://git@evil.example:22/acme/widgets',
    SCPSLASH: 'git@evil.example:/acme/widgets.git', FILEURL: 'file:///x/acme/widgets', RELATIVE: '../x/acme/widgets',
    LOCALPATH: '/srv/mirror/acme/widgets.git', // a plain local path passes only under A1_BRANCH_DELETE_LOCAL_OK=1 (BL-PUSHURL-LOCAL)
    MULTI_GOOD_FIRST: [goodUrl, 'https://github.com/evil/widgets.git'], MULTI_GOOD_LAST: ['https://github.com/evil/widgets.git', goodUrl],
    MULTI_TWICE: [goodUrl, goodUrl],
    FILEHOST: 'file://github.com/acme/widgets', SCPUSER: 'evil.example:x@github.com:acme/widgets', FOOSCHEME: 'foo://github.com/acme/widgets', HTTP: 'http://github.com/acme/widgets',
    HASH: 'https://evil.example#@github.com/acme/widgets', DOTDOT: 'https://github.com/acme/../widgets', DOTSEG: 'https://github.com/acme/./widgets',
    QUERY: 'https://evil.example?@github.com/acme/widgets', BACKSLASH: 'https://evil.example\\@github.com/acme/widgets',
    BRACKET_SCP: '[evil.example]x@github.com:acme/widgets', BRACKET_SCP2: 'x@[evil.example]@github.com:acme/widgets',
    BRACKET_SSH: 'ssh://[evil.example]x@github.com/acme/widgets', PERCENT_SSH: 'ssh://git%40evil.example%2Fx@github.com/acme/widgets',
    TWO_AT_SCP: 'a@b@github.com:acme/widgets', PORT_SSH: 'ssh://git@github.com:2222/acme/widgets',
    DASH_USER_SSH: 'ssh://-oProxyCommand@github.com/acme/widgets', BRACKET_HTTPS: 'https://[evil.example]@github.com/acme/widgets',
  };
}

/** Accepted URLs [name, url]: all of them name github.com/acme/widgets. */
const OK_URLS = [
  ['https', 'https://github.com/acme/widgets.git'], ['https-nogit', 'https://github.com/acme/widgets'], ['https-upper-host', 'https://GitHub.com/acme/widgets'],
  ['scp', 'git@github.com:acme/widgets.git'], ['scp-nouser', 'github.com:acme/widgets'], ['scp-slash', 'git@github.com:/acme/widgets.git'],
  ['ssh-case', 'ssh://git@github.com/Acme/Widgets'], ['ssh-git', 'ssh://git@github.com/acme/widgets.git'], ['ssh-port22', 'ssh://git@github.com:22/acme/widgets.git'],
  ['userinfo', 'https://u:tok@github.com/acme/widgets.git/'], ['userinfo-percent', 'https://u%40x:tok@github.com:443/acme/widgets'],
];

module.exports = { badUrls, OK_URLS };
