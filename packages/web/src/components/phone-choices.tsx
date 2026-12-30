import type { LabelSummary, UserSummary, WorkflowStateSummary } from '../board/types';
import { priorityLabel, stateLabel, type Translate } from '../i18n';
import { isTypeLabel } from '../work/labels';
import type { SheetChoice } from './PhoneSheet';
import { Avatar, PriorityIcon } from './Primitives';
import { StatusIcon } from './StatusIcon';

/** What a phone's sheets offer for a property (INV-1385), the same on an issue and on one being created. */

const PRIORITIES = [1, 2, 3, 4, 0];

export function stateChoices(states: readonly WorkflowStateSummary[], chosen: string | null, onPick: (stateId: string) => void): SheetChoice[] {
  return states.map((state) => ({
    key: state.id,
    label: stateLabel(state),
    icon: <StatusIcon stateName={state.name} stateType={state.type} size={18} />,
    chosen: state.id === chosen,
    onPick: () => onPick(state.id),
  }));
}

export function priorityChoices(chosen: number, onPick: (priority: number) => void): SheetChoice[] {
  return PRIORITIES.map((level) => ({
    key: String(level),
    label: priorityLabel(level),
    icon: <PriorityIcon level={level} size={18} />,
    chosen: level === chosen,
    onPick: () => onPick(level),
  }));
}

export const personName = (user: UserSummary) => user.name ?? user.email ?? user.id;

/** The viewer first, then everyone in the order the server gives, then nobody. */
export function assigneeChoices(t: Translate, users: readonly UserSummary[], viewerId: string | null, chosen: string | null, onPick: (userId: string | null) => void): SheetChoice[] {
  const people = [...users.filter((user) => user.id === viewerId), ...users.filter((user) => user.id !== viewerId)];
  return [
    ...people.map((user) => ({
      key: user.id,
      label: user.id === viewerId ? t('issue.phone.you', { name: personName(user) }) : personName(user),
      icon: <Avatar user={{ name: personName(user) }} size={26} />,
      chosen: user.id === chosen,
      onPick: () => onPick(user.id),
    })),
    { key: '', label: t('assignee.unassigned'), icon: <Avatar user={null} size={26} />, chosen: !chosen, onPick: () => onPick(null) },
  ];
}

/** The Type labels, each once: "Bug" and "bug" are one type, offered as the issue has it. */
export function typeLabels(labels: readonly LabelSummary[], current?: LabelSummary | undefined): LabelSummary[] {
  const keyOf = (label: LabelSummary) => label.name.trim().toLowerCase();
  return labels.filter((label) => isTypeLabel(label.name) && (label.id === current?.id
    || (keyOf(label) !== (current && keyOf(current)) && labels.find((other) => keyOf(other) === keyOf(label)) === label)));
}
