import { afterEach, describe, expect, it } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { commitBlockerText } from './commit-blockers';

// INV-3477: the server names each reason a candidate cannot be committed with
// a stable code and an English sentence. English shows that sentence as it is;
// another language says the same from the code.

afterEach(() => {
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

const MISSING_PARENT = 'Committed work requires a parent: place it under a PROJECT, MILESTONE, EPIC or parent ISSUE (CONTAINS) before committing, or pass parentId with the commit.';
const FIELDS = 'Fill the required fields priority, severity before this work is committed.';

describe('commit blockers', () => {
  it('show the server\'s own sentence in English except for placement guidance', () => {
    setLocale('en');
    expect(commitBlockerText({ code: 'MISSING_PARENT', message: MISSING_PARENT })).toBe('Choose a project, milestone, epic or parent issue before you commit this item.');
    expect(commitBlockerText({ code: 'MISSING_FIELDS', message: FIELDS })).toBe(FIELDS);
    // Even when the server rewords one.
    expect(commitBlockerText({ code: 'MISSING_ACCEPTANCE', message: 'Committed work needs acceptance criteria.' })).toBe('Committed work needs acceptance criteria.');
  });

  it('say each reason from its code in Chinese', () => {
    setLocale('zh-CN');
    expect(commitBlockerText({ code: 'MISSING_PARENT', message: MISSING_PARENT }, 'en')).toMatch(/^Choose a project/);
    expect(commitBlockerText({ code: 'SUPERSEDED', message: 'Commit the replacement work instead of this superseded item.' })).toBe('请承诺取代它的那项工作，而不是这项已被取代的工作。');
    expect(commitBlockerText({ code: 'PENDING_DELIVERY_CHANGE', message: 'Review the pending delivery change in Candidates before committing this work.' })).toBe('承诺这项工作之前，请先在候选里处理等待决定的交付变更。');
    expect(commitBlockerText({ code: 'MISSING_PARENT', message: MISSING_PARENT })).toBe('请先选择项目、里程碑、史诗或上级工单，再承诺这项工作。');
    expect(commitBlockerText({ code: 'PARENT_REJECTED', message: 'The parent of committed work cannot be rejected work.' })).toBe('已承诺工作的上级不能是被拒绝的工作。');
    expect(commitBlockerText({ code: 'MISSING_ACCEPTANCE', message: 'Committed work requires acceptance criteria.' })).toBe('已承诺的工作必须有验收标准。');
    expect(commitBlockerText({ code: 'BUG_PRIORITY', message: 'Committing a bug needs a priority (Urgent, High, Medium or Low): it sets the SLA.' })).toBe('承诺缺陷前需要设优先级（紧急、高、中或低），它决定时限。');
    expect(commitBlockerText({ code: 'NO_READY_STATE', message: 'Team workflow is missing an unstarted state.' })).toBe('团队的工作流缺少就绪状态。');
  });

  it('name the fields the server named', () => {
    setLocale('zh-CN');
    expect(commitBlockerText({ code: 'MISSING_FIELDS', message: FIELDS })).toBe('承诺前请先填写必填字段：priority, severity。');
    expect(commitBlockerText({ code: 'MISSING_FIELDS', message: 'Fill the required field priority before this work is committed.' })).toBe('承诺前请先填写必填字段：priority。');
  });

  it('fall back to the server\'s words for a reason or a sentence they do not know', () => {
    setLocale('zh-CN');
    expect(commitBlockerText({ code: 'FROM_A_LATER_SERVER', message: 'A reason this app has not heard of.' })).toBe('A reason this app has not heard of.');
    expect(commitBlockerText({ code: 'MISSING_FIELDS', message: 'Worded another way.' })).toBe('Worded another way.');
  });
});
