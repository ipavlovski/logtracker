import { createEntry } from '../../actions.ts'
import { useStore } from '../../../state/store.ts'
import { openNewEntry, uiStore, type NewEntryDefaults } from '../../state/ui.ts'
import { EntryForm } from './EntryForm.tsx'

export function NewEntryDialog() {
  const defaults = useStore(uiStore, (s) => s.newEntry)
  return defaults ? <Dialog defaults={defaults} /> : null
}

/**
 * Ctrl+Shift+N: new entry with date, title, category, project and tags (pre-filled from the cursor) and first note.
 * Ctrl+Shift+E in a day's notes (or Ctrl+Enter with text selected): the same for the text being filed, which leaves the notes once the entry exists.
 */
function Dialog({ defaults }: { defaults: NewEntryDefaults }) {
  const close = () => openNewEntry(null)
  return (
    <EntryForm
      heading={defaults.filing ? 'File as entry' : 'New entry'}
      submitLabel={defaults.filing ? 'File' : 'Create'}
      defaults={defaults}
      noteHint={defaults.filing ? 'This text leaves the day’s notes when the entry is made.' : undefined}
      onClose={close}
      onSubmit={(v) => {
        close()
        void createEntry({
          ...v,
          afterEntryId: v.date === defaults.date ? defaults.afterEntryId : undefined,
          filed: defaults.filed,
          // Filing goes on in the notes: the new entry is only shown.
          focus: defaults.filing ? 'flash' : 'node',
        }).then((entry) => entry && defaults.onCreated?.({ category: entry.category, project: entry.project, tags: entry.tags }))
      }}
    />
  )
}
