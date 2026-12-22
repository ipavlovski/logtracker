import { createContext, useContext } from 'react'

// Tabs stay mounted once opened (App.tsx), so their scroll position and what was typed or picked survive switching
// away and back. A tab that is not the open one is hidden: it must not react to keys or pastes meant for the open
// tab, nor keep polling. Components with window-level listeners or timers check this.

export const TabActiveContext = createContext(true)

/** True while the tab this component is in is the one shown. */
export const useTabActive = () => useContext(TabActiveContext)
