import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { UserSummary } from '../board/types';

import { ActorBadge } from './ActorBadge';

afterEach(() => cleanup());

const agent: UserSummary = {
  id: 'agent-1',
  name: '张三的助手',
  email: 'assistant@agents.involute.local',
  handle: 'zhang-assistant',
  actorKind: 'AGENT',
  runtime: 'codex',
  presence: 'idle',
  presenceDetail: 'active recently',
  owner: { id: 'user-1', name: '张三', handle: 'zhangsan' },
};

describe('ActorBadge', () => {
  it('shows whose agent an agent is, where the agent writes', () => {
    render(<ActorBadge actor={agent} />);
    expect(screen.getByText('张三的助手')).toBeInTheDocument();
    expect(screen.getByText('@zhang-assistant')).toBeInTheDocument();
    expect(screen.getByText('owner 张三')).toBeInTheDocument();
  });

  it('falls back to the owner handle when the owner has no name', () => {
    render(<ActorBadge actor={{ ...agent, owner: { id: 'user-1', name: null, handle: 'zhangsan' } }} />);
    expect(screen.getByText('owner zhangsan')).toBeInTheDocument();
  });

  it('shows no owner tag when the agent has no owner', () => {
    render(<ActorBadge actor={{ ...agent, owner: null }} />);
    expect(screen.queryByText(/^owner /)).not.toBeInTheDocument();
  });

  it('does not show an owner tag for a person', () => {
    render(
      <ActorBadge
        actor={{ id: 'user-2', name: '李四', email: 'lisi@example.com', actorKind: 'HUMAN', owner: { id: 'user-1', name: '张三', handle: null } }}
      />,
    );
    expect(screen.getByText('李四')).toBeInTheDocument();
    expect(screen.queryByText(/^owner /)).not.toBeInTheDocument();
  });
});
