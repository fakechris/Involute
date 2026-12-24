import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { RouteErrorBoundary } from '../lib/lazy-route';
import { AddSubIssueButton } from './AddSubIssueButton';
import { AttachmentChips } from './AttachmentChips';
import { DialogFields } from './DialogFields';
import { ImageViewer } from './ImageViewer';
import { IssueFieldsPanel } from './IssueFieldsPanel';
import { MarkdownRenderer } from './MarkdownRenderer';
import { PullRequestList } from './PullRequestLinks';
import { RichTextEditor } from './RichTextEditor';
import { SafeImage } from './SafeImage';
import { SessionEndedNotice, SessionEndedProvider } from './SessionEndedNotice';
import { StatusIcon } from './StatusIcon';
import { WorkFiles } from './WorkFiles';
import { WorkLinks } from './WorkLinks';
import { WorkStructureEditor } from './WorkStructureEditor';

// INV-3481: the shared components and the small widgets around them read in
// English or 简体中文. Every other test runs in English; these follow a person
// who reads Chinese.

const mocks = vi.hoisted(() => ({ workLinks: null as unknown }));

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((document: { loc?: { source?: { body?: string } } }) => {
    const body = document?.loc?.source?.body ?? '';
    if (body.includes('query GraphProjects')) {
      return {
        data: { projectSummary: { totalCount: 1, projects: [{ repository: 'acme/app', name: 'App', identifier: 'INV-10', totalCount: 3 }] } },
        loading: false,
      };
    }
    if (body.includes('query WorkLinks')) return { data: mocks.workLinks, error: undefined };
    return { data: undefined, loading: false };
  }),
  useMutation: () => [vi.fn()],
  ApolloProvider: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

beforeEach(() => {
  setLocale('zh-CN');
});

