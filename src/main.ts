import './styles/layout.css'
import './styles/inspector.css'
import './styles/modals.css'
import './styles/factory.css'
import './styles/library.css'
import './styles/air.css'
import './styles/space.css'
import './styles/hydraulics.css'
import './styles/structures.css'
import { bindStructureBook } from '@/ui/guide/structures'
import { bindWorkshop } from '@/ui/space/workshop'
import { bindAirPanel } from '@/ui/air'
import { game } from '@/app/session'
import { startGame } from '@/app/loop'
import { handleEvent } from '@/app/events'
import { bindInputPointer } from '@/input/pointer'
import { bindUiToolbar } from '@/input/toolbar'
import { bindUiInspectorTabs } from '@/ui/inspector/tabs'
import { bindUiDialogsReactions } from '@/ui/dialogs/reactions'
import { bindInputControls } from '@/input/controls'
import { bindUiGuideTabs } from '@/ui/guide/tabs'
import { bindUiGuideBuildings } from '@/ui/guide/buildings'
import { bindUiDialogsSeed } from '@/ui/dialogs/seed'
import { bindUiDialogsSave } from '@/ui/dialogs/save'
import { bindInputSecondary } from '@/input/secondary'
import { bindInputKeyboard } from '@/input/keyboard'

game.emit = handleEvent
bindWorkshop()
bindStructureBook()
bindAirPanel()
bindInputPointer()
bindUiToolbar()
bindUiInspectorTabs()
bindUiDialogsReactions()
bindInputControls()
bindUiGuideTabs()
bindUiGuideBuildings()
bindUiDialogsSeed()
bindUiDialogsSave()
bindInputSecondary()
bindInputKeyboard()
startGame()
