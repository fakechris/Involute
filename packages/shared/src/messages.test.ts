import { describe, expect, it } from 'vitest';

import { formatMessage, interpolate, pickPluralForm, placeholders, templatePlaceholders } from '../src/messages.js';

describe('placeholders', () => {
  it('lists each placeholder once, in order, ignoring spaces around the name', () => {
    expect(placeholders('{{who}} moved {{ count }} of {{count}} to {{where}}')).toEqual(['who', 'count', 'where']);
    expect(placeholders('No placeholders here')).toEqual([]);
  });

  it('covers every plural form', () => {
    expect(templatePlaceholders({ one: '{{count}} issue', other: '{{count}} issues in {{view}}' })).toEqual(['count', 'view']);
  });
});

describe('interpolate', () => {
  it('fills text and formats numbers for the locale', () => {
    expect(interpolate('{{who}} moved {{count}} issues', { who: 'Ada', count: 1234 }, 'en')).toBe('Ada moved 1,234 issues');
    expect(interpolate('{{count}} 个工单', { count: 1234 }, 'zh-CN')).toBe('1,234 个工单');
  });

  it('keeps a placeholder visible when its value is missing', () => {
    expect(interpolate('Assigned to {{who}}', {}, 'en')).toBe('Assigned to {{who}}');
    expect(interpolate('Assigned to {{who}}', { who: undefined }, 'en')).toBe('Assigned to {{who}}');
  });
});

describe('plural forms', () => {
  const forms = { one: '{{count}} issue selected', other: '{{count}} issues selected' };
  const zhForms = { other: '已选中 {{count}} 个工单' };

  it('picks the CLDR category of the locale, falling back to other', () => {
    expect(pickPluralForm(forms, 1, 'en')).toBe('{{count}} issue selected');
    expect(pickPluralForm(forms, 2, 'en')).toBe('{{count}} issues selected');
    expect(pickPluralForm(forms, 0, 'en')).toBe('{{count}} issues selected');
    expect(pickPluralForm(zhForms, 1, 'zh-CN')).toBe('已选中 {{count}} 个工单');
    expect(pickPluralForm(zhForms, 5, 'zh-CN')).toBe('已选中 {{count}} 个工单');
  });

  it('formats a message with the form for its count', () => {
    expect(formatMessage(forms, { count: 1 }, 'en')).toBe('1 issue selected');
    expect(formatMessage(forms, { count: 3 }, 'en')).toBe('3 issues selected');
    expect(formatMessage(zhForms, { count: 3 }, 'zh-CN')).toBe('已选中 3 个工单');
    expect(formatMessage('Moved to {{state}}', { state: 'Done' }, 'en')).toBe('Moved to Done');
  });
});
