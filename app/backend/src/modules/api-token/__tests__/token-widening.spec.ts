import { APPROVAL_KINDS } from '../../../common/agent-approval';
import type { TokenGrant } from '../../../common/token-limit';
import type { TokenScope } from '../../../common/token-scope';
import { widensAccess, type TokenPowers } from '../token-widening';

const g = (scope: TokenScope, comment = false): TokenGrant => ({ scope, comment });
const make = (over: Partial<TokenPowers> = {}): TokenPowers => ({
  limited: false,
  scope: 'write',
  projects: new Map(),
  personal: null,
  ideas: null,
  changeLimit: 100,
  approvalKinds: APPROVAL_KINDS,
  ...over,
});
const limited = (projects: [number, TokenGrant][], over: Partial<TokenPowers> = {}) =>
  make({ limited: true, scope: 'read', projects: new Map(projects), ...over });

describe('widensAccess', () => {
  it.each<[string, TokenPowers, TokenPowers]>([
    ['nothing changes', make(), make()],
    ['a lower scope', make(), make({ scope: 'add' })],
    ['a lower change limit', make(), make({ changeLimit: 5 })],
    ['a limit where there was none', make({ changeLimit: 0 }), make({ changeLimit: 500 })],
    ['asking about more', make({ approvalKinds: ['delete'] }), make({ approvalKinds: ['delete', 'move'] })],
    [
      'everything, down to chosen projects within the same scope',
      make(),
      limited([[1, g('write', true)]], { ideas: 'read' }),
    ],
    [
      'a project taken away',
      limited([
        [1, g('write')],
        [2, g('write')],
      ]),
      limited([[1, g('write')]]),
    ],
    ['a project line lowered', limited([[1, g('delete', true)]]), limited([[1, g('delete')]])],
    [
      'ideas and personal tasks taken away',
      limited([[1, g('add')]], { ideas: 'read', personal: g('add') }),
      limited([[1, g('add')]]),
    ],
  ])('no: %s', (_name, before, after) => expect(widensAccess(before, after)).toBe(false));

  it.each<[string, TokenPowers, TokenPowers]>([
    ['a higher scope', make(), make({ scope: 'delete' })],
    ['a higher change limit', make(), make({ changeLimit: 101 })],
    ['no change limit any more', make(), make({ changeLimit: 0 })],
    ['asking about less', make(), make({ approvalKinds: ['delete'] })],
    ['chosen projects, up to everything', limited([[1, g('delete')]]), make({ scope: 'read' })],
    ['more in one project than it had everywhere', make(), limited([[1, g('delete')]])],
    ['commenting, which "add" cannot', make({ scope: 'add' }), limited([[1, g('add', true)]])],
    [
      'a new project',
      limited([[1, g('delete', true)]]),
      limited([
        [1, g('delete', true)],
        [2, g('read')],
      ]),
    ],
    ['a project line raised', limited([[1, g('read')]]), limited([[1, g('add')]])],
    ['comments', limited([[1, g('read')]]), limited([[1, g('read', true)]])],
    ['ideas', limited([[1, g('read')]]), limited([[1, g('read')]], { ideas: 'read' })],
    ['personal tasks', limited([[1, g('read')]]), limited([[1, g('read')]], { personal: g('read') })],
    // 2 may be a subproject of 1: without its own line it would follow 1
    [
      'a lower line taken away',
      limited([
        [1, g('write')],
        [2, g('read')],
      ]),
      limited([[1, g('write')]]),
    ],
  ])('yes: %s', (_name, before, after) => expect(widensAccess(before, after)).toBe(true));
});
