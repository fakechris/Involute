import { useDraft } from '../lib/drafts';

/** A description being written, and the one it replaces. */
interface DescriptionDraft {
  text: string;
  replaces: string;
}

/**
 * What a person has typed on one issue and not saved: its title, description
 * and next comment. The issue page and the drawer share it, so the text follows
 * the issue between them, stays when a save is refused or the connection drops,
 * and never appears on the issue they open next.
 */
export function useIssueDrafts(issueId: string | null, saved: { title: string; description: string }) {
  const [titleDraft, setTitleDraft] = useDraft<string | null>(issueId ? `title:${issueId}` : null, null);
  const [descriptionDraft, setDescriptionDraft] = useDraft<DescriptionDraft | null>(issueId ? `description:${issueId}` : null, null);
  const [comment, setComment] = useDraft<string>(issueId ? `comment:${issueId}` : null, '');
  return {
    title: titleDraft ?? saved.title,
    /** The title shown is not the saved one. */
    titleUnsaved: titleDraft !== null && titleDraft !== saved.title,
    setTitle: setTitleDraft,
    dropTitle: () => setTitleDraft(null),
    description: descriptionDraft?.text ?? saved.description,
    descriptionUnsaved: descriptionDraft !== null,
    /** Someone else saved a description after this draft was started. */
    descriptionChangedMeanwhile: descriptionDraft !== null && descriptionDraft.replaces !== saved.description && descriptionDraft.text !== saved.description,
    setDescription: (text: string) => setDescriptionDraft((current) => ({ text, replaces: current?.replaces ?? saved.description })),
    dropDescription: () => setDescriptionDraft(null),
    comment,
    setComment,
  };
}