describe('the picture viewer in Chinese', () => {
  it('names its buttons and closes the picture', () => {
    render(<ImageViewer src="/uploads/shot.png" alt="截图" onClose={() => {}} />);
    expect(screen.getByRole('button', { name: '关闭图片' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '向左旋转' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '向右旋转' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放大' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '缩小' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument();
  });

  it('names a picture without a description', () => {
    render(<SafeImage src="/uploads/shot.png" alt="" />);
    expect(screen.getByRole('button', { name: '查看图片' })).toBeInTheDocument();
  });
});

describe('the session notice in Chinese', () => {
  it('says the session ended and offers to sign in', () => {
    render(
      <SessionEndedProvider signInUrl="/auth/google/start">
        <SessionEndedNotice />
      </SessionEndedProvider>,
    );
    expect(screen.getByText('会话已结束。登录前请先复制未保存的文字。')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '登录' })).toBeInTheDocument();
  });

  it('says who to ask when there is no way back in', () => {
    render(
      <SessionEndedProvider signInUrl={null}>
        <SessionEndedNotice />
      </SessionEndedProvider>,
    );
    expect(screen.getByText('会话已结束。请先复制未保存的文字，然后联系工作区管理员登录。')).toBeInTheDocument();
  });
});

describe('markdown in Chinese', () => {
  it('names a task item and the toggle that shows more', () => {
    const { unmount } = render(<MarkdownRenderer content={'- [x] done thing\n- [ ] open thing'} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes[0]).toHaveAccessibleName('已完成');
    expect(boxes[1]).toHaveAccessibleName('未完成');
    unmount();

    const long = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n');
    render(<MarkdownRenderer content={long} clamp={6} />);
    fireEvent.click(screen.getByRole('button', { name: '展开更多' }));
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });
});

describe('the field panel in Chinese', () => {
  const definitions = [
    { key: 'reviewer', label: 'Reviewer', type: 'USER_REF' as const, required: true, options: [] },
    { key: 'spec', label: 'Spec', type: 'URL' as const, required: false, options: [] },
  ];

  it('names the fields, the required mark, the empty choice and the link', () => {
    render(<IssueFieldsPanel definitions={definitions} attributes={{ spec: 'https://example.com/spec' }} people={[{ id: 'u1', name: 'Ada' }]} onUpdate={vi.fn()} />);
    expect(screen.getByLabelText('字段')).toBeInTheDocument();
    expect(screen.getByLabelText('必填')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Reviewer')).getByRole('option', { name: '无人' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '打开' })).toHaveAttribute('href', 'https://example.com/spec');
  });
});

describe('the fields in a dialog in Chinese', () => {
  const field = { key: 'customer', label: 'Customer', type: 'TEXT' as const, required: true, options: [], defaultValue: 'internal' };

  it('says which fields block the commitment and which take a default', () => {
    const { unmount } = render(<DialogFields definitions={[field]} values={{}} onChange={vi.fn()} />);
    expect(screen.getByText('留空时使用默认值：Customer。')).toBeInTheDocument();
    unmount();

    render(<DialogFields definitions={[{ ...field, defaultValue: undefined }]} values={{}} onChange={vi.fn()} />);
    expect(screen.getByText('承诺前必填：Customer。')).toBeInTheDocument();
  });
});

describe('pull requests in Chinese', () => {
  it('names the state and says there is none', () => {
    const { unmount } = render(
      <PullRequestList
        repository="fakechris/Involute"
        pullRequests={[
          { repository: 'fakechris/Involute', number: 315, url: 'https://github.com/fakechris/Involute/pull/315', title: 'Change 315', state: 'MERGED', mergeSha: null, updatedAt: '2026-11-07T02:00:00.000Z' },
          { repository: 'fakechris/Involute', number: 316, url: 'https://github.com/fakechris/Involute/pull/316', title: 'Change 316', state: 'OPEN', mergeSha: null, updatedAt: '2026-11-07T02:00:00.000Z' },
        ]}
      />,
    );
    expect(screen.getByText('已合并')).toBeInTheDocument();
    expect(screen.getByText('未合并')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /#315/ })).toHaveAttribute('title', '在 GitHub 上打开：Change 315');
    unmount();

    render(<PullRequestList repository="fakechris/Involute" pullRequests={[]} />);
    expect(screen.getByText('没有拉取请求')).toBeInTheDocument();
  });
});

describe('the status icon in Chinese', () => {
  it('names the state a work item is in', () => {
    render(<StatusIcon stateName="In Progress" stateType="STARTED" />);
    expect(screen.getByRole('img', { name: '状态：进行中' })).toBeInTheDocument();
  });
});

describe('the comment editor in Chinese', () => {
  it('names the toolbar and the field it writes in', () => {
    render(<RichTextEditor value="" onChange={vi.fn()} />);
    expect(screen.getByPlaceholderText('留下评论…')).toBeInTheDocument();
    expect(screen.getByTitle('加粗（**文字**）')).toBeInTheDocument();
    expect(screen.getByTitle('斜体（*文字*）')).toBeInTheDocument();
    expect(screen.getByTitle('代码（`代码`）')).toBeInTheDocument();
    expect(screen.getByTitle('插入链接')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加附件' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '评论' })).toBeInTheDocument();
  });
});

describe('the delivered work in Chinese', () => {
  it('names the section and says what is not there yet', () => {
    mocks.workLinks = {
      workContext: {
        work: { id: 'work-1', repository: 'acme/app', pullRequests: [] },
        runs: [],
        evidence: [],
      },
    };
    render(<WorkLinks workId="work-1" />);
    expect(screen.getByRole('heading', { name: '提交与链接 · 0' })).toBeInTheDocument();
    expect(screen.getByText(/还没有为 acme\/app 记录提交/)).toBeInTheDocument();
  });

  it('says a run recorded no commit', () => {
    mocks.workLinks = {
      workContext: {
        work: { id: 'work-1', repository: 'acme/app', pullRequests: [] },
        runs: [
          { id: 'r1', publicId: 'RUN-14', status: 'COMPLETED', repository: 'acme/app', commitSha: null, pullRequestNumber: null, externalUrl: null, startedAt: '2026-12-23T07:49:13.513Z' },
        ],
        evidence: [],
      },
    };
    render(<WorkLinks workId="work-1" />);
    expect(screen.getByText('没有记录提交')).toBeInTheDocument();
  });
});

describe('the structure of a work item in Chinese', () => {
  const work = {
    id: 'w-1',
    kind: 'ISSUE' as const,
    priority: 0,
    repository: 'acme/app',
    parent: { id: 'm-12', identifier: 'INV-12', title: 'Old', kind: 'MILESTONE' as const },
  };

  it('names every field and shows the place the work sits in', () => {
    render(
      <MemoryRouter>
        <WorkStructureEditor work={work} onUpdate={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('工单优先级')).toBeInTheDocument();
    expect(screen.getByLabelText('工单严重度')).toBeInTheDocument();
    expect(screen.getByLabelText('工单种类')).toBeInTheDocument();
    expect(screen.getByText('优先级')).toBeInTheDocument();
    expect(screen.getByText('严重度')).toBeInTheDocument();
    expect(screen.getByText('种类')).toBeInTheDocument();
    expect(within(screen.getByLabelText('工单优先级')).getByRole('option', { name: '无优先级' })).toBeInTheDocument();
    expect(screen.getByText('位于 INV-12 — Old')).toBeInTheDocument();
  });
});

describe('a child work item in Chinese', () => {
  it('names what it adds and where', () => {
    render(
      <MemoryRouter>
        <AddSubIssueButton issue={{ id: 'i-1', identifier: 'INV-1', title: 'Parent', kind: 'ISSUE', repository: 'acme/app' }} />
      </MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: '在 INV-1 下添加子工单' });
    expect(button).toHaveTextContent('添加子工单');
  });
});

describe('the files on a work item in Chinese', () => {
  it('names the section, the preview and the button that adds one', () => {
    render(
      <WorkFiles
        workId="work-1"
        files={[{ id: 'f-1', filename: 'note.md', mimeType: 'text/markdown', size: 2048, url: '/uploads/note.md', textContent: '# note' }]}
      />,
    );
    expect(screen.getByRole('heading', { name: '文件 · 1' })).toBeInTheDocument();
    expect(screen.getByText('预览')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加文件' })).toBeInTheDocument();
  });
});

describe('an attachment in Chinese', () => {
  it('names the original file it opens', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => 'hello' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AttachmentChips files={[{ id: 'a-1', filename: 'note.txt', mimeType: 'text/plain', size: 2048, url: '/uploads/note.txt' }]} label="附件" />);
    fireEvent.click(screen.getByRole('button', { name: /note.txt/ }));
    expect(await screen.findByText('打开原始文件')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('a route that failed in Chinese', () => {
  it('says the page failed and offers to reload', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error('boom');
    };
    render(
      <RouteErrorBoundary resetKey="/candidates">
        <Broken />
      </RouteErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('这个页面加载失败。');
    expect(screen.getByRole('button', { name: '重新加载' })).toBeInTheDocument();
    errors.mockRestore();
  });

  it('says a new version is available when the build moved on', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = () => {
      throw new TypeError('Failed to fetch dynamically imported module: /x.js');
    };
    render(
      <RouteErrorBoundary resetKey="/candidates">
        <Broken />
      </RouteErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Involute 有新版本可用。');
    errors.mockRestore();
  });
});
