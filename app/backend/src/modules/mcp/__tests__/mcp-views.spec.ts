import { authorView, ideaView, type Json } from '../mcp-views';
import type { IdeaView } from '../../idea/idea.service';

describe('authorView', () => {
  it('marks text the user did not write', () => {
    expect(authorView({ id: 2, username: 'bob' }, 1)).toEqual({ writtenBy: 'bob', notByUser: true });
    expect(authorView({ id: 1, username: 'me' }, 1)).toEqual({ writtenBy: 'me' });
    expect(authorView(null, 1)).toEqual({});
  });
});

describe('ideaView', () => {
  const idea = (isMine: boolean): Json<IdeaView> => ({
    id: 3,
    text: 'Do this',
    createdAt: '2026-12-01T10:00:00.000Z',
    isMine,
    owner: { id: 2, username: 'bob', name: null },
    project: null,
    sharedTeamIds: [],
    done: false,
    inbox: false,
  });

  it('names the author of an idea shared by someone else', () => {
    expect(ideaView(idea(false), 'UTC')).toMatchObject({ writtenBy: 'bob', notByUser: true });
    expect(ideaView(idea(true), 'UTC')).not.toHaveProperty('notByUser');
  });
});
